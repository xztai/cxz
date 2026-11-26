package httpapi

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yuin/goldmark"
)

type PostSummary struct {
	ID             string     `json:"id"`
	AuthorNickname string     `json:"authorNickname"`
	Title          string     `json:"title"`
	Teaser         string     `json:"teaser"`
	MinimumTierID  *string    `json:"minimumTierId"`
	PublishedAt    *time.Time `json:"publishedAt"`
}

type PostListItem struct {
	PostSummary
	MinimumTierName *string `json:"minimumTierName"`
}

type OwnPostSummary struct {
	PostListItem
	UpdatedAt  time.Time       `json:"updatedAt"`
	Moderation *PostModeration `json:"moderation,omitempty"`
}

type PostModeration struct {
	Hidden bool `json:"hidden"`
}

type Post struct {
	PostListItem
	Moderation   *PostModeration `json:"moderation,omitempty"`
	CanRead      bool            `json:"canRead"`
	BodyMarkdown *string         `json:"bodyMarkdown,omitempty"`
	BodyHTML     *string         `json:"bodyHtml,omitempty"`
	Media        []PostFile      `json:"media,omitempty"`
}

func postSummary(id int64, nickname, title, teaser string, tier pgtype.Int8, published pgtype.Timestamptz) PostSummary {
	p := PostSummary{ID: strconv.FormatInt(id, 10), AuthorNickname: nickname, Title: title, Teaser: teaser}
	if tier.Valid {
		p.MinimumTierID = new(strconv.FormatInt(tier.Int64, 10))
	}
	if published.Valid {
		p.PublishedAt = new(published.Time.UTC())
	}
	return p
}

func pathID(r *http.Request, name string) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || id < 1 {
		return 0, missing()
	}
	return id, nil
}

func postOffset(r *http.Request) (int32, error) {
	raw := r.URL.Query().Get("offset")
	if raw == "" {
		return 0, nil
	}
	n, err := strconv.ParseInt(raw, 10, 32)
	if err != nil || n < 0 || n > 100000 {
		return 0, invalid()
	}
	return int32(n), nil
}

type postInput struct {
	Title         string  `json:"title"`
	Teaser        string  `json:"teaser"`
	BodyMarkdown  string  `json:"bodyMarkdown"`
	MinimumTierID *string `json:"minimumTierId"`
}

func readPost(r *http.Request) (postInput, pgtype.Int8, error) {
	wire, err := decode[struct {
		Title         *string        `json:"title"`
		Teaser        *string        `json:"teaser"`
		BodyMarkdown  *string        `json:"bodyMarkdown"`
		MinimumTierID jsontext.Value `json:"minimumTierId"`
	}](r)
	var in postInput
	var tier pgtype.Int8
	if err != nil {
		return in, tier, err
	}
	if wire.Title == nil || wire.Teaser == nil || wire.BodyMarkdown == nil || len(wire.MinimumTierID) == 0 {
		return in, tier, invalid()
	}
	in.Title, in.Teaser, in.BodyMarkdown = *wire.Title, *wire.Teaser, *wire.BodyMarkdown
	if string(bytes.TrimSpace(wire.MinimumTierID)) != "null" {
		var id string
		if err := json.Unmarshal(wire.MinimumTierID, &id); err != nil {
			return in, tier, invalid()
		}
		in.MinimumTierID = new(id)
	}
	in.Title = strings.TrimSpace(in.Title)
	if utf8.RuneCountInString(in.Title) < 1 || utf8.RuneCountInString(in.Title) > 200 || utf8.RuneCountInString(in.Teaser) > 2000 || utf8.RuneCountInString(in.BodyMarkdown) > 100000 {
		return in, tier, invalid()
	}
	if strings.ContainsRune(in.Title, 0) || strings.ContainsRune(in.Teaser, 0) || strings.ContainsRune(in.BodyMarkdown, 0) {
		return in, tier, invalid()
	}
	if in.MinimumTierID != nil {
		id, err := strconv.ParseInt(*in.MinimumTierID, 10, 64)
		if err != nil || id < 1 {
			return in, tier, invalid()
		}
		tier = pgtype.Int8{Int64: id, Valid: true}
	}
	return in, tier, nil
}

func validatePostTier(ctx context.Context, q *store.Queries, author int64, tier, previous pgtype.Int8) error {
	if !tier.Valid {
		return nil
	}
	tiers, err := q.ListTiers(ctx, author)
	if err != nil {
		return err
	}
	for _, row := range tiers {
		if row.ID == tier.Int64 && (!row.ArchivedAt.Valid || previous == tier) {
			return nil
		}
	}
	return problem(422, "invalid_tier", "Выберите активный уровень этого автора.")
}

func (s *Server) createPost(w http.ResponseWriter, r *http.Request) error {
	in, tier, err := readPost(r)
	if err != nil {
		return err
	}
	tx, q, author, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	if err := validatePostTier(r.Context(), q, author, tier, pgtype.Int8{}); err != nil {
		return err
	}
	p, err := q.CreatePost(r.Context(), store.CreatePostParams{AuthorID: author, Title: in.Title, Teaser: in.Teaser, BodyMarkdown: in.BodyMarkdown, MinimumTierID: tier})
	if err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	result, err := s.postFor(r, p.ID, author, true)
	if err != nil {
		return err
	}
	return respond(w, 201, map[string]any{"post": result})
}

func (s *Server) updatePost(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	in, tier, err := readPost(r)
	if err != nil {
		return err
	}
	tx, q, author, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	old, err := q.OwnPost(r.Context(), store.OwnPostParams{ID: id, AuthorID: author})
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	if err != nil {
		return err
	}
	if err := validatePostTier(r.Context(), q, author, tier, old.MinimumTierID); err != nil {
		return err
	}
	if _, err := q.UpdatePost(r.Context(), store.UpdatePostParams{ID: id, AuthorID: author, Title: in.Title, Teaser: in.Teaser, BodyMarkdown: in.BodyMarkdown, MinimumTierID: tier}); err != nil {
		return err
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return s.writePost(w, r, id, author, true)
}

func (s *Server) publishPost(w http.ResponseWriter, r *http.Request) error {
	return s.changePublication(w, r, true)
}
func (s *Server) unpublishPost(w http.ResponseWriter, r *http.Request) error {
	return s.changePublication(w, r, false)
}
func (s *Server) changePublication(w http.ResponseWriter, r *http.Request, publish bool) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	tx, q, author, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	n, err := q.PublishPost(r.Context(), store.PublishPostParams{ID: id, AuthorID: author, Publish: publish})
	if err != nil {
		return err
	}
	if n == 0 {
		return missing()
	}
	if publish {
		if err := q.EnqueuePublicationNotification(r.Context(), id); err != nil {
			return err
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return s.writePost(w, r, id, author, true)
}

// Authors may delete explicitly hidden posts. Report evidence and audit history live independently.
func (s *Server) deletePost(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	tx, q, author, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	n, err := q.DeletePost(r.Context(), store.DeletePostParams{ID: id, AuthorID: author})
	if err != nil {
		return err
	}
	if n == 0 {
		return missing()
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Публикация удалена."})
}

// goldmark's default renderer omits raw HTML and rejects dangerous link schemes.
var markdown = goldmark.New()

func readSnapshot(ctx context.Context, pool *pgxpool.Pool) (pgx.Tx, error) {
	return pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
}

func postModeration(hidden pgtype.Timestamptz) *PostModeration {
	if hidden.Valid {
		// The studio exposes the fact of moderation without the internal reason.
		return &PostModeration{Hidden: true}
	}
	return nil
}

func (s *Server) postFor(r *http.Request, id, viewer int64, own bool) (Post, error) {
	ctx := r.Context()
	tx, err := readSnapshot(ctx, s.pool)
	if err != nil {
		return Post{}, err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	var p store.PostAccessRow
	if own {
		row, queryErr := q.OwnPostDetail(ctx, store.OwnPostDetailParams{ID: id, AuthorID: viewer})
		err = queryErr
		p = store.PostAccessRow{
			ID: row.ID, Nickname: row.Nickname, Title: row.Title, Teaser: row.Teaser,
			MinimumTierID: row.MinimumTierID, MinimumTierName: row.MinimumTierName,
			PublishedAt: row.PublishedAt, HiddenAt: row.HiddenAt, BodyMarkdown: row.BodyMarkdown,
			CanRead: true,
		}
	} else {
		p, err = q.PostAccess(ctx, store.PostAccessParams{ID: id, ViewerID: viewer})
	}
	if err != nil {
		return Post{}, moderationNotFound(err)
	}
	return postDTO(ctx, q, p)
}

func postDTO(ctx context.Context, q *store.Queries, p store.PostAccessRow) (Post, error) {
	result := Post{
		PostSummary: postSummary(p.ID, p.Nickname, p.Title, p.Teaser, p.MinimumTierID, p.PublishedAt),
		CanRead:     p.CanRead,
		Moderation:  postModeration(p.HiddenAt),
	}
	if p.MinimumTierName.Valid {
		result.MinimumTierName = new(p.MinimumTierName.String)
	}
	if !p.CanRead {
		return result, nil
	}
	var html bytes.Buffer
	if err := markdown.Convert([]byte(p.BodyMarkdown), &html); err != nil {
		return Post{}, err
	}
	result.BodyMarkdown = new(p.BodyMarkdown)
	result.BodyHTML = new(html.String())
	files, err := postFiles(ctx, q, p.ID)
	result.Media = files
	return result, err
}

func postFiles(ctx context.Context, q *store.Queries, id int64) ([]PostFile, error) {
	rows, err := q.ListPostMedia(ctx, pgtype.Int8{Int64: id, Valid: true})
	if err != nil {
		return nil, err
	}
	files := make([]PostFile, 0, len(rows))
	for _, m := range rows {
		files = append(files, fileDTO(m))
	}
	return files, nil
}

func (s *Server) writePost(w http.ResponseWriter, r *http.Request, id, viewer int64, own bool) error {
	p, err := s.postFor(r, id, viewer, own)
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"post": p})
}

func (s *Server) getPost(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	u, err := s.currentUser(r)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	return s.writePost(w, r, id, u.ID, false)
}

func (s *Server) ownPost(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	return s.writePost(w, r, id, u.ID, true)
}

func (s *Server) ownPosts(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	status := ""
	if values, ok := r.URL.Query()["status"]; ok {
		if len(values) != 1 || (values[0] != "draft" && values[0] != "published") {
			return invalid()
		}
		status = values[0]
	}
	ctx := r.Context()
	tx, err := readSnapshot(ctx, s.pool)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	rows, err := q.ListOwnPosts(ctx, store.ListOwnPostsParams{AuthorID: u.ID, Status: status, Offset: offset})
	if err != nil {
		return err
	}
	hasPublishedPost, err := q.HasPublishedPost(ctx, u.ID)
	if err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	posts := make([]OwnPostSummary, 0, min(len(rows), 24))
	for _, p := range rows[:min(len(rows), 24)] {
		post := OwnPostSummary{
			PostSummary: postSummary(p.ID, u.Nickname, p.Title, p.Teaser, p.MinimumTierID, p.PublishedAt),
			UpdatedAt:   p.UpdatedAt.Time.UTC(),
			Moderation:  postModeration(p.HiddenAt),
		}
		if p.MinimumTierName.Valid {
			post.MinimumTierName = new(p.MinimumTierName.String)
		}
		posts = append(posts, post)
	}
	return respond(w, 200, map[string]any{
		"posts": posts, "hasMore": len(rows) > 24, "hasPublishedPost": hasPublishedPost,
	})
}

func (s *Server) authorPosts(w http.ResponseWriter, r *http.Request) error {
	nickname, ok := auth.NormalizeNickname(r.PathValue("nickname"))
	if !ok {
		return missing()
	}
	ctx := r.Context()
	tx, err := readSnapshot(ctx, s.pool)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	p, err := q.PublicCreator(ctx, nickname)
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	if err != nil {
		return err
	}
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	rows, err := q.ListPublishedPosts(ctx, store.ListPublishedPostsParams{AuthorID: p.UserID, Offset: offset})
	if err != nil {
		return err
	}
	posts := make([]PostListItem, 0, min(len(rows), 24))
	for _, row := range rows[:min(len(rows), 24)] {
		post := PostListItem{
			PostSummary: postSummary(row.ID, p.Nickname, row.Title, row.Teaser, row.MinimumTierID, row.PublishedAt),
		}
		if row.MinimumTierName.Valid {
			post.MinimumTierName = new(row.MinimumTierName.String)
		}
		posts = append(posts, post)
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"posts": posts, "hasMore": len(rows) > 24})
}
