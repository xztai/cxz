package httpapi

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func moderationTime(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	return new(t.Time.UTC())
}

func moderationID(id int64) *string {
	if id == 0 {
		return nil
	}
	return new(strconv.FormatInt(id, 10))
}

func nullableModerationText(text pgtype.Text) *string {
	if text.Valid {
		return new(text.String)
	}
	return nil
}

func moderationText(text string) *string {
	if text == "" {
		return nil
	}
	return new(text)
}

type adminReporter struct {
	ID       string  `json:"id"`
	Nickname *string `json:"nickname"`
}

type adminReport struct {
	ID          string        `json:"id"`
	TargetType  string        `json:"targetType"`
	TargetID    string        `json:"targetId"`
	Reporter    adminReporter `json:"reporter"`
	Reason      string        `json:"reason"`
	Comment     string        `json:"comment"`
	Status      string        `json:"status"`
	ClosedBy    *string       `json:"closedBy"`
	ClosedAt    *time.Time    `json:"closedAt"`
	CloseReason *string       `json:"closeReason"`
	CreatedAt   time.Time     `json:"createdAt"`
}

func reportDTO(r store.ModerationTargetReportsRow) adminReport {
	return adminReport{
		ID: strconv.FormatInt(r.ID, 10), TargetType: r.TargetType, TargetID: strconv.FormatInt(r.TargetID, 10),
		Reporter: adminReporter{ID: strconv.FormatInt(r.ReporterID, 10), Nickname: moderationText(r.ReporterNickname)},
		Reason:   r.Reason, Comment: r.Comment, Status: r.Status, ClosedBy: moderationID(r.ClosedBy.Int64),
		ClosedAt: moderationTime(r.ClosedAt), CloseReason: moderationText(r.CloseReason.String), CreatedAt: r.CreatedAt.Time.UTC(),
	}
}

type adminTarget struct {
	Type     string  `json:"type"`
	ID       string  `json:"id"`
	OwnerID  *string `json:"ownerId"`
	Nickname *string `json:"nickname"`
	Label    *string `json:"label"`
	PostID   *string `json:"postId"`
	State    string  `json:"state"`
}

func targetDTO(t moderationTarget, row store.ModerationTargetRow) adminTarget {
	return adminTarget{
		Type: t.kind, ID: strconv.FormatInt(t.id, 10), OwnerID: moderationID(row.OwnerID),
		Nickname: moderationText(row.Nickname), Label: moderationText(row.Label),
		PostID: moderationID(row.PostID.Int64), State: row.State,
	}
}

func (s *Server) adminReports(w http.ResponseWriter, r *http.Request, _ store.User) error {
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	query := r.URL.Query()
	status, kind := query.Get("status"), query.Get("targetType")
	if status == "" {
		status = "open"
	}
	if !slices.Contains(reportStatuses, status) || (kind != "" && !slices.Contains(targetKinds, kind)) {
		return invalid()
	}
	rows, err := s.q.ModerationReportQueue(r.Context(), store.ModerationReportQueueParams{FilterStatus: status, FilterTarget: kind, Offset: offset})
	if err != nil {
		return err
	}
	type queueItem struct {
		adminReport
		Target    adminTarget `json:"target"`
		OpenCount int64       `json:"openCount"`
	}
	items := make([]queueItem, 0, min(24, len(rows)))
	for _, row := range rows[:min(24, len(rows))] {
		report := reportDTO(store.ModerationTargetReportsRow{
			ID: row.ID, TargetType: row.TargetType, TargetID: row.TargetID, ReporterID: row.ReporterID,
			ReporterNickname: row.ReporterNickname, Reason: row.Reason, Comment: row.Comment, Status: row.Status,
			ClosedBy: row.ClosedBy, CloseReason: row.CloseReason, ClosedAt: row.ClosedAt, CreatedAt: row.CreatedAt,
		})
		target := targetDTO(moderationTarget{row.TargetType, row.TargetID}, store.ModerationTargetRow{
			OwnerID: row.OwnerID, Nickname: row.TargetNickname, Label: row.TargetLabel, PostID: row.PostID, State: row.TargetState,
		})
		items = append(items, queueItem{adminReport: report, Target: target, OpenCount: row.OpenCount})
	}
	return respond(w, 200, map[string]any{"reports": items, "hasMore": len(rows) > 24})
}

type adminAuditEntry struct {
	ID         string         `json:"id"`
	ActorID    string         `json:"actorId"`
	Action     string         `json:"action"`
	TargetType string         `json:"targetType"`
	TargetID   string         `json:"targetId"`
	ReportID   *string        `json:"reportId"`
	Reason     string         `json:"reason"`
	Details    jsontext.Value `json:"details"`
	CreatedAt  time.Time      `json:"createdAt"`
}

func auditDTO(rows []store.ModerationAudit) []adminAuditEntry {
	items := make([]adminAuditEntry, 0, len(rows))
	for _, row := range rows {
		items = append(items, adminAuditEntry{
			ID: strconv.FormatInt(row.ID, 10), ActorID: strconv.FormatInt(row.ActorID, 10), Action: row.Action,
			TargetType: row.TargetType, TargetID: strconv.FormatInt(row.TargetID, 10), ReportID: moderationID(row.ReportID.Int64),
			Reason: row.Reason, Details: row.Details, CreatedAt: row.CreatedAt.Time.UTC(),
		})
	}
	return items
}

func auditFilterID(raw string) (int64, error) {
	if raw == "" {
		return 0, nil
	}
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id < 1 {
		return 0, invalid()
	}
	return id, nil
}

func auditFilterTime(raw string) (pgtype.Timestamptz, error) {
	if raw == "" {
		return pgtype.Timestamptz{}, nil
	}
	at, err := time.Parse(time.RFC3339, raw)
	_, offset := at.Zone()
	if err != nil || offset != 0 {
		return pgtype.Timestamptz{}, invalid()
	}
	return pgtype.Timestamptz{Time: at.UTC(), Valid: true}, nil
}

func (s *Server) adminAudit(w http.ResponseWriter, r *http.Request, _ store.User) error {
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	query := r.URL.Query()
	kind, action := query.Get("targetType"), query.Get("action")
	if (kind != "" && !slices.Contains(targetKinds, kind)) || (action != "" && !slices.Contains(auditActions, action)) {
		return invalid()
	}
	actor, err := auditFilterID(query.Get("actorId"))
	if err != nil {
		return err
	}
	id, err := auditFilterID(query.Get("targetId"))
	if err != nil {
		return err
	}
	from, err := auditFilterTime(query.Get("from"))
	if err != nil {
		return err
	}
	to, err := auditFilterTime(query.Get("to"))
	if err != nil || (from.Valid && to.Valid && !from.Time.Before(to.Time)) {
		return invalid()
	}
	rows, err := s.q.ListModerationAudit(r.Context(), store.ListModerationAuditParams{
		FilterActor: actor, FilterAction: action, FilterTarget: kind, FilterID: id, FromTime: from, ToTime: to, Offset: offset,
	})
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"audit": auditDTO(rows[:min(24, len(rows))]), "hasMore": len(rows) > 24})
}

type adminTargetDetail struct {
	Target  adminTarget       `json:"target"`
	Live    any               `json:"live"`
	Reports []adminReport     `json:"reports"`
	Audit   []adminAuditEntry `json:"audit"`
}

func (s *Server) adminReport(w http.ResponseWriter, r *http.Request, _ store.User) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := readSnapshot(ctx, s.pool)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	report, err := q.ModerationReport(ctx, id)
	if err != nil {
		return moderationNotFound(err)
	}
	t := moderationTarget{report.TargetType, report.TargetID}
	detail, err := t.detail(ctx, q, true)
	if err != nil {
		return err
	}
	var selected adminReport
	reportID := strconv.FormatInt(report.ID, 10)
	for _, rep := range detail.Reports {
		if rep.ID == reportID {
			selected = rep
			break
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	type reportEvidence struct {
		adminReport
		Evidence jsontext.Value `json:"evidence"`
	}
	return respond(w, 200, struct {
		adminTargetDetail
		Report reportEvidence `json:"report"`
	}{adminTargetDetail: detail, Report: reportEvidence{adminReport: selected, Evidence: report.Evidence}})
}

func (s *Server) adminTargetEndpoint(kind string) http.HandlerFunc {
	return s.adminEndpoint(func(w http.ResponseWriter, r *http.Request, _ store.User) error {
		id, err := targetPathID(r, kind)
		if err != nil {
			return err
		}
		ctx := r.Context()
		tx, err := readSnapshot(ctx, s.pool)
		if err != nil {
			return err
		}
		defer socialRollback(tx)
		detail, err := (moderationTarget{kind, id}).detail(ctx, store.New(tx), false)
		if err != nil {
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		return respond(w, 200, detail)
	})
}

func (t moderationTarget) detail(ctx context.Context, q *store.Queries, allowDeleted bool) (adminTargetDetail, error) {
	row, err := q.ModerationTarget(ctx, store.ModerationTargetParams{TargetType: t.kind, TargetID: t.id})
	if allowDeleted && errors.Is(err, pgx.ErrNoRows) {
		row.State = "deleted"
	} else if err != nil {
		return adminTargetDetail{}, moderationNotFound(err)
	}
	result := adminTargetDetail{Target: targetDTO(t, row)}
	if row.State != "deleted" {
		result.Live, err = t.live(ctx, q)
		if err != nil {
			return result, err
		}
	}
	reports, err := q.ModerationTargetReports(ctx, store.ModerationTargetReportsParams{TargetType: t.kind, TargetID: t.id})
	if err != nil {
		return result, err
	}
	result.Reports = make([]adminReport, 0, len(reports))
	for _, report := range reports {
		result.Reports = append(result.Reports, reportDTO(report))
	}
	audit, err := q.ModerationTargetAudit(ctx, store.ModerationTargetAuditParams{TargetType: t.kind, TargetID: t.id})
	if err != nil {
		return result, err
	}
	result.Audit = auditDTO(audit)
	return result, nil
}

type adminContentModeration struct {
	HiddenAt     *time.Time `json:"hiddenAt"`
	HiddenBy     *string    `json:"hiddenBy"`
	HiddenReason *string    `json:"hiddenReason"`
}

func (t moderationTarget) live(ctx context.Context, q *store.Queries) (any, error) {
	switch t.kind {
	case "post":
		// Admin review includes drafts and paywalled bodies and uses only attached, ready files.
		p, err := q.ModerationPostDetail(ctx, t.id)
		if err != nil {
			return nil, err
		}
		files, err := postFiles(ctx, q, t.id)
		if err != nil {
			return nil, err
		}
		return struct {
			PostListItem
			AuthorID     string                 `json:"authorId"`
			BodyMarkdown string                 `json:"bodyMarkdown"`
			Media        []PostFile             `json:"media"`
			CreatedAt    time.Time              `json:"createdAt"`
			UpdatedAt    time.Time              `json:"updatedAt"`
			Moderation   adminContentModeration `json:"moderation"`
		}{
			PostListItem: PostListItem{
				PostSummary:     postSummary(p.ID, p.Nickname, p.Title, p.Teaser, p.MinimumTierID, p.PublishedAt),
				MinimumTierName: moderationText(p.MinimumTierName.String),
			},
			AuthorID: strconv.FormatInt(p.AuthorID, 10), BodyMarkdown: p.BodyMarkdown, Media: files,
			CreatedAt: p.CreatedAt.Time.UTC(), UpdatedAt: p.UpdatedAt.Time.UTC(),
			Moderation: adminContentModeration{moderationTime(p.HiddenAt), moderationID(p.HiddenBy.Int64), moderationText(p.HiddenReason.String)},
		}, nil
	case "comment":
		c, err := q.ModerationCommentDetail(ctx, t.id)
		if err != nil {
			return nil, err
		}
		return struct {
			ID         string                 `json:"id"`
			PostID     string                 `json:"postId"`
			UserID     string                 `json:"userId"`
			Nickname   string                 `json:"nickname"`
			Body       string                 `json:"body"`
			CreatedAt  time.Time              `json:"createdAt"`
			Moderation adminContentModeration `json:"moderation"`
		}{
			ID: strconv.FormatInt(c.ID, 10), PostID: strconv.FormatInt(c.PostID, 10), UserID: strconv.FormatInt(c.UserID, 10),
			Nickname: c.Nickname, Body: c.Body, CreatedAt: c.CreatedAt.Time.UTC(),
			Moderation: adminContentModeration{moderationTime(c.HiddenAt), moderationID(c.HiddenBy.Int64), moderationText(c.HiddenReason.String)},
		}, nil
	case "account":
		u, err := q.ModerationAccountDetail(ctx, t.id)
		if err != nil {
			return nil, err
		}
		images, err := q.ProfileImages(ctx, t.id)
		if err != nil {
			return nil, err
		}
		media := make(map[string]*ImageMetadata, len(images))
		for _, img := range images {
			path := "/api/v1/admin/accounts/" + strconv.FormatInt(u.ID, 10) + "/images/" + img.Kind
			media[img.Kind] = &ImageMetadata{URL: path, ContentType: img.ContentType, SizeBytes: img.SizeBytes, Width: img.Width, Height: img.Height}
		}
		return struct {
			ID            string                    `json:"id"`
			Nickname      string                    `json:"nickname"`
			DisplayName   *string                   `json:"displayName"`
			Description   *string                   `json:"description"`
			EmailVerified bool                      `json:"emailVerified"`
			IsAdmin       bool                      `json:"isAdmin"`
			CreatedAt     time.Time                 `json:"createdAt"`
			BlockedAt     *time.Time                `json:"blockedAt"`
			BlockedBy     *string                   `json:"blockedBy"`
			BlockReason   *string                   `json:"blockReason"`
			Images        map[string]*ImageMetadata `json:"images"`
		}{
			ID: strconv.FormatInt(u.ID, 10), Nickname: u.Nickname,
			DisplayName: moderationText(u.DisplayName.String), Description: nullableModerationText(u.Description),
			EmailVerified: u.EmailVerified, IsAdmin: u.IsAdmin, CreatedAt: u.CreatedAt.Time.UTC(),
			BlockedAt: moderationTime(u.BlockedAt), BlockedBy: moderationID(u.BlockedBy.Int64),
			BlockReason: moderationText(u.BlockReason.String), Images: media,
		}, nil
	}
	return nil, missing()
}

func (s *Server) adminProfileImage(w http.ResponseWriter, r *http.Request, _ store.User) error {
	id, err := pathID(r, "userId")
	if err != nil {
		return err
	}
	kind := r.PathValue("kind")
	if !validKind(kind) {
		return missing()
	}
	img, err := s.q.ModerationProfileImage(r.Context(), store.ModerationProfileImageParams{UserID: id, Kind: kind})
	if err != nil {
		return moderationNotFound(err)
	}
	return s.serveProfileImage(w, r, img)
}
