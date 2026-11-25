package httpapi

import (
	"net/http"
	"strings"
	"time"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/store"
)

type Session struct {
	ID         string    `json:"id"`
	CreatedAt  time.Time `json:"createdAt"`
	LastUsedAt time.Time `json:"lastUsedAt"`
	Device     string    `json:"device,omitempty"`
	Current    bool      `json:"current"`
}

func (s *Server) accountRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/me/password", s.endpoint(s.changePassword))
	mux.HandleFunc("GET /api/v1/me/sessions", s.endpoint(s.listSessions))
	mux.HandleFunc("DELETE /api/v1/me/sessions/{id}", s.endpoint(s.revokeSession))
	mux.HandleFunc("POST /api/v1/me/sessions/revoke-others", s.endpoint(s.revokeOtherSessions))
	mux.HandleFunc("POST /api/v1/me/email", s.endpoint(s.requestEmailChange))
	mux.HandleFunc("POST /api/v1/auth/confirm-email-change", s.endpoint(s.confirmEmailChange))
	mux.HandleFunc("DELETE /api/v1/me/email-change", s.endpoint(s.cancelEmailChange))
	mux.HandleFunc("DELETE /api/v1/me", s.endpoint(s.deleteAccount))
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	in, err := decode[struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}](r)
	if err != nil {
		return err
	}
	if err := s.accounts.ChangePassword(r.Context(), u.ID, auth.Digest(s.oldSession(r)), in.CurrentPassword, in.NewPassword); err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Пароль изменён."})
}

func (s *Server) listSessions(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	rows, err := s.q.ListActiveSessions(r.Context(), store.ListActiveSessionsParams{UserID: u.ID, CurrentHash: auth.Digest(s.oldSession(r))})
	if err != nil {
		return err
	}
	sessions := make([]Session, 0, len(rows))
	for _, row := range rows {
		sessions = append(sessions, Session{
			ID: row.PublicID, CreatedAt: row.CreatedAt.Time.UTC(), LastUsedAt: row.LastUsedAt.Time.UTC(),
			Device: sessionDevice(row.UserAgent), Current: row.CurrentSession,
		})
	}
	return respond(w, 200, map[string]any{"sessions": sessions})
}

func sessionDevice(agent string) string {
	var browser, platform string
	switch {
	case strings.Contains(agent, "Edg/"), strings.Contains(agent, "EdgA/"), strings.Contains(agent, "EdgiOS/"):
		browser = "Edge"
	case strings.Contains(agent, "OPR/"), strings.Contains(agent, "OPT/"):
		browser = "Opera"
	case strings.Contains(agent, "Firefox/"), strings.Contains(agent, "FxiOS/"):
		browser = "Firefox"
	case strings.Contains(agent, "Chrome/"), strings.Contains(agent, "CriOS/"):
		browser = "Chrome"
	case strings.Contains(agent, "Version/") && strings.Contains(agent, "Safari/"):
		browser = "Safari"
	}
	switch {
	case strings.Contains(agent, "Android"):
		platform = "Android"
	case strings.Contains(agent, "iPhone"), strings.Contains(agent, "iPad"), strings.Contains(agent, "iPod"):
		platform = "iOS"
	case strings.Contains(agent, "Windows"):
		platform = "Windows"
	case strings.Contains(agent, "Macintosh"):
		platform = "macOS"
	case strings.Contains(agent, "CrOS"):
		platform = "ChromeOS"
	case strings.Contains(agent, "Linux"):
		platform = "Linux"
	}
	if browser != "" && platform != "" {
		return browser + " · " + platform
	}
	return browser + platform
}

func (s *Server) revokeSession(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id := r.PathValue("id")
	if len(id) != 36 || strings.ContainsRune(id, 0) {
		return missing()
	}
	current, err := s.accounts.RevokeSession(r.Context(), u.ID, auth.Digest(s.oldSession(r)), id)
	if err != nil {
		return err
	}
	if current {
		return s.signedOut(w)
	}
	return respond(w, 200, map[string]string{"message": "Сессия завершена."})
}

func (s *Server) revokeOtherSessions(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	count, err := s.accounts.RevokeOtherSessions(r.Context(), u.ID, auth.Digest(s.oldSession(r)))
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]int64{"revokedCount": count})
}

func (s *Server) requestEmailChange(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	in, err := decode[struct {
		NewEmail        string `json:"newEmail"`
		CurrentPassword string `json:"currentPassword"`
	}](r)
	if err != nil {
		return err
	}
	if err := s.accounts.RequestEmailChange(r.Context(), u.ID, auth.Digest(s.oldSession(r)), in.NewEmail, in.CurrentPassword, s.clientIP(r)); err != nil {
		return err
	}
	return accepted(w)
}

func (s *Server) confirmEmailChange(w http.ResponseWriter, r *http.Request) error {
	in, err := decode[tokenRequest](r)
	if err != nil {
		return err
	}
	if err := s.accounts.ConfirmEmailChange(r.Context(), in.Token); err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Email изменён. Войдите с новым адресом."})
}

func (s *Server) cancelEmailChange(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	if err := s.accounts.CancelEmailChange(r.Context(), u.ID, auth.Digest(s.oldSession(r))); err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Смена email отменена."})
}

func (s *Server) deleteAccount(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	in, err := decode[struct {
		Password string `json:"password"`
		Nickname string `json:"nickname"`
	}](r)
	if err != nil {
		return err
	}
	if err := s.accounts.DeleteAccount(r.Context(), u.ID, auth.Digest(s.oldSession(r)), in.Password, in.Nickname); err != nil {
		return err
	}
	s.cookie(w, s.sessionCookieName(), "", -1)
	return respond(w, 200, map[string]string{"message": "Аккаунт удалён."})
}
