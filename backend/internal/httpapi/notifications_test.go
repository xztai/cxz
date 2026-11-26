package httpapi

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	notificationPath = "/me/notifications"
	preferencesPath  = "/me/notification-preferences"
)

func notificationUser(t *testing.T, h *harness, nick string) (*harness, int64) {
	t.Helper()
	return modUser(t, h, nick, false), mustID(t, modID(t, h, nick))
}

func notificationTx(t *testing.T, h *harness) pgx.Tx {
	t.Helper()
	tx, err := h.pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { socialRollback(tx) })
	return tx
}

func notificationEmit(t *testing.T, h *harness, events ...notifications.Event) {
	t.Helper()
	tx := notificationTx(t, h)
	svc := notifications.New(h.server.log)
	for _, event := range events {
		if err := svc.Emit(t.Context(), tx, event); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func notice(recipient int64, kind notifications.Type, params string) notifications.Event {
	return notifications.Event{RecipientID: recipient, Type: kind, Params: jsontext.Value(params)}
}

func notificationRows(t *testing.T, h *harness, userID int64) []store.Notification {
	t.Helper()
	rows, err := h.server.q.ListNotifications(t.Context(), store.ListNotificationsParams{UserID: userID, PageSize: 1000})
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func assertUnread(t *testing.T, raw string, want int32) {
	t.Helper()
	if got := modJSON[notificationSummary](t, raw).UnreadCount; got != want {
		t.Fatalf("unreadCount=%d, want %d; %s", got, want, raw)
	}
}

func TestIntegrationNotificationEmit(t *testing.T) {
	h := setup(t)
	a, author := notificationUser(t, h, "writer")
	_, reader := notificationUser(t, h, "reader")
	_, second := notificationUser(t, h, "second")
	_, blocked := notificationUser(t, h, "blocked")
	_, deleted := notificationUser(t, h, "deleted")
	accountExec(t, h, "UPDATE users SET blocked_at=now() WHERE id=$1", blocked)
	if err := h.server.q.MarkAccountDeleted(t.Context(), deleted); err != nil {
		t.Fatal(err)
	}
	self := notice(author, notifications.PasswordChanged, "")
	self.InitiatorID = author
	dedupe := notice(author, notifications.PasswordChanged, "")
	dedupe.DedupeKey = "password:revision:1"
	a.expect("PUT", preferencesPath, `{"categories":[{"category":"interactions","enabled":false}]}`, 200)
	notificationEmit(t, h, self, notice(blocked, notifications.PasswordChanged, ""), notice(deleted, notifications.AccountUnblocked, ""),
		notice(author, notifications.PostLikes, `{"postId":1}`), dedupe, dedupe, notice(blocked, notifications.AccountUnblocked, ""))
	for _, tc := range []struct {
		user int64
		kind notifications.Type
	}{
		{author, notifications.PasswordChanged},
		{blocked, notifications.AccountUnblocked},
	} {
		if got := notificationRows(t, h, tc.user); len(got) != 1 || got[0].Type != string(tc.kind) || got[0].Count != 1 {
			t.Fatalf("unexpected notifications: %+v", got)
		}
	}
	if len(notificationRows(t, h, deleted)) != 0 {
		t.Fatal("deleted account received notification")
	}
	if _, err := h.pool.Exec(t.Context(), "INSERT INTO notification_preferences(user_id,category,enabled) VALUES($1,'security',false)", author); err == nil {
		t.Fatal("database accepted disabled mandatory preference")
	}

	tx := notificationTx(t, h)
	svc := notifications.New(h.server.log)
	var batch []notifications.Event
	for _, recipient := range []int64{reader, blocked, deleted, author, 99999} {
		event := notice(recipient, notifications.NewPosts, fmt.Sprintf(`{"authorId":%d,"postIds":[1,2]}`, author))
		event.InitiatorID = author
		batch = append(batch, event)
	}
	secondEvent := notice(second, notifications.NewPosts, fmt.Sprintf(`{"authorId":%d,"postIds":[7]}`, author))
	secondEvent.DedupeKey = "post:publication:7"
	batch = append(batch, secondEvent)
	if err := svc.EmitBatch(t.Context(), tx, batch); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := notificationRows(t, h, second); len(got) != 1 || !got[0].DedupeKey.Valid ||
		got[0].DedupeKey.String != secondEvent.DedupeKey || !strings.Contains(string(got[0].Params), "[7]") {
		t.Fatalf("batch did not preserve per-recipient parameters: %+v", got)
	}
	newer := notice(reader, notifications.NewPosts, fmt.Sprintf(`{"authorId":%d,"postIds":[3,1,4]}`, author))
	notificationEmit(t, h, newer)
	rows := notificationRows(t, h, reader)
	if len(rows) != 1 || rows[0].Count != 2 {
		t.Fatalf("batch and grouping: %+v", rows)
	}
	ids := modJSON[struct {
		IDs []int64 `json:"postIds"`
	}](t, string(rows[0].Params)).IDs
	if !reflect.DeepEqual(ids, []int64{3, 1, 4}) {
		t.Fatalf("grouped post IDs: %v", ids)
	}
	first := rows[0]
	if changed, err := h.server.q.ReadNotification(t.Context(), store.ReadNotificationParams{ID: first.ID, UserID: reader}); err != nil || changed != 1 {
		t.Fatalf("mark group read: %d %v", changed, err)
	}
	notificationEmit(t, h, newer)
	if got := notificationRows(t, h, reader); len(got) != 2 || got[0].ID == first.ID || got[0].Count != 1 ||
		!got[0].UpdatedAt.Time.After(first.UpdatedAt.Time) || got[1].Count != 2 || !got[1].ReadAt.Valid {
		t.Fatalf("group after mark read: %+v", got)
	}
	newer.DedupeKey = "post:publication:3"
	notificationEmit(t, h, newer, newer)
	if got := notificationRows(t, h, reader); len(got) != 3 || !got[0].DedupeKey.Valid || got[0].GroupKey.Valid || got[1].Count != 1 {
		t.Fatalf("dedupe precedence: %+v", got)
	}
}

func TestIntegrationNotificationValidationAndSavepoint(t *testing.T) {
	h := setup(t)
	_, user := notificationUser(t, h, "reader")
	var logs bytes.Buffer
	svc := notifications.New(slog.New(slog.NewJSONHandler(&logs, nil)))
	for _, tc := range []struct {
		kind notifications.Type
		raw  string
		err  error
	}{
		{"invalid-user@example.test", "{}", notifications.ErrInvalidType},
		{notifications.PasswordChanged, `{"email":"private@example.test"}`, notifications.ErrInvalidParams},
		{notifications.PasswordChanged, strings.Repeat(" ", 2048) + "{}", notifications.ErrInvalidParams},
		{notifications.PostLikes, `{"postId":null}`, notifications.ErrInvalidParams},
		{notifications.PostLikes, `{"postId":1,"postId":2}`, notifications.ErrInvalidParams},
		{notifications.PostLikes, `{"POSTID":1}`, notifications.ErrInvalidParams},
		{notifications.PostLikes, `{"postId":"1"}`, notifications.ErrInvalidParams},
		{notifications.NewPosts, `{"authorId":1,"postIds":[1,2,3,4]}`, notifications.ErrInvalidParams},
		{notifications.PaymentFailed, `{"paymentId":"payment","renewal":false,"failureCode":"moderation_payment_captured"}`, notifications.ErrInvalidParams},
		{notifications.PaymentSucceeded, `{"paymentId":"payment","renewal":null}`, notifications.ErrInvalidParams},
		{notifications.ContentHidden, `{"targetKind":"account","targetId":1}`, notifications.ErrInvalidParams},
	} {
		if err := svc.Emit(t.Context(), nil, notice(user, tc.kind, tc.raw)); !errors.Is(err, tc.err) {
			t.Fatalf("validation for %s: %v", tc.kind, err)
		}
	}
	event := notice(user, notifications.PasswordChanged, "")
	if err := svc.EmitBatch(t.Context(), nil, []notifications.Event{event, event}); !errors.Is(err, notifications.ErrDuplicateRecipient) {
		t.Fatalf("duplicate batch recipient: %v", err)
	}
	if err := svc.EmitBatch(t.Context(), nil, []notifications.Event{
		event, notice(user+1, notifications.EmailChanged, ""),
	}); !errors.Is(err, notifications.ErrInvalidType) {
		t.Fatalf("mixed types in a batch: %v", err)
	}
	badGroup := notice(user, notifications.PostLikes, `{"postId":1}`)
	badGroup.GroupKey = "post_likes:2"
	if err := svc.Emit(t.Context(), nil, badGroup); !errors.Is(err, notifications.ErrInvalidKeys) {
		t.Fatalf("unexpected group-key result: %v", err)
	}

	accountExec(t, h, "ALTER TABLE notifications ADD CONSTRAINT notification_test_reject CHECK (type<>'password_changed') NOT VALID")
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if _, err := h.pool.Exec(ctx, "ALTER TABLE notifications DROP CONSTRAINT notification_test_reject"); err != nil {
			t.Error(err)
		}
	})
	ctx := t.Context()
	tx := notificationTx(t, h)
	if _, err := tx.Exec(ctx, "UPDATE users SET name='before' WHERE id=$1", user); err != nil {
		t.Fatal(err)
	}
	err := svc.Emit(ctx, tx, notice(user, notifications.PasswordChanged, "{}"))
	if e, ok := errors.AsType[*pgconn.PgError](err); !ok || e.Code != "23514" {
		t.Fatalf("expected database constraint violation: %v", err)
	}
	if _, err := tx.Exec(ctx, "UPDATE users SET name=name||'-after' WHERE id=$1", user); err != nil {
		t.Fatal(err)
	}
	if err := svc.Emit(ctx, tx, notice(user, notifications.EmailChanged, "")); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if name := accountQuery[string](t, h, "SELECT name FROM users WHERE id=$1", user); name != "before-after" {
		t.Fatalf("business write was lost: %s", name)
	}
	aborted := notificationTx(t, h)
	if err := svc.Emit(ctx, aborted, notice(user, notifications.EmailChangeRequested, "")); err != nil {
		t.Fatal(err)
	}
	if err := aborted.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if got := notificationRows(t, h, user); len(got) != 1 || got[0].Type != string(notifications.EmailChanged) {
		t.Fatalf("notification escaped rollback: %+v", got)
	}
	if log := logs.String(); !strings.Contains(log, "23514") || strings.Contains(log, "@example.test") || strings.Contains(log, "failing row") {
		t.Fatal("notification logging is missing SQLSTATE or contains private input")
	}
}

func TestIntegrationNotificationConcurrency(t *testing.T) {
	h := setup(t)
	_, user := notificationUser(t, h, "writer")
	ctx := t.Context()
	svc := notifications.New(h.server.log)
	event := notice(user, notifications.PostComments, `{"postId":1}`)
	start := make(chan struct{})
	results := make(chan error, 2)
	var wg sync.WaitGroup
	emit := func() {
		<-start
		tx, err := h.pool.Begin(ctx)
		if err == nil {
			defer socialRollback(tx)
			err = svc.Emit(ctx, tx, event)
			if err == nil {
				err = tx.Commit(ctx)
			}
		}
		results <- err
	}
	wg.Go(emit)
	wg.Go(emit)
	close(start)
	wg.Wait()
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	rows := notificationRows(t, h, user)
	if len(rows) != 1 || rows[0].Count != 2 {
		t.Fatalf("concurrent emit: %+v", rows)
	}

	reading := notificationTx(t, h)
	if _, err := store.New(reading).ReadNotification(ctx, store.ReadNotificationParams{ID: rows[0].ID, UserID: user}); err != nil {
		t.Fatal(err)
	}
	wg.Go(emit)
	// The concurrent upsert must wait for the partial-index entry being read.
	waitUntil := time.Now().Add(3 * time.Second)
	for {
		waiting := accountQuery[bool](t, h, `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock'
			AND query LIKE '%INSERT INTO notifications AS n%')`)
		if waiting {
			break
		}
		if time.Now().After(waitUntil) {
			t.Fatal("upsert did not wait for the concurrent read")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := reading.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	wg.Wait()
	if err := <-results; err != nil {
		t.Fatal(err)
	}
	if got := notificationRows(t, h, user); len(got) != 2 || got[0].Count != 1 || got[0].ReadAt.Valid ||
		got[1].ID != rows[0].ID || !got[1].ReadAt.Valid || got[1].Count != 2 {
		t.Fatalf("concurrent read and emit: %+v", got)
	}
}

func TestIntegrationNotificationListAndQueries(t *testing.T) {
	counter := &paymentQueryCounter{}
	h := setupWithQueryTracer(t, counter)
	reader, user := notificationUser(t, h, "reader")
	_, writer := notificationUser(t, h, "writer")
	accountExec(t, h, "INSERT INTO creator_profiles(user_id,display_name,description) VALUES($1,'Автор','')", writer)
	post := accountQuery[int64](t, h, "INSERT INTO posts(author_id,title,published_at) VALUES($1,'История',now()) RETURNING id", writer)
	event := notice(user, notifications.NewPosts, fmt.Sprintf(`{"authorId":%d,"postIds":[%d]}`, writer, post))
	for i := range 51 {
		event.DedupeKey = fmt.Sprintf("post:%d", i)
		notificationEmit(t, h, event)
	}
	notificationEmit(t, h, notice(user, notifications.PasswordChanged, ""), notice(writer, notifications.PasswordChanged, ""))
	accountExec(t, h, "UPDATE notifications SET updated_at=date_trunc('second',now()) WHERE user_id=$1", user)
	first := notificationRows(t, h, user)
	if _, err := h.server.q.ReadNotification(t.Context(), store.ReadNotificationParams{ID: first[1].ID, UserID: user}); err != nil {
		t.Fatal(err)
	}

	checkPage := func(query string, count int) (notificationPage, int32) {
		t.Helper()
		before := counter.queries.Load()
		raw := reader.expect("GET", notificationPath+query, "", 200)
		queries := counter.queries.Load() - before
		page := modJSON[notificationPage](t, raw)
		if len(page.Notifications) != count {
			t.Fatalf("page len=%d, want %d", len(page.Notifications), count)
		}
		return page, queries
	}
	one, small := checkPage("?category=content&limit=1", 1)
	many, large := checkPage("?category=content&limit=50", 50)
	if small != large || large > 5 || one.Notifications[0].ID != many.Notifications[0].ID {
		t.Fatalf("query count first vs full page: %d vs %d", small, large)
	}
	page, _ := checkPage("", 20)
	if page.NextCursor == nil || page.Notifications[0].ID == many.Notifications[0].ID {
		t.Fatalf("unexpected first page: %+v", page)
	}
	seen := make(map[string]bool)
	for offset := 0; ; {
		for _, n := range page.Notifications {
			want := first[offset]
			if n.ID != fmt.Sprint(want.ID) || seen[n.ID] {
				t.Fatalf("item %d: %s, want %d", offset, n.ID, want.ID)
			}
			seen[n.ID] = true
			offset++
		}
		if page.NextCursor == nil {
			if offset != 52 {
				t.Fatalf("paged through %d, want 52", offset)
			}
			break
		}
		page, _ = checkPage("?cursor="+*page.NextCursor, min(20, 52-offset))
	}
	filtered, _ := checkPage("?category=content&unread=true&limit=50", 50)
	if filtered.NextCursor != nil {
		t.Fatal("unread and category filters failed")
	}
	for _, bad := range []string{"-1", "51", "0", "NaN", ""} {
		modCode(t, reader.expect("GET", notificationPath+"?limit="+bad, "", 422), "validation")
	}
	for _, bad := range []string{"?!", strings.Repeat("A", 257), "e30"} {
		modCode(t, reader.expect("GET", notificationPath+"?cursor="+bad, "", 422), "invalid_cursor")
	}
	for _, bad := range []string{"category=unknown", "category=", "unread=yes", "unread=true&unread=false"} {
		modCode(t, reader.expect("GET", notificationPath+"?"+bad, "", 422), "validation")
	}
}

func TestIntegrationNotificationVisibility(t *testing.T) {
	h := setup(t)
	writer, author := notificationUser(t, h, "writer")
	reader, user := notificationUser(t, h, "reader")
	writer.expect("PUT", "/me/profile", `{"nickname":"writer","displayName":"Имя автора","description":""}`, 200)
	tier := testTier(t, writer.expect("POST", "/me/tiers", `{"name":"Закрытый уровень","description":"","priceKopecks":10000}`, 201))
	newPost := func(name string, locked bool) int64 {
		t.Helper()
		var tierID any
		if locked {
			tierID = mustID(t, tier.ID)
		}
		return accountQuery[int64](t, h, `INSERT INTO posts(author_id,title,published_at,minimum_tier_id,teaser,body_markdown)
			VALUES($1,$2,now(),$3,'Публичный анонс','Секретный текст') RETURNING id`, author, name, tierID)
	}
	older := newPost("Закрытая история", true)
	newer := newPost("Скрытый заголовок", false)
	pub := notice(user, notifications.NewPosts, fmt.Sprintf(`{"authorId":%d,"postIds":[%d,%d]}`, author, newer, older))
	hidden := notice(author, notifications.ContentHidden, fmt.Sprintf(`{"targetKind":"post","targetId":%d}`, newer))
	like := notice(author, notifications.PostLikes, fmt.Sprintf(`{"postId":%d}`, newer))
	like.InitiatorID = user
	accountExec(t, h, "UPDATE posts SET hidden_at=now(),hidden_by=$2,hidden_reason='Внутренняя причина' WHERE id=$1", newer, author)
	notificationEmit(t, h, pub, pub, hidden, like, notice(author, notifications.NewSubscription, fmt.Sprintf(`{"tierId":%s}`, tier.ID)))
	writer.expect("PUT", "/me/profile", `{"nickname":"writer-new","displayName":"Новое имя","description":""}`, 200)

	get := func(h *harness, query string) []notifications.Notification {
		t.Helper()
		raw := h.expect("GET", notificationPath+query, "", 200)
		for _, private := range []string{"Публичный анонс", "Секретный текст", "Секретный комментарий", "bodyMarkdown", "hiddenReason", "Внутренняя причина", "initiator", "reader"} {
			if strings.Contains(raw, private) {
				t.Fatalf("unexpected private or content field %q in %s", private, raw)
			}
		}
		return modJSON[notificationPage](t, raw).Notifications
	}
	ln := get(reader, "")
	if len(ln) != 1 || !ln[0].Available || ln[0].Count != 2 ||
		ln[0].Post == nil || ln[0].Post.Title != "Закрытая история" || ln[0].Post.ID != fmt.Sprint(older) ||
		ln[0].Author == nil || ln[0].Author.Nickname != "writer-new" || ln[0].Author.DisplayName != "Новое имя" {
		t.Fatalf("locked post or visible fallback: %+v", ln)
	}
	own := get(writer, "")
	if len(own) != 3 {
		t.Fatalf("unexpected own page: %+v", own)
	}
	for _, n := range own {
		if !n.Available {
			t.Fatalf("own item unavailable: %+v", n)
		}
		if n.Type == notifications.NewSubscription {
			if n.Tier == nil || n.Tier.ID != tier.ID || n.Author != nil {
				t.Fatalf("subscription announcement revealed subscriber or wrong tier: %+v", n)
			}
		} else if n.Post == nil || n.Post.Title != "Скрытый заголовок" {
			t.Fatalf("own hidden title absent: %+v", n)
		}
	}

	assertNeutral := func(items []notifications.Notification) {
		t.Helper()
		for _, n := range items {
			if n.Available || n.Post != nil || n.Author != nil || n.Tier != nil || n.Subscription != nil || n.Payment != nil || n.Code != nil {
				t.Fatalf("notification leaked unavailable data: %+v", n)
			}
		}
	}
	accountExec(t, h, "UPDATE posts SET published_at=NULL WHERE id=$1", older)
	ln = get(reader, "?unread=true")
	if len(ln) != 1 || ln[0].Count != 2 || ln[0].Read {
		t.Fatalf("unavailable group missing: %+v", ln)
	}
	assertNeutral(ln)
	assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 1)
	accountExec(t, h, "UPDATE posts SET published_at=now() WHERE id=$1", older)
	// Comment hints require discussion access and current comment visibility.
	comment := accountQuery[int64](t, h, `INSERT INTO post_comments(post_id,user_id,body)
		VALUES($1,$2,'Секретный комментарий') RETURNING id`, older, user)
	restored := notice(user, notifications.ContentRestored, fmt.Sprintf(`{"targetKind":"comment","targetId":%d}`, comment))
	notificationEmit(t, h, restored, notice(author, notifications.PaymentSucceeded, `{"paymentId":"foreign","renewal":false}`))
	assertNeutral(get(reader, "?category=moderation"))
	agreement := accountPaidSubscription(t, h, user, author, mustID(t, tier.ID), "foreign")
	comments := get(reader, "?category=moderation")
	if len(comments) != 1 || !comments[0].Available || comments[0].Post == nil || comments[0].Post.ID != fmt.Sprint(older) {
		t.Fatalf("visible comment hint: %+v", comments)
	}
	accountExec(t, h, "UPDATE post_comments SET hidden_at=now(),hidden_by=$2,hidden_reason='Внутренняя причина' WHERE id=$1", comment, author)
	assertNeutral(get(reader, "?category=moderation"))
	assertNeutral(get(writer, "?category=billing"))

	notificationEmit(t, h,
		notice(user, notifications.SubscriptionExpiring, fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"paidUntil":"2030-12-01T12:30:00Z"}`, agreement, author)),
		notice(user, notifications.SubscriptionStopped, fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"code":"canceled"}`, agreement, author)),
		notice(user, notifications.PaymentSucceeded, `{"paymentId":"foreign","renewal":false}`))
	billing := get(reader, "?category=billing")
	if len(billing) != 3 || billing[0].Payment == nil || billing[0].Payment.ID != "foreign" || billing[0].Payment.AmountKopecks != 10000 ||
		billing[0].Payment.Status != "succeeded" || billing[1].Code == nil || *billing[1].Code != "canceled" ||
		billing[2].Subscription == nil || billing[2].Subscription.PaidUntil == nil ||
		billing[2].Subscription.PaidUntil.Format(time.RFC3339) != "2030-12-01T12:30:00Z" ||
		billing[2].Tier == nil || billing[2].Tier.ID != tier.ID {
		t.Fatalf("billing hints: %+v", billing)
	}

	accountExec(t, h, "UPDATE users SET blocked_at=now() WHERE id=$1", author)
	assertNeutral(get(reader, ""))
	accountExec(t, h, "UPDATE users SET blocked_at=NULL WHERE id=$1", author)
	if err := h.server.q.MarkAccountDeleted(t.Context(), author); err != nil {
		t.Fatal(err)
	}
	assertNeutral(get(reader, ""))
	accountExec(t, h, "DELETE FROM posts WHERE id=$1", older)
	assertNeutral(get(reader, ""))
}

func TestIntegrationNotificationManagement(t *testing.T) {
	h := setup(t)
	reader, user := notificationUser(t, h, "reader")
	other, foreign := notificationUser(t, h, "other")
	notificationEmit(t, h, notice(user, notifications.PostLikes, `{"postId":1}`), notice(user, notifications.AccountUnblocked, ""),
		notice(user, notifications.EmailChanged, ""), notice(user, notifications.PasswordChanged, ""),
		notice(foreign, notifications.EmailChanged, ""))
	rows := notificationRows(t, h, user)
	otherID := fmt.Sprint(notificationRows(t, h, foreign)[0].ID)
	first := fmt.Sprint(rows[0].ID)
	oldest := fmt.Sprint(rows[3].ID)
	base := time.Now().UTC().Truncate(time.Second).Add(-time.Hour)
	accountExec(t, h, "UPDATE notifications SET updated_at=$2 WHERE user_id=$1", user, base)
	accountExec(t, h, "UPDATE notifications SET updated_at=$2 WHERE id=$1", rows[0].ID, base.Add(time.Minute))

	read := func(id string, status int) string {
		t.Helper()
		return reader.expect("POST", notificationPath+"/"+id+"/read", "", status)
	}
	remove := func(id string, status int) string {
		t.Helper()
		return reader.expect("DELETE", notificationPath+"/"+id, "", status)
	}
	assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 4)
	sameError := func(a, b string) bool {
		return reflect.DeepEqual(modJSON[map[string]any](t, a), modJSON[map[string]any](t, b))
	}
	if !sameError(read(otherID, 404), read("99999", 404)) || !sameError(remove(otherID, 404), remove("99999", 404)) {
		t.Fatal("missing and foreign IDs return different errors")
	}
	read("0"+first, 404)
	assertUnread(t, read(oldest, 200), 3)
	readAt := accountQuery[time.Time](t, h, "SELECT read_at FROM notifications WHERE id=$1", rows[3].ID)
	assertUnread(t, read(oldest, 200), 3)
	if got := accountQuery[time.Time](t, h, "SELECT read_at FROM notifications WHERE id=$1", rows[3].ID); !got.Equal(readAt) {
		t.Fatalf("idempotent read changed read_at: %s vs %s", got, readAt)
	}
	readAll := func(body string, marked int64, unread int32) {
		t.Helper()
		raw := reader.expect("POST", notificationPath+"/read-all", body, 200)
		assertUnread(t, raw, unread)
		if got := modJSON[struct {
			Marked int64 `json:"marked"`
		}](t, raw).Marked; got != marked {
			t.Fatalf("marked=%d, want %d", got, marked)
		}
	}
	body := fmt.Sprintf(`{"until":%q,"category":"security"}`, base.Format(time.RFC3339))
	readAll(body, 1, 2)
	readAll(body, 0, 2)
	modCode(t, reader.expect("POST", notificationPath+"/read-all", `{"category":"unknown"}`, 422), "validation")
	assertUnread(t, remove(first, 200), 1)
	remove(first, 404)
	readAll(`{}`, 1, 0)
	assertUnread(t, other.expect("GET", notificationPath+"/summary", "", 200), 1)
	assertUnread(t, other.expect("DELETE", notificationPath+"/"+otherID, "", 200), 0)
	assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 0)
}

func TestIntegrationNotificationPreferences(t *testing.T) {
	h := setup(t)
	reader, user := notificationUser(t, h, "reader")
	prefs := func(raw string) []notifications.Preference {
		return modJSON[notifications.Preferences](t, raw).Categories
	}
	want := []notifications.Preference{
		{Category: notifications.Content, Enabled: true}, {Category: notifications.Interactions, Enabled: true},
		{Category: notifications.Audience, Enabled: true}, {Category: notifications.Billing, Enabled: true, Locked: true},
		{Category: notifications.Moderation, Enabled: true, Locked: true}, {Category: notifications.Security, Enabled: true, Locked: true},
	}
	if got := prefs(reader.expect("GET", preferencesPath, "", 200)); !reflect.DeepEqual(got, want) {
		t.Fatalf("default preferences: %+v", got)
	}
	notificationEmit(t, h, notice(user, notifications.NewPosts, `{"authorId":9,"postIds":[9]}`))
	raw := reader.expect("PUT", preferencesPath, `{"categories":[{"category":"content","enabled":false},{"category":"security","enabled":true}]}`, 200)
	want[0].Enabled = false
	if got := prefs(raw); !reflect.DeepEqual(got, want) {
		t.Fatalf("written preferences: %+v", got)
	}
	for _, category := range []string{"billing", "moderation", "security"} {
		modCode(t, reader.expect("PUT", preferencesPath, fmt.Sprintf(`{"categories":[{"category":"audience","enabled":false},{"category":%q,"enabled":false}]}`, category), 422), "category_locked")
	}
	for _, body := range []string{
		`{"categories":[{"category":"unknown","enabled":false}]}`,
		`{"categories":[{"category":"audience"}]}`,
		`{"categories":[{"category":"audience","enabled":null}]}`,
		`{"categories":[{"category":"audience","enabled":true},{"category":"audience","enabled":false}]}`,
		`{}`, `{"categories":null}`, `{"categories":[null]}`,
	} {
		modCode(t, reader.expect("PUT", preferencesPath, body, 422), "validation")
	}
	if got := prefs(reader.expect("PUT", preferencesPath, `{"categories":[]}`, 200)); !reflect.DeepEqual(got, want) {
		t.Fatalf("invalid changes affected preferences: %+v", got)
	}
	notificationEmit(t, h, notice(user, notifications.NewPosts, `{"authorId":9,"postIds":[10]}`), notice(user, notifications.PasswordChanged, ""))
	if rows := notificationRows(t, h, user); len(rows) != 2 || rows[1].Type != string(notifications.NewPosts) || rows[1].Count != 1 {
		t.Fatalf("settings are not prospective: %+v", rows)
	}
}

func TestIntegrationNotificationRetentionAndCappedSummary(t *testing.T) {
	h := setup(t)
	reader, user := notificationUser(t, h, "reader")
	other, second := notificationUser(t, h, "other")
	now := time.Now().UTC().Truncate(time.Second)
	accountExec(t, h, `INSERT INTO notifications(user_id,type,category,params,created_at,updated_at)
		SELECT $1,'password_changed','security','{}', $2::timestamptz, $2::timestamptz FROM generate_series(1,520)`, user, now)
	accountExec(t, h, `INSERT INTO notifications(user_id,type,category,params,created_at,updated_at,read_at,dedupe_key)
		SELECT $1,'password_changed','security','{}', $2::timestamptz-interval '200 days',
			$2::timestamptz-make_interval(days=>age), CASE WHEN is_read THEN $2::timestamptz END, label
		FROM (VALUES
			(91,true,'read-old'),(90,true,'read-boundary'),(179,false,'unread-kept'),
			(181,false,'unread-old'),(180,false,'unread-boundary'),(89,true,'read-recent')
		) AS ages(age,is_read,label)`, second, now)
	assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 100)
	assertUnread(t, other.expect("GET", notificationPath+"/summary", "", 200), 3)
	rows := notificationRows(t, h, user)
	results := make(chan error, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(func() { results <- notifications.Cleanup(t.Context(), h.server.q, now) })
	}
	wg.Wait()
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if err := notifications.Cleanup(t.Context(), h.server.q, now); err != nil {
		t.Fatal(err)
	}
	if remaining := notificationRows(t, h, user); len(remaining) != 500 ||
		remaining[0].ID != rows[0].ID || remaining[499].ID != rows[499].ID {
		t.Fatalf("cap did not keep newest 500, got %d", len(remaining))
	}
	remaining := accountQuery[[]string](t, h, "SELECT array_agg(dedupe_key ORDER BY dedupe_key) FROM notifications WHERE user_id=$1", second)
	if !reflect.DeepEqual(remaining, []string{"read-boundary", "read-recent", "unread-boundary", "unread-kept"}) {
		t.Fatalf("unexpected surviving notices: %v", remaining)
	}
	assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 100)
	assertUnread(t, other.expect("GET", notificationPath+"/summary", "", 200), 2)
}

func TestIntegrationNotificationSecurityAndPolling(t *testing.T) {
	h := setup(t)
	for _, readPath := range []string{notificationPath, notificationPath + "/summary", preferencesPath} {
		modCode(t, h.expect("GET", readPath, "", 401), "unauthorized")
	}
	type mutation struct{ method, path, body string }
	mutations := []mutation{
		{"POST", notificationPath + "/1/read", ""},
		{"POST", notificationPath + "/read-all", "{}"},
		{"DELETE", notificationPath + "/1", ""},
		{"PUT", preferencesPath, `{"categories":[]}`},
	}
	for _, m := range mutations {
		modCode(t, h.expect(m.method, m.path, m.body, 401), "unauthorized")
	}
	reader, _ := notificationUser(t, h, "reader")
	call := func(m mutation, origin, csrf string, status int) (string, http.Header) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), m.method, reader.url+"/api/v1"+m.path, strings.NewReader(m.body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		res, err := reader.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = res.Body.Close() }()
		body, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != status || res.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("status=%d headers=%v body=%s, want %d with no-store", res.StatusCode, res.Header, body, status)
		}
		return string(body), res.Header
	}
	for _, m := range mutations {
		for _, headers := range [][2]string{
			{"", reader.csrf}, {"http://example.test.evil", reader.csrf}, {"http://example.test", ""},
			{"http://example.test", strings.Repeat("A", 43)},
		} {
			raw, _ := call(m, headers[0], headers[1], 403)
			modCode(t, raw, "csrf")
		}
	}
	for range 56 {
		reader.expect("POST", notificationPath+"/read-all", "{}", 200)
	}
	raw, headers := call(mutations[1], "http://example.test", reader.csrf, 429)
	modCode(t, raw, "rate_limit")
	if headers.Get("Retry-After") != "900" {
		t.Fatalf("Retry-After=%q", headers.Get("Retry-After"))
	}
	for range 120 {
		assertUnread(t, reader.expect("GET", notificationPath+"/summary", "", 200), 0)
	}
}

func TestIntegrationNotificationAccountDeletion(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	deleted := mustID(t, modID(t, h, "author"))
	other, retained := notificationUser(t, h, "reader")
	notificationEmit(t, h, notice(deleted, notifications.PasswordChanged, ""), notice(retained, notifications.PasswordChanged, ""))
	h.expect("PUT", preferencesPath, `{"categories":[{"category":"audience","enabled":false}]}`, 200)
	h.expect("DELETE", "/me", deleteAccount, 200)
	h.expect("GET", notificationPath, "", 401)
	if len(notificationRows(t, h, deleted)) != 0 ||
		accountQuery[int](t, h, "SELECT count(*) FROM notification_preferences WHERE user_id=$1", deleted) != 0 {
		t.Fatal("soft deletion left the recipient's notifications or preferences")
	}
	assertUnread(t, other.expect("GET", notificationPath+"/summary", "", 200), 1)
}
