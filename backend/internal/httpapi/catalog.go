package httpapi

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

type catalogAuthor struct {
	Profile
	MinPriceKopecks      *int64     `json:"minPriceKopecks"`
	Subscribed           bool       `json:"subscribed"`
	LastPostAt           *time.Time `json:"lastPostAt"`
	PreviewThumbnailURLs []string   `json:"previewThumbnailUrls"`
}

func catalogFilters(r *http.Request) (store.ListCreatorsParams, error) {
	var filters store.ListCreatorsParams
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return filters, invalid()
	}
	for _, name := range []string{"q", "offset", "limit", "category", "maxPriceKopecks", "hasPublicPosts", "hideSubscribed", "sort"} {
		if len(query[name]) > 1 {
			return filters, invalid()
		}
	}
	filters.Search = strings.TrimSpace(query.Get("q"))
	filters.Offset, err = postOffset(r)
	if err != nil || utf8.RuneCountInString(filters.Search) > 100 || strings.ContainsRune(filters.Search, 0) {
		return filters, invalid()
	}
	filters.Limit = 24
	if query.Has("limit") {
		limit, err := strconv.ParseInt(query.Get("limit"), 10, 32)
		if err != nil || limit < 1 || limit > 24 {
			return filters, invalid()
		}
		filters.Limit = int32(limit)
	}
	filters.Category = query.Get("category")
	if query.Has("category") && !validAuthorCategory(filters.Category) {
		return filters, invalid()
	}
	filters.MaxPrice = -1
	if query.Has("maxPriceKopecks") {
		filters.MaxPrice, err = strconv.ParseInt(query.Get("maxPriceKopecks"), 10, 64)
		if err != nil || filters.MaxPrice < 0 || filters.MaxPrice > 100_000_000 {
			return filters, invalid()
		}
	}
	for _, name := range []string{"hasPublicPosts", "hideSubscribed"} {
		if query.Has(name) && query.Get(name) != "true" && query.Get(name) != "false" {
			return filters, invalid()
		}
	}
	filters.HasPublicPosts = query.Get("hasPublicPosts") == "true"
	filters.HideSubscribed = query.Get("hideSubscribed") == "true"
	filters.Sort = "recommended"
	if query.Has("sort") {
		filters.Sort = query.Get("sort")
		switch filters.Sort {
		case "recommended", "recent", "popular":
		default:
			return filters, invalid()
		}
	}
	return filters, nil
}

func (s *Server) catalog(w http.ResponseWriter, r *http.Request) error {
	filters, err := catalogFilters(r)
	if err != nil {
		return err
	}
	u, err := s.currentUser(r)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	filters.ViewerID = u.ID
	rows, err := s.q.ListCreators(r.Context(), filters)
	if err != nil {
		return err
	}
	authors := make([]catalogAuthor, 0, len(rows))
	var total int64
	for _, row := range rows {
		total = row.Total
		if row.UserID == 0 {
			continue // The count is still returned when the requested page is empty.
		}
		author := catalogAuthor{
			Profile: Profile{
				ID: strconv.FormatInt(row.UserID, 10), Nickname: row.Nickname,
				DisplayName: row.DisplayName, Description: row.Description, Category: row.Category,
			},
			Subscribed:           row.Subscribed,
			PreviewThumbnailURLs: make([]string, 0, len(row.PreviewMediaIds)),
		}
		if row.AvatarSha256 != "" {
			author.Avatar = publicImageMetadata(row.Nickname, "avatar", row.AvatarSha256, row.AvatarContentType, row.AvatarSizeBytes, row.AvatarWidth, row.AvatarHeight)
		}
		if row.CoverSha256 != "" {
			author.Cover = publicImageMetadata(row.Nickname, "cover", row.CoverSha256, row.CoverContentType, row.CoverSizeBytes, row.CoverWidth, row.CoverHeight)
		}
		if row.MinPriceKopecks >= 0 {
			author.MinPriceKopecks = new(row.MinPriceKopecks)
		}
		if row.LastPostAt.Valid {
			author.LastPostAt = new(row.LastPostAt.Time.UTC())
		}
		for _, id := range row.PreviewMediaIds {
			author.PreviewThumbnailURLs = append(author.PreviewThumbnailURLs, postThumbnailURL(strconv.FormatInt(id, 10)))
		}
		authors = append(authors, author)
	}
	return respond(w, 200, map[string]any{
		"authors": authors, "total": total, "hasMore": int64(filters.Offset)+int64(len(authors)) < total,
	})
}
