package main

import (
	"encoding/json/v2"
	"time"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *seeder) createModeration() error {
	const blockedAuthor = "anna-shum"
	const blockedSubscriber = "vera-nik"
	const activeAuthor = "gleb-sad"
	const reason = "Учебное решение модератора."

	actor := s.users["admin"]
	reporter := s.users["reader"]
	for _, sample := range []struct{ user, tier string }{
		{blockedAuthor, "Архив концертов"},
		{activeAuthor, "Клуб садоводов"},
	} {
		tier, err := s.q.CreateTier(s.ctx, store.CreateTierParams{
			AuthorID: s.users[sample.user], Name: sample.tier, Description: "Учебный уровень подписки.", PriceKopecks: 15000,
		})
		if err != nil {
			return err
		}
		s.tiers[sample.tier] = tier
	}
	for _, subscription := range []paidFixture{
		{user: "reader", tier: "Архив концертов", until: s.now.AddDate(0, 0, 12), months: 1, renew: true},
		{user: denis, tier: "Архив концертов", until: s.now.AddDate(0, 0, 10), months: 1, renew: true},
		{user: denis, tier: "Клуб садоводов", until: s.now.AddDate(0, 0, 2), months: 1},
		{user: blockedSubscriber, tier: "Клуб садоводов", until: s.now.AddDate(0, 0, 16), months: 1, renew: true},
	} {
		if err := s.paid(subscription); err != nil {
			return err
		}
	}
	hidden, err := s.q.CreatePost(s.ctx, store.CreatePostParams{
		AuthorID: s.users[activeAuthor], Title: "Записи о летнем саде", Teaser: "Учебный анонс.",
		BodyMarkdown: "## Заметки из садового дневника",
	})
	if err != nil {
		return err
	}
	blocked, err := s.q.CreatePost(s.ctx, store.CreatePostParams{
		AuthorID: s.users[blockedAuthor], Title: "Записи камерного концерта", Teaser: "Учебный анонс концерта.",
		BodyMarkdown: "## Полевые записи камерного концерта",
	})
	if err != nil {
		return err
	}
	published := s.now.AddDate(0, 0, -1)
	if _, err := s.tx.Exec(s.ctx, `UPDATE posts SET created_at=$1,updated_at=$1,published_at=$1
		WHERE id IN ($2,$3)`, published, hidden.ID, blocked.ID); err != nil {
		return err
	}
	visible := instant(s.now.Add(-time.Minute))
	note := pgtype.Text{String: reason, Valid: true}
	comment, err := s.q.CreateComment(s.ctx, store.CreateCommentParams{
		PostID: hidden.ID, UserID: s.users[blockedSubscriber], Body: "Учебный комментарий подписчика.",
	})
	if err != nil {
		return err
	}
	if _, err := s.tx.Exec(s.ctx, "UPDATE post_comments SET created_at=$2 WHERE id=$1", comment.ID, s.now.Add(-time.Hour)); err != nil {
		return err
	}
	for _, report := range []struct {
		kind, outcome string
		id            int64
		evidence      map[string]string
	}{
		{"post", "resolved", hidden.ID, map[string]string{"title": hidden.Title, "teaser": hidden.Teaser, "bodyMarkdown": hidden.BodyMarkdown}},
		{"comment", "dismissed", comment.ID, map[string]string{"body": comment.Body}},
		{"account", "open", blocked.AuthorID, map[string]string{"nickname": "seed-" + blockedAuthor, "displayName": "Анна Шум"}},
	} {
		raw, err := json.Marshal(report.evidence)
		if err != nil {
			return err
		}
		if err := s.q.CreateModerationReport(s.ctx, store.CreateModerationReportParams{
			ReporterID: reporter, TargetType: report.kind, TargetID: report.id, Reason: "spam", Evidence: raw,
			Comment: "Учебная жалоба.",
		}); err != nil {
			return err
		}
		if report.outcome == "open" {
			continue
		}
		var id int64
		if err := s.tx.QueryRow(s.ctx, `SELECT id FROM moderation_reports
			WHERE reporter_id=$1 AND target_type=$2 AND target_id=$3 AND status='open'`,
			reporter, report.kind, report.id).Scan(&id); err != nil {
			return err
		}
		if _, err := s.q.CloseModerationReports(s.ctx, store.CloseModerationReportsParams{
			ReportID: id, TargetType: report.kind, TargetID: report.id, ActorID: nullableID(actor),
			Reason: note, NewStatus: report.outcome, Action: "report_" + report.outcome,
		}); err != nil {
			return err
		}
		if report.kind == "post" {
			if err := s.q.SetModerationPost(s.ctx, store.SetModerationPostParams{ID: hidden.ID, HiddenAt: visible, HiddenBy: nullableID(actor), HiddenReason: note}); err != nil {
				return err
			}
			if _, err := s.q.InsertModerationAudit(s.ctx, store.InsertModerationAuditParams{
				ActorID: actor, Action: "content_hidden", TargetType: "post", TargetID: hidden.ID, ReportID: nullableID(id), Reason: reason,
			}); err != nil {
				return err
			}
		}
	}
	for _, id := range []int64{s.users[blockedAuthor], s.users[blockedSubscriber]} {
		if err := s.q.SetAccountBlock(s.ctx, store.SetAccountBlockParams{ID: id, BlockedAt: visible, BlockedBy: nullableID(actor), BlockReason: note}); err != nil {
			return err
		}
		if _, err := s.q.InsertModerationAudit(s.ctx, store.InsertModerationAuditParams{
			ActorID: actor, Action: "account_blocked", TargetType: "account", TargetID: id, Reason: reason,
		}); err != nil {
			return err
		}
	}
	return nil
}
