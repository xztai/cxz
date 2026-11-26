package httpapi

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type moderationTarget struct {
	kind string
	id   int64
}

type adminHandler func(http.ResponseWriter, *http.Request, store.User) error

func (s *Server) adminEndpoint(fn adminHandler) http.HandlerFunc {
	return s.endpoint(func(w http.ResponseWriter, r *http.Request) error {
		actor, err := s.requireAdmin(r)
		if err != nil {
			return err
		}
		return fn(w, r, actor)
	})
}

func (s *Server) moderationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/posts/{id}/report", s.reportEndpoint("post"))
	mux.HandleFunc("POST /api/v1/posts/{id}/comments/{commentID}/report", s.reportEndpoint("comment"))
	mux.HandleFunc("POST /api/v1/authors/{nickname}/report", s.reportEndpoint("account"))
	mux.HandleFunc("GET /api/v1/admin/reports", s.adminEndpoint(s.adminReports))
	mux.HandleFunc("GET /api/v1/admin/reports/{id}", s.adminEndpoint(s.adminReport))
	mux.HandleFunc("POST /api/v1/admin/reports/{id}/resolve", s.closeReportEndpoint("resolved"))
	mux.HandleFunc("POST /api/v1/admin/reports/{id}/dismiss", s.closeReportEndpoint("dismissed"))
	mux.HandleFunc("GET /api/v1/admin/audit", s.adminEndpoint(s.adminAudit))
	mux.HandleFunc("GET /api/v1/admin/posts/{id}", s.adminTargetEndpoint("post"))
	mux.HandleFunc("GET /api/v1/admin/comments/{id}", s.adminTargetEndpoint("comment"))
	mux.HandleFunc("GET /api/v1/admin/accounts/{userId}", s.adminTargetEndpoint("account"))
	mux.HandleFunc("GET /api/v1/admin/accounts/{userId}/images/{kind}", s.adminEndpoint(s.adminProfileImage))
	mux.HandleFunc("POST /api/v1/admin/posts/{id}/hide", s.changeModerationEndpoint("post", true))
	mux.HandleFunc("POST /api/v1/admin/posts/{id}/restore", s.changeModerationEndpoint("post", false))
	mux.HandleFunc("POST /api/v1/admin/comments/{id}/hide", s.changeModerationEndpoint("comment", true))
	mux.HandleFunc("POST /api/v1/admin/comments/{id}/restore", s.changeModerationEndpoint("comment", false))
	mux.HandleFunc("POST /api/v1/admin/accounts/{userId}/block", s.changeModerationEndpoint("account", true))
	mux.HandleFunc("POST /api/v1/admin/accounts/{userId}/unblock", s.changeModerationEndpoint("account", false))
}

var (
	reportReasons  = []string{"spam", "harassment", "illegal_content", "explicit_content", "impersonation", "other"}
	reportStatuses = []string{"open", "resolved", "dismissed"}
	targetKinds    = []string{"post", "comment", "account"}
	auditActions   = []string{"report_resolved", "report_dismissed", "content_hidden", "content_restored", "account_blocked", "account_unblocked"}
)

type reportInput struct {
	Reason  string `json:"reason"`
	Comment string `json:"comment"`
}

func moderationNotFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	return err
}

func (t moderationTarget) lock(ctx context.Context, q *store.Queries) error {
	return q.LockModerationTarget(ctx, store.LockModerationTargetParams{TargetType: t.kind, TargetID: t.id})
}

func (s *Server) reportEndpoint(kind string) http.HandlerFunc {
	return s.endpoint(func(w http.ResponseWriter, r *http.Request) error {
		u, err := s.requireUser(r)
		if err != nil {
			return err
		}
		in, err := decode[reportInput](r)
		if err != nil {
			return err
		}
		if !slices.Contains(reportReasons, in.Reason) || utf8.RuneCountInString(in.Comment) > 1000 ||
			strings.ContainsRune(in.Comment, 0) || (in.Reason == "other" && strings.TrimSpace(in.Comment) == "") {
			return invalid()
		}
		ctx := r.Context()
		var id, postID int64
		var nickname string
		switch kind {
		case "post":
			id, err = pathID(r, "id")
		case "comment":
			id, err = pathID(r, "commentID")
			if err == nil {
				postID, err = pathID(r, "id")
			}
		case "account":
			var ok bool
			nickname, ok = auth.NormalizeNickname(r.PathValue("nickname"))
			if !ok {
				return missing()
			}
			var p store.ModerationReportAccountRow
			p, err = s.q.ModerationReportAccount(ctx, nickname)
			id = p.ID
		}
		if err != nil {
			return moderationNotFound(err)
		}
		target := moderationTarget{kind, id}
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer socialRollback(tx)
		q := store.New(tx)
		if err := target.lock(ctx, q); err != nil {
			return err
		}
		u, err = q.LockUser(ctx, u.ID)
		if err != nil {
			return err
		}
		if u.BlockedAt.Valid || !u.EmailVerified {
			return problem(401, "unauthorized", "Войдите в аккаунт.")
		}
		owner, evidence, err := target.reportEvidence(ctx, q, u.ID, postID, nickname)
		if err != nil {
			return moderationNotFound(err)
		}
		if owner == u.ID {
			return problem(422, "report_self", "На собственный аккаунт или контент пожаловаться нельзя.")
		}
		duplicate, err := q.HasOpenModerationReport(ctx, store.HasOpenModerationReportParams{ReporterID: u.ID, TargetType: kind, TargetID: id})
		if err != nil {
			return err
		}
		if !duplicate {
			quota, err := q.ModerationReportQuota(ctx, u.ID)
			if err != nil {
				return err
			}
			if quota.Hits >= 20 {
				w.Header().Set("Retry-After", strconv.FormatInt(int64(max(1, quota.RetryAfter)), 10))
				return problem(429, "rate_limit", "Слишком много жалоб. Попробуйте позже.")
			}
			raw, err := json.Marshal(evidence)
			if err != nil {
				return err
			}
			if err := q.CreateModerationReport(ctx, store.CreateModerationReportParams{
				ReporterID: u.ID, TargetType: kind, TargetID: id, Reason: in.Reason, Comment: in.Comment, Evidence: raw,
			}); err != nil {
				return err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		return respond(w, 202, map[string]string{"message": "Жалоба принята."})
	})
}

func (t moderationTarget) reportEvidence(ctx context.Context, q *store.Queries, viewer, postID int64, nickname string) (int64, map[string]string, error) {
	switch t.kind {
	case "post":
		p, err := q.ModerationReportPost(ctx, t.id)
		return p.AuthorID, map[string]string{"title": p.Title, "teaser": p.Teaser, "bodyMarkdown": p.BodyMarkdown}, err
	case "comment":
		c, err := q.ModerationReportComment(ctx, store.ModerationReportCommentParams{ID: t.id, PostID: postID, ViewerID: viewer})
		return c.UserID, map[string]string{"body": c.Body}, err
	case "account":
		p, err := q.ModerationReportAccount(ctx, nickname)
		if err == nil && p.ID != t.id {
			err = pgx.ErrNoRows
		}
		return p.ID, map[string]string{"nickname": p.Nickname, "displayName": p.DisplayName}, err
	}
	return 0, nil, missing()
}

func moderationReason(raw string) (string, error) {
	reason := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(reason); n < 10 || n > 1000 || strings.ContainsRune(reason, 0) {
		return "", problem(422, "reason_required", "Укажите причину от 10 до 1000 символов.")
	}
	return reason, nil
}

func closeModerationReports(ctx context.Context, q *store.Queries, t moderationTarget, reportID, actor int64, status, reason string, all bool) (int64, error) {
	rep, err := q.LockModerationReport(ctx, reportID)
	if err != nil {
		return 0, moderationNotFound(err)
	}
	if rep.TargetType != t.kind || rep.TargetID != t.id {
		return 0, problem(409, "report_target_mismatch", "Жалоба относится к другой цели.")
	}
	if rep.Status != "open" {
		return 0, problem(409, "report_closed", "Жалоба уже закрыта.")
	}
	return q.CloseModerationReports(ctx, store.CloseModerationReportsParams{
		TargetType: t.kind, TargetID: t.id, ReportID: reportID, CloseAll: all, NewStatus: status,
		ActorID: pgID(actor), Reason: pgText(reason), Action: "report_" + status,
	})
}

func pgID(id int64) pgtype.Int8      { return pgtype.Int8{Int64: id, Valid: id != 0} }
func pgText(text string) pgtype.Text { return pgtype.Text{String: text, Valid: text != ""} }

func (s *Server) closeReportEndpoint(status string) http.HandlerFunc {
	return s.adminEndpoint(func(w http.ResponseWriter, r *http.Request, actor store.User) error {
		id, err := pathID(r, "id")
		if err != nil {
			return err
		}
		in, err := decode[struct {
			Reason   string `json:"reason"`
			CloseAll bool   `json:"closeAllForTarget"`
		}](r)
		if err != nil {
			return err
		}
		reason, err := moderationReason(in.Reason)
		if err != nil {
			return err
		}
		ctx := r.Context()
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer socialRollback(tx)
		q := store.New(tx)
		rep, err := q.ModerationReport(ctx, id)
		if err != nil {
			return moderationNotFound(err)
		}
		target := moderationTarget{rep.TargetType, rep.TargetID}
		if err := target.lock(ctx, q); err != nil {
			return err
		}
		count, err := closeModerationReports(ctx, q, target, id, actor.ID, status, reason, in.CloseAll)
		if err != nil {
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		return respond(w, 200, map[string]int64{"closedCount": count})
	})
}

func targetPathID(r *http.Request, kind string) (int64, error) {
	if kind == "account" {
		return pathID(r, "userId")
	}
	return pathID(r, "id")
}

func (s *Server) changeModerationEndpoint(kind string, apply bool) http.HandlerFunc {
	return s.adminEndpoint(func(w http.ResponseWriter, r *http.Request, actor store.User) error {
		id, err := targetPathID(r, kind)
		if err != nil {
			return err
		}
		in, err := decode[struct {
			Reason   string  `json:"reason"`
			ReportID *string `json:"reportId"`
		}](r)
		if err != nil {
			return err
		}
		reason, err := moderationReason(in.Reason)
		if err != nil {
			return err
		}
		var reportID int64
		if in.ReportID != nil {
			reportID, err = strconv.ParseInt(*in.ReportID, 10, 64)
			if err != nil || reportID < 1 {
				return invalid()
			}
		}
		ctx := r.Context()
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer socialRollback(tx)
		q := store.New(tx)
		target := moderationTarget{kind, id}
		if err := target.lock(ctx, q); err != nil {
			return err
		}
		if kind != "account" {
			if err := q.LockModerationContentOwner(ctx, store.LockModerationContentOwnerParams{Kind: kind, TargetID: id}); err != nil {
				return err
			}
		}
		action, owner, err := s.changeModeration(ctx, tx, q, target, actor.ID, reason, apply)
		if err != nil {
			return moderationNotFound(err)
		}
		if reportID != 0 {
			if _, err := closeModerationReports(ctx, q, target, reportID, actor.ID, "resolved", reason, false); err != nil {
				return err
			}
		}
		auditID, err := q.InsertModerationAudit(ctx, store.InsertModerationAuditParams{
			ActorID: actor.ID, Action: action, TargetType: kind, TargetID: id, ReportID: pgID(reportID), Reason: reason,
		})
		if err != nil {
			return err
		}
		switch notifications.Type(action) {
		case notifications.ContentHidden, notifications.ContentRestored, notifications.AccountUnblocked:
			event := notifications.Event{
				Type: notifications.Type(action), RecipientID: owner, InitiatorID: actor.ID,
				DedupeKey: fmt.Sprintf("moderation:%d", auditID),
			}
			if kind != "account" {
				event.Params = jsontext.Value(fmt.Sprintf(`{"targetKind":%q,"targetId":%d}`, kind, id))
			}
			_ = s.notices.Emit(ctx, tx, event)
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		return respond(w, 200, map[string]string{"message": "Действие выполнено."})
	})
}

func (s *Server) changeModeration(ctx context.Context, tx pgx.Tx, q *store.Queries, t moderationTarget, actor int64, reason string, apply bool) (string, int64, error) {
	var at pgtype.Timestamptz
	var by pgtype.Int8
	var note pgtype.Text
	contentAction := "content_restored"
	accountAction := "account_unblocked"
	if apply {
		at, by, note = pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}, pgID(actor), pgText(reason)
		contentAction, accountAction = "content_hidden", "account_blocked"
	}
	switch t.kind {
	case "post":
		p, err := q.LockModerationPost(ctx, t.id)
		if err != nil {
			return "", 0, err
		}
		if err := checkHidden(p.HiddenAt.Valid, apply); err != nil {
			return "", 0, err
		}
		return contentAction, p.AuthorID, q.SetModerationPost(ctx, store.SetModerationPostParams{ID: t.id, HiddenAt: at, HiddenBy: by, HiddenReason: note})
	case "comment":
		c, err := q.LockModerationComment(ctx, t.id)
		if err != nil {
			return "", 0, err
		}
		if err := checkHidden(c.HiddenAt.Valid, apply); err != nil {
			return "", 0, err
		}
		return contentAction, c.UserID, q.SetModerationComment(ctx, store.SetModerationCommentParams{ID: t.id, HiddenAt: at, HiddenBy: by, HiddenReason: note})
	case "account":
		u, err := q.LockUser(ctx, t.id)
		if err != nil {
			return "", 0, err
		}
		if u.DeletedAt.Valid {
			return "", 0, missing()
		}
		if apply && (t.id == actor || u.IsAdmin) {
			return "", 0, problem(409, "cannot_block_admin", "Нельзя заблокировать администратора.")
		}
		if apply && u.BlockedAt.Valid {
			return "", 0, problem(409, "already_blocked", "Аккаунт уже заблокирован.")
		}
		if !apply && !u.BlockedAt.Valid {
			return "", 0, problem(409, "not_blocked", "Аккаунт не заблокирован.")
		}
		if apply {
			if err := s.blockAccountBilling(ctx, tx, q, t.id, at, by, note); err != nil {
				return "", 0, err
			}
		} else if err := q.SetAccountBlock(ctx, store.SetAccountBlockParams{ID: t.id, BlockedAt: at, BlockedBy: by, BlockReason: note}); err != nil {
			return "", 0, err
		}
		return accountAction, t.id, nil
	}
	return "", 0, missing()
}

func (s *Server) blockAccountBilling(ctx context.Context, tx pgx.Tx, q *store.Queries, id int64, at pgtype.Timestamptz, by pgtype.Int8, reason pgtype.Text) error {
	// The existing block trigger stops agreements and cancels unsent payments.
	// Under its agreement locks, snapshot the exact rows about to change.
	if err := q.LockAccountAgreements(ctx, id); err != nil {
		return err
	}
	if err := q.StageStoppedSubscriptions(ctx, store.StageStoppedSubscriptionsParams{AuthorID: id, Code: notifications.AuthorBlocked}); err != nil {
		return err
	}
	paymentIDs, err := q.LockAuthorUnsentPaymentIDs(ctx, id)
	if err != nil {
		return err
	}
	if err := q.SetAccountBlock(ctx, store.SetAccountBlockParams{ID: id, BlockedAt: at, BlockedBy: by, BlockReason: reason}); err != nil {
		return err
	}
	if len(paymentIDs) == 0 {
		return nil
	}
	rows, err := q.CanceledPaymentNotificationDetails(ctx, paymentIDs)
	if err != nil {
		return err
	}
	events := make([]notifications.Event, 0, len(rows))
	for _, row := range rows {
		events = append(events, notifications.PaymentEvent(row.SubscriberID, row.PaymentID, "canceled", row.FailureCode, row.Renewal))
	}
	_ = s.notices.EmitBatch(ctx, tx, events)
	return nil
}

func checkHidden(hidden, apply bool) error {
	if apply && hidden {
		return problem(409, "already_hidden", "Контент уже скрыт.")
	}
	if !apply && !hidden {
		return problem(409, "not_hidden", "Контент не скрыт явно.")
	}
	return nil
}
