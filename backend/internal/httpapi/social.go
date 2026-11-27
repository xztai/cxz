package httpapi

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"net/url"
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

type feedCursor struct {
	Time time.Time `json:"time"`
	ID   int64     `json:"id"`
}

func readFeedCursor(raw string) (feedCursor, error) {
	var c feedCursor
	if raw == "" {
		return c, nil
	}
	if len(raw) > 256 {
		return c, invalid()
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return c, invalid()
	}
	if err = json.Unmarshal(b, &c, json.RejectUnknownMembers(true)); err != nil || c.ID < 1 || c.Time.IsZero() {
		return c, invalid()
	}
	return c, nil
}

func feedFilters(r *http.Request) (store.ListFeedParams, error) {
	var filters store.ListFeedParams
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return filters, invalid()
	}
	for _, name := range []string{"cursor", "author", "accessibleOnly"} {
		if len(query[name]) > 1 {
			return filters, invalid()
		}
	}
	if query.Has("author") {
		nickname, ok := auth.NormalizeNickname(query.Get("author"))
		if !ok {
			return filters, invalid()
		}
		filters.AuthorNickname = nickname
	}
	if query.Has("accessibleOnly") {
		switch query.Get("accessibleOnly") {
		case "true":
			filters.AccessibleOnly = true
		case "false":
		default:
			return filters, invalid()
		}
	}
	cursor, err := readFeedCursor(query.Get("cursor"))
	filters.BeforeID = cursor.ID
	filters.BeforeTime = pgtype.Timestamptz{Time: cursor.Time, Valid: cursor.ID != 0}
	return filters, err
}

type feedMediaSummary struct {
	Images      int64 `json:"images"`
	Audio       int64 `json:"audio"`
	Video       int64 `json:"video"`
	Attachments int64 `json:"attachments"`
}

func (s *Server) feed(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	filters, err := feedFilters(r)
	if err != nil {
		return err
	}
	filters.ViewerID = u.ID
	rows, err := s.q.ListFeed(r.Context(), filters)
	if err != nil {
		return err
	}
	type item struct {
		PostListItem
		AuthorName          string           `json:"authorName"`
		CanRead             bool             `json:"canRead"`
		PreviewThumbnailURL *string          `json:"previewThumbnailUrl"`
		MediaSummary        feedMediaSummary `json:"mediaSummary"`
	}
	items := make([]item, 0, min(24, len(rows)))
	for _, p := range rows[:min(24, len(rows))] {
		var preview *string
		if p.CanRead && p.PreviewMediaID != 0 {
			preview = new(postThumbnailURL(strconv.FormatInt(p.PreviewMediaID, 10)))
		}
		items = append(items, item{
			PostListItem: PostListItem{
				PostSummary:     postSummary(p.ID, p.Nickname, p.Title, p.Teaser, p.MinimumTierID, p.PublishedAt),
				MinimumTierName: moderationText(p.MinimumTierName.String),
			},
			AuthorName:          p.DisplayName,
			CanRead:             p.CanRead,
			PreviewThumbnailURL: preview,
			MediaSummary:        feedMediaSummary{Images: p.Images, Audio: p.Audio, Video: p.Video, Attachments: p.Attachments},
		})
	}
	var next *string
	if len(rows) > 24 {
		p := rows[23]
		b, err := json.Marshal(feedCursor{Time: p.PublishedAt.Time.UTC(), ID: p.ID})
		if err != nil {
			return err
		}
		next = new(base64.RawURLEncoding.EncodeToString(b))
	}
	return respond(w, 200, map[string]any{"posts": items, "nextCursor": next})
}

func (s *Server) feedAuthors(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	rows, err := s.q.ListFeedAuthors(r.Context(), u.ID)
	if err != nil {
		return err
	}
	type author struct {
		Nickname    string         `json:"nickname"`
		DisplayName string         `json:"displayName"`
		Avatar      *ImageMetadata `json:"avatar"`
	}
	authors := make([]author, 0, len(rows))
	for _, row := range rows {
		a := author{Nickname: row.Nickname, DisplayName: row.DisplayName}
		if row.AvatarSha256 != "" {
			a.Avatar = publicImageMetadata(row.Nickname, "avatar", row.AvatarSha256, row.AvatarContentType, row.AvatarSizeBytes, row.AvatarWidth, row.AvatarHeight)
		}
		authors = append(authors, a)
	}
	return respond(w, 200, map[string]any{"authors": authors})
}

type InteractionSummary struct {
	LikeCount    int64 `json:"likeCount"`
	Liked        bool  `json:"liked"`
	CommentCount int64 `json:"commentCount"`
}

func summaryDTO(s store.InteractionSummaryRow) InteractionSummary {
	return InteractionSummary{s.LikeCount, s.Liked, s.CommentCount}
}

type Comment struct {
	ID        string    `json:"id"`
	PostID    string    `json:"postId"`
	Nickname  string    `json:"nickname"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
	Own       bool      `json:"own"`
}

func socialRollback(tx pgx.Tx) {
	ctx, done := context.WithTimeout(context.Background(), time.Second)
	defer done()
	_ = tx.Rollback(ctx)
}
func noPostAccess() error {
	return problem(403, "post_access_required", "Для обсуждения нужен доступ к публикации.")
}
func (s *Server) interactionTx(r *http.Request) (pgx.Tx, *store.Queries, store.User, store.LockInteractionPostRow, error) {
	u, err := s.requireUser(r)
	if err != nil {
		return nil, nil, u, store.LockInteractionPostRow{}, err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return nil, nil, u, store.LockInteractionPostRow{}, err
	}
	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		return nil, nil, u, store.LockInteractionPostRow{}, err
	}
	q := store.New(tx)
	if err := q.LockInteractionUsers(r.Context(), store.LockInteractionUsersParams{ActorID: u.ID, PostID: id}); err != nil {
		socialRollback(tx)
		return nil, nil, u, store.LockInteractionPostRow{}, err
	}
	u, err = q.LockUser(r.Context(), u.ID)
	if err == nil && (u.BlockedAt.Valid || !u.EmailVerified) {
		err = problem(401, "unauthorized", "Войдите в аккаунт.")
	}
	var p store.LockInteractionPostRow
	if err == nil {
		p, err = q.LockInteractionPost(r.Context(), store.LockInteractionPostParams{ID: id, ViewerID: u.ID})
		if errors.Is(err, pgx.ErrNoRows) {
			err = missing()
		} else if err == nil && !p.CanRead {
			err = noPostAccess()
		}
	}
	if err != nil {
		socialRollback(tx)
		return nil, nil, u, store.LockInteractionPostRow{}, err
	}
	return tx, q, u, p, nil
}
func (s *Server) discussion(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	var before int64
	if raw := r.URL.Query().Get("before"); raw != "" {
		before, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || before < 1 {
			return invalid()
		}
	}
	tx, err := s.pool.BeginTx(r.Context(), pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	p, err := q.PostAccess(r.Context(), store.PostAccessParams{ID: id, ViewerID: u.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	if err != nil {
		return err
	}
	if !p.PublishedAt.Valid {
		return missing()
	}
	if !p.CanRead {
		return noPostAccess()
	}
	summary, err := q.InteractionSummary(r.Context(), store.InteractionSummaryParams{PostID: id, ViewerID: u.ID})
	if err != nil {
		return err
	}
	rows, err := q.ListComments(r.Context(), store.ListCommentsParams{PostID: id, BeforeID: before})
	if err != nil {
		return err
	}
	comments := make([]Comment, 0, min(24, len(rows)))
	for _, c := range rows[:min(24, len(rows))] {
		comments = append(comments, Comment{ID: strconv.FormatInt(c.ID, 10), PostID: strconv.FormatInt(c.PostID, 10), Nickname: c.Nickname, Body: c.Body, CreatedAt: c.CreatedAt.Time.UTC(), Own: c.UserID == u.ID})
	}
	var next *string
	if len(rows) > 24 {
		next = new(strconv.FormatInt(rows[23].ID, 10))
	}
	if err = tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"summary": summaryDTO(summary), "comments": comments, "nextCursor": next})
}
func (s *Server) likePost(w http.ResponseWriter, r *http.Request) error {
	return s.changeLike(w, r, true)
}
func (s *Server) unlikePost(w http.ResponseWriter, r *http.Request) error {
	return s.changeLike(w, r, false)
}
func (s *Server) changeLike(w http.ResponseWriter, r *http.Request, like bool) error {
	tx, q, u, post, err := s.interactionTx(r)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	if like {
		var added int64
		added, err = q.LikePost(r.Context(), store.LikePostParams{PostID: post.ID, UserID: u.ID})
		if err == nil && added > 0 && u.ID != post.AuthorID {
			var first int64
			first, err = q.RecordFirstNotifiedLike(r.Context(), store.RecordFirstNotifiedLikeParams{PostID: post.ID, UserID: u.ID})
			if err == nil && first > 0 {
				s.notifyPostInteraction(r.Context(), tx, notifications.PostLikes, post, u.ID)
			}
		}
	} else {
		err = q.UnlikePost(r.Context(), store.UnlikePostParams{PostID: post.ID, UserID: u.ID})
	}
	if err != nil {
		return err
	}
	summary, err := q.InteractionSummary(r.Context(), store.InteractionSummaryParams{PostID: post.ID, ViewerID: u.ID})
	if err != nil {
		return err
	}
	if err = tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"summary": summaryDTO(summary)})
}
func (s *Server) createComment(w http.ResponseWriter, r *http.Request) error {
	in, err := decode[struct {
		Body string `json:"body"`
	}](r)
	if err != nil {
		return err
	}
	in.Body = strings.TrimSpace(in.Body)
	if n := utf8.RuneCountInString(in.Body); n < 1 || n > 2000 || strings.ContainsRune(in.Body, 0) {
		return invalid()
	}
	tx, q, u, post, err := s.interactionTx(r)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	if err = limit(r.Context(), q, "comment:"+strconv.FormatInt(u.ID, 10), 20); err != nil {
		return err
	}
	c, err := q.CreateComment(r.Context(), store.CreateCommentParams{PostID: post.ID, UserID: u.ID, Body: in.Body})
	if err != nil {
		return err
	}
	summary, err := q.InteractionSummary(r.Context(), store.InteractionSummaryParams{PostID: post.ID, ViewerID: u.ID})
	if err != nil {
		return err
	}
	s.notifyPostInteraction(r.Context(), tx, notifications.PostComments, post, u.ID)
	if err = tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 201, map[string]any{"comment": Comment{ID: strconv.FormatInt(c.ID, 10), PostID: strconv.FormatInt(post.ID, 10), Nickname: u.Nickname, Body: c.Body, CreatedAt: c.CreatedAt.Time.UTC(), Own: true}, "summary": summaryDTO(summary)})
}

func (s *Server) notifyPostInteraction(ctx context.Context, tx pgx.Tx, kind notifications.Type, post store.LockInteractionPostRow, actor int64) {
	_ = s.notices.Emit(ctx, tx, notifications.Event{
		Type: kind, RecipientID: post.AuthorID, InitiatorID: actor,
		Params: jsontext.Value(fmt.Sprintf(`{"postId":%d}`, post.ID)),
	})
}

// Users may remove their own text even after access expires or a post is unpublished.
// Deletion is owner-scoped and never discloses the post or comment content.
func (s *Server) deleteComment(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	comment, err := pathID(r, "commentID")
	if err != nil {
		return err
	}
	n, err := s.q.DeleteOwnComment(r.Context(), store.DeleteOwnCommentParams{ID: comment, PostID: id, UserID: u.ID})
	if err != nil {
		return err
	}
	if n == 0 {
		return missing()
	}
	return respond(w, 200, map[string]string{"message": "Комментарий удалён."})
}
