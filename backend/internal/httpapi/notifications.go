package httpapi

import (
	"encoding/base64"
	"encoding/json/v2"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Server) notificationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/me/notifications", s.endpoint(s.listNotifications))
	mux.HandleFunc("GET /api/v1/me/notifications/summary", s.endpoint(s.notificationSummary))
	mux.HandleFunc("POST /api/v1/me/notifications/{id}/read", s.endpoint(s.readNotification))
	mux.HandleFunc("POST /api/v1/me/notifications/read-all", s.endpoint(s.readAllNotifications))
	mux.HandleFunc("DELETE /api/v1/me/notifications/{id}", s.endpoint(s.deleteNotification))
	mux.HandleFunc("GET /api/v1/me/notification-preferences", s.endpoint(s.notificationPreferences))
	mux.HandleFunc("PUT /api/v1/me/notification-preferences", s.endpoint(s.updateNotificationPreferences))
}

type notificationCursor struct {
	Time time.Time `json:"time"`
	ID   int64     `json:"id"`
}

func readNotificationCursor(raw string) (notificationCursor, error) {
	var c notificationCursor
	if raw == "" {
		return c, nil
	}
	bad := problem(422, "invalid_cursor", "Недействительный курсор уведомлений.")
	if len(raw) > 256 {
		return c, bad
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil || base64.RawURLEncoding.EncodeToString(b) != raw ||
		json.Unmarshal(b, &c, json.RejectUnknownMembers(true)) != nil || c.ID < 1 || c.Time.IsZero() ||
		c.Time.UTC().Year() < 1 || c.Time.UTC().Year() > 9999 {
		return c, bad
	}
	return c, nil
}

type notificationPage struct {
	Notifications []notifications.Notification `json:"notifications"`
	NextCursor    *string                      `json:"nextCursor"`
}

func notificationFilters(r *http.Request) (store.ListNotificationsParams, error) {
	filters := store.ListNotificationsParams{PageSize: 21}
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return filters, invalid()
	}
	for _, name := range []string{"limit", "cursor", "category", "unread"} {
		if len(query[name]) > 1 {
			return filters, invalid()
		}
	}
	if query.Has("limit") {
		n, err := strconv.ParseInt(query.Get("limit"), 10, 32)
		if err != nil || n < 1 || n > 50 {
			return filters, invalid()
		}
		filters.PageSize = int32(n) + 1
	}
	if query.Has("category") {
		filters.Category = query.Get("category")
		if !notifications.Category(filters.Category).Valid() {
			return filters, invalid()
		}
	}
	if query.Has("unread") {
		switch query.Get("unread") {
		case "true":
			filters.Unread = true
		case "false":
		default:
			return filters, invalid()
		}
	}
	cursor, err := readNotificationCursor(query.Get("cursor"))
	filters.BeforeID = cursor.ID
	filters.BeforeTime = pgtype.Timestamptz{Time: cursor.Time, Valid: cursor.ID != 0}
	return filters, err
}

func (s *Server) listNotifications(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	filters, err := notificationFilters(r)
	if err != nil {
		return err
	}
	filters.UserID = u.ID
	ctx := r.Context()
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	rows, err := q.ListNotifications(ctx, filters)
	if err != nil {
		return err
	}
	var page notificationPage
	if len(rows) == int(filters.PageSize) {
		rows = rows[:len(rows)-1]
		last := rows[len(rows)-1]
		raw, err := json.Marshal(notificationCursor{Time: last.UpdatedAt.Time.UTC(), ID: last.ID})
		if err != nil {
			return err
		}
		page.NextCursor = new(base64.RawURLEncoding.EncodeToString(raw))
	}
	page.Notifications, err = notifications.Resolve(ctx, q, u.ID, rows)
	if err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return respond(w, 200, page)
}

type notificationSummary struct {
	UnreadCount int32 `json:"unreadCount"`
}

func (s *Server) notificationSummary(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	count, err := s.q.NotificationUnreadCount(r.Context(), u.ID)
	if err != nil {
		return err
	}
	return respond(w, 200, notificationSummary{count})
}

func (s *Server) readNotification(w http.ResponseWriter, r *http.Request) error {
	return s.changeNotification(w, r, false)
}

func (s *Server) deleteNotification(w http.ResponseWriter, r *http.Request) error {
	return s.changeNotification(w, r, true)
}

func (s *Server) changeNotification(w http.ResponseWriter, r *http.Request, remove bool) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	if strconv.FormatInt(id, 10) != r.PathValue("id") {
		return missing()
	}
	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	var affected int64
	if remove {
		affected, err = q.DeleteNotification(ctx, store.DeleteNotificationParams{ID: id, UserID: u.ID})
	} else {
		affected, err = q.ReadNotification(ctx, store.ReadNotificationParams{ID: id, UserID: u.ID})
	}
	if err != nil {
		return err
	}
	if affected == 0 {
		return missing()
	}
	count, err := q.NotificationUnreadCount(ctx, u.ID)
	if err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return respond(w, 200, notificationSummary{count})
}

func (s *Server) readAllNotifications(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	input, err := decode[struct {
		Until    *time.Time              `json:"until"`
		Category *notifications.Category `json:"category"`
	}](r)
	if err != nil {
		return err
	}
	params := store.ReadAllNotificationsParams{UserID: u.ID}
	if input.Category != nil {
		if !input.Category.Valid() {
			return invalid()
		}
		params.Category = string(*input.Category)
	}
	if input.Until != nil {
		if input.Until.IsZero() || input.Until.UTC().Year() < 1 || input.Until.UTC().Year() > 9999 {
			return invalid()
		}
		params.Until = pgtype.Timestamptz{Time: *input.Until, Valid: true}
	}
	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	q := store.New(tx)
	marked, err := q.ReadAllNotifications(ctx, params)
	if err != nil {
		return err
	}
	count, err := q.NotificationUnreadCount(ctx, u.ID)
	if err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return respond(w, 200, struct {
		Marked int64 `json:"marked"`
		notificationSummary
	}{marked, notificationSummary{count}})
}

func (s *Server) notificationPreferences(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	prefs, err := notifications.GetPreferences(r.Context(), s.q, u.ID)
	if err != nil {
		return err
	}
	return respond(w, 200, prefs)
}

func (s *Server) updateNotificationPreferences(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	input, err := decode[struct {
		Categories []notifications.PreferenceChange `json:"categories"`
	}](r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer socialRollback(tx)
	prefs, err := notifications.UpdatePreferences(ctx, store.New(tx), u.ID, input.Categories)
	switch {
	case errors.Is(err, notifications.ErrInvalidPreference):
		return invalid()
	case errors.Is(err, notifications.ErrCategoryLocked):
		return problem(422, "category_locked", "Эту категорию уведомлений нельзя отключить.")
	case errors.Is(err, pgx.ErrNoRows):
		return problem(401, "unauthorized", "Войдите в аккаунт.")
	case err != nil:
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return respond(w, 200, prefs)
}
