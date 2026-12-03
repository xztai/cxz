package main

import (
	"encoding/json/jsontext"
	"fmt"
	"log/slog"
	"time"

	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

const denis = "denis-orlov"

func (s *seeder) createNotifications() error {
	recipient := s.users[denis]
	tier, err := s.q.CreateTier(s.ctx, store.CreateTierParams{
		AuthorID: recipient, Name: "Дневник", Description: "Заметки для читательского клуба.", PriceKopecks: 12000,
	})
	if err != nil {
		return err
	}
	post, err := s.addPost(denis, "Записки читателя", "Книжные встречи.", "## Первая встреча", "", 4)
	if err != nil {
		return err
	}
	var hidden int64
	if err := s.tx.QueryRow(s.ctx, "SELECT id FROM posts WHERE author_id=$1 AND hidden_at IS NOT NULL", s.users["gleb-sad"]).Scan(&hidden); err != nil {
		return err
	}

	svc := notifications.New(slog.Default())
	emit := func(kind notifications.Type, user int64, key, params string) error {
		return svc.Emit(s.ctx, s.tx, notifications.Event{
			Type: kind, RecipientID: user, DedupeKey: key, Params: jsontext.Value(params),
		})
	}
	if err := emit(notifications.NewPosts, recipient, "", fmt.Sprintf(`{"authorId":%d,"postIds":[%d]}`, s.users["gleb-sad"], hidden)); err != nil {
		return err
	}
	if _, err := s.tx.Exec(s.ctx, `UPDATE notifications n SET created_at=p.hidden_at-interval '1 minute',updated_at=p.hidden_at-interval '1 minute'
		FROM posts p WHERE p.id=$2 AND n.user_id=$1 AND n.group_key='new_posts:'||p.author_id::text`, recipient, hidden); err != nil {
		return err
	}
	for _, sample := range []struct{ author, post, tier int64 }{
		{recipient, post, tier.ID},
		{s.users[alina], s.posts[0], s.tiers[gold].ID},
	} {
		for range 2 {
			for _, kind := range []notifications.Type{notifications.PostComments, notifications.PostLikes} {
				if err := emit(kind, sample.author, "", fmt.Sprintf(`{"postId":%d}`, sample.post)); err != nil {
					return err
				}
			}
			if err := emit(notifications.NewSubscription, sample.author, "", fmt.Sprintf(`{"tierId":%d}`, sample.tier)); err != nil {
				return err
			}
		}
	}
	for _, id := range s.posts[:2] {
		params := fmt.Sprintf(`{"authorId":%d,"postIds":[%d]}`, s.users[alina], id)
		if err := emit(notifications.NewPosts, recipient, "", params); err != nil {
			return err
		}
	}
	accountEvents := []struct {
		kind   notifications.Type
		params string
	}{
		{notifications.ContentHidden, fmt.Sprintf(`{"targetKind":"post","targetId":%d}`, post)},
		{notifications.ContentRestored, fmt.Sprintf(`{"targetKind":"post","targetId":%d}`, post)},
		{notifications.AccountUnblocked, ""},
		{notifications.PasswordChanged, ""},
		{notifications.EmailChangeRequested, ""},
		{notifications.EmailChanged, ""},
	}
	for _, sample := range accountEvents {
		if err := emit(sample.kind, recipient, string(sample.kind)+":seed", sample.params); err != nil {
			return err
		}
	}

	var stopID, expiringID int64
	var until time.Time
	if err := s.tx.QueryRow(s.ctx,
		"SELECT id FROM billing_agreements WHERE subscriber_id=$1 AND stopped_reason='author_blocked'", recipient).Scan(&stopID); err != nil {
		return err
	}
	if err := emit(notifications.SubscriptionStopped, recipient, fmt.Sprintf("sub_stopped:%d:author_blocked", stopID),
		fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"code":"author_blocked"}`, stopID, s.users["anna-shum"])); err != nil {
		return err
	}
	if err := s.tx.QueryRow(s.ctx,
		"SELECT id,paid_until FROM billing_agreements WHERE subscriber_id=$1 AND author_id=$2", recipient, s.users["gleb-sad"]).Scan(&expiringID, &until); err != nil {
		return err
	}
	if err := emit(notifications.SubscriptionExpiring, recipient, fmt.Sprintf("expiring:%d:%s", expiringID, until.UTC().Format(time.DateOnly)),
		fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"paidUntil":%q}`, expiringID, s.users["gleb-sad"], until.UTC().Format(time.RFC3339Nano))); err != nil {
		return err
	}
	if err := s.createPaymentNotifications(svc, recipient); err != nil {
		return err
	}
	if err := s.q.UpsertNotificationPreferences(s.ctx, store.UpsertNotificationPreferencesParams{
		UserID: s.users["olga-river"], Categories: []string{"content"}, EnabledFlags: []bool{false},
	}); err != nil {
		return err
	}
	if _, err := s.tx.Exec(s.ctx, `WITH ordered AS (
			SELECT id,row_number() OVER (ORDER BY id) AS position FROM notifications WHERE user_id=$1
		) UPDATE notifications n SET read_at=statement_timestamp() FROM ordered
		WHERE n.id=ordered.id AND ordered.position%3=0`, recipient); err != nil {
		return err
	}
	// Seed posts represent historical publications.
	if _, err := s.tx.Exec(s.ctx, `INSERT INTO notification_jobs(kind,subject_id,status)
		SELECT 'new_posts',p.id,'done' FROM posts p JOIN users u ON u.id=p.author_id
		WHERE right(u.email,length($1))=$1 AND p.published_at IS NOT NULL ON CONFLICT DO NOTHING`, emailSuffix); err != nil {
		return err
	}
	_, err = s.tx.Exec(s.ctx, `INSERT INTO notified_post_likes(post_id,user_id)
		SELECT l.post_id,l.user_id FROM post_likes l JOIN posts p ON p.id=l.post_id JOIN users u ON u.id=p.author_id
		WHERE right(u.email,length($1))=$1 AND l.user_id<>p.author_id ON CONFLICT DO NOTHING`, emailSuffix)
	return err
}

func (s *seeder) createPaymentNotifications(svc *notifications.Service, recipient int64) error {
	rows, err := s.tx.Query(s.ctx, `SELECT p.id,p.status,p.failure_code,p.renewal
		FROM payments p JOIN billing_agreements a ON a.id=p.agreement_id
		WHERE a.subscriber_id=$1 AND p.status IN ('succeeded','canceled','review') ORDER BY p.created_at,p.id`, recipient)
	if err != nil {
		return err
	}
	type row struct {
		ID, Status, FailureCode string
		Renewal                 bool
	}
	payments, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return err
	}
	for _, p := range payments {
		if err := svc.Emit(s.ctx, s.tx, notifications.PaymentEvent(recipient, p.ID, p.Status, p.FailureCode, p.Renewal)); err != nil {
			return err
		}
	}
	return nil
}
