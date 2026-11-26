package accounts

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/billing"
	"etheyl.local/backend/internal/mailqueue"
	"etheyl.local/backend/internal/media"
	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	emailChangePurpose  = "email_change"
	emailChangeSubject  = "Подтвердите смену email — etheyl"
	emailChangeLifetime = 24 * time.Hour
)

type CurrentPasswordLimit struct{ RetryAfter int32 }

func (e *CurrentPasswordLimit) Error() string { return "rate_limit" }

func unauthorized() error {
	return problem("unauthorized", "Войдите в аккаунт.")
}

func sessionUserAgent(value string) string {
	value = strings.ToValidUTF8(value, "")
	var result strings.Builder
	for i, r := range value {
		if i+utf8.RuneLen(r) > 512 {
			break
		}
		if !unicode.IsControl(r) {
			result.WriteRune(r)
		}
	}
	return result.String()
}

// lockSession rechecks the session after waiting for a concurrent account mutation.
func (s *Service) lockSession(ctx context.Context, tx pgx.Tx, userID int64, sessionHash string) (store.User, error) {
	q := store.New(tx)
	u, err := q.LockUser(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return store.User{}, unauthorized()
	}
	if err != nil {
		return store.User{}, err
	}
	if u.DeletedAt.Valid || u.BlockedAt.Valid || !u.EmailVerified {
		return store.User{}, unauthorized()
	}
	active, err := q.ActiveAccountSession(ctx, store.ActiveAccountSessionParams{UserID: userID, TokenHash: sessionHash})
	if err != nil {
		return store.User{}, err
	}
	if !active {
		return store.User{}, unauthorized()
	}
	return u, nil
}

func (s *Service) verifyCurrentPassword(ctx context.Context, tx pgx.Tx, u store.User, password string) error {
	q := store.New(tx)
	quota, err := q.CurrentPasswordFailures(ctx, u.ID)
	if err != nil {
		return err
	}
	if quota.Failures >= 5 {
		return &CurrentPasswordLimit{RetryAfter: quota.RetryAfter}
	}
	matches, err := s.checkPassword(ctx, u.PasswordHash, password)
	if err != nil || matches {
		return err
	}
	if err := q.RecordCurrentPasswordFailure(ctx, u.ID); err != nil {
		return err
	}
	// No account writes precede this check. Commit only the failed attempt.
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return problem("current_password_invalid", "Текущий пароль неверен.")
}

func validCurrentPassword(password string) bool {
	return password != "" && utf8.ValidString(password) && len(password) <= 256
}

func (s *Service) ChangePassword(ctx context.Context, userID int64, currentHash, current, next string) error {
	if !validCurrentPassword(current) || !auth.ValidPassword(next) {
		return invalid()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := store.New(tx)
	u, err := s.lockSession(ctx, tx, userID, currentHash)
	if err != nil {
		return err
	}
	if err := s.verifyCurrentPassword(ctx, tx, u, current); err != nil {
		return err
	}
	if subtle.ConstantTimeCompare([]byte(auth.Digest(current)), []byte(auth.Digest(next))) == 1 {
		return problem("password_unchanged", "Новый пароль должен отличаться от текущего.")
	}
	hash, err := s.hashPassword(ctx, next)
	if err != nil {
		return err
	}
	if err := q.UpdatePassword(ctx, store.UpdatePasswordParams{ID: u.ID, PasswordHash: hash}); err != nil {
		return err
	}
	if err := q.RevokeAllOtherSessions(ctx, store.RevokeAllOtherSessionsParams{UserID: u.ID, CurrentHash: currentHash}); err != nil {
		return err
	}
	if err := q.RevokeActionTokens(ctx, u.ID); err != nil {
		return err
	}
	if err := s.securityNotice(ctx, q, u.Email, "Пароль изменён"); err != nil {
		return err
	}
	if err := clearEmailChangeNotice(ctx, q, u.ID); err != nil {
		return err
	}
	s.notifySecurity(ctx, tx, u.ID, notifications.PasswordChanged)
	return tx.Commit(ctx)
}

func (s *Service) RevokeSession(ctx context.Context, userID int64, currentHash, publicID string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer rollback(tx)
	if _, err := s.lockSession(ctx, tx, userID, currentHash); err != nil {
		return false, err
	}
	current, err := store.New(tx).RevokePublicSession(ctx, store.RevokePublicSessionParams{UserID: userID, CurrentHash: currentHash, PublicID: publicID})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, problem("not_found", "Сессия не найдена.")
	}
	if err != nil {
		return false, err
	}
	return current, tx.Commit(ctx)
}

func (s *Service) RevokeOtherSessions(ctx context.Context, userID int64, currentHash string) (int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer rollback(tx)
	if _, err := s.lockSession(ctx, tx, userID, currentHash); err != nil {
		return 0, err
	}
	count, err := store.New(tx).RevokeOtherSessions(ctx, store.RevokeOtherSessionsParams{UserID: userID, CurrentHash: currentHash})
	if err != nil {
		return 0, err
	}
	return count, tx.Commit(ctx)
}

func (s *Service) RequestEmailChange(ctx context.Context, userID int64, currentHash, emailInput, password, ip string) error {
	email, ok := auth.NormalizeEmail(emailInput)
	if !ok || !validCurrentPassword(password) {
		return invalid()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := store.New(tx)
	u, err := s.lockSession(ctx, tx, userID, currentHash)
	if err != nil {
		return err
	}
	if err := s.verifyCurrentPassword(ctx, tx, u, password); err != nil {
		return err
	}
	if u.Email == email {
		return problem("email_unchanged", "Укажите новый email.")
	}
	hits, err := q.RateLimit(ctx, auth.Digest("mail-ip:"+emailChangePurpose+":"+ip+":"+email))
	if err != nil {
		return err
	}
	if hits > 3 {
		return problem("rate_limit", "Слишком много попыток. Попробуйте через 15 минут.")
	}
	token, err := auth.Token()
	if err != nil {
		return err
	}
	hash := auth.Digest(token)
	expires := timestamp(time.Now().Add(emailChangeLifetime))
	if err := q.DeleteEmailChangeToken(ctx, u.ID); err != nil {
		return err
	}
	if err := q.PutActionToken(ctx, store.PutActionTokenParams{TokenHash: hash, UserID: u.ID, Purpose: emailChangePurpose, ExpiresAt: expires}); err != nil {
		return err
	}
	if err := q.PutPendingEmailChange(ctx, store.PutPendingEmailChangeParams{UserID: u.ID, TokenHash: hash, NewEmail: email}); err != nil {
		return err
	}
	hits, err = q.RateLimit(ctx, auth.Digest("mail:"+emailChangePurpose+":"+email))
	if err != nil {
		return err
	}
	if hits <= 3 {
		body := s.actionMailBody(emailChangeSubject, "/auth/confirm-email-change", token, emailChangeLifetime)
		if err := q.QueueEmailChangeConfirmation(ctx, store.QueueEmailChangeConfirmationParams{
			Recipient: email, Subject: emailChangeSubject, Body: s.box.Seal(body, mailqueue.Metadata(email, emailChangeSubject, hash)),
			TokenHash: hash, ExpiresAt: expires,
		}); err != nil {
			return err
		}
	}
	hits, err = q.RateLimit(ctx, auth.Digest("mail:email_change_notice:"+u.Email))
	if err != nil {
		return err
	}
	if hits <= 3 {
		if err := s.securityNotice(ctx, q, u.Email, "Запрошена смена email"); err != nil {
			return err
		}
	}
	if err := clearEmailChangeNotice(ctx, q, u.ID); err != nil {
		return err
	}
	s.notifySecurity(ctx, tx, u.ID, notifications.EmailChangeRequested)
	return tx.Commit(ctx)
}

func (s *Service) ConfirmEmailChange(ctx context.Context, token string) error {
	if !auth.ValidToken(token) {
		return invalidToken()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := store.New(tx)
	hash := auth.Digest(token)
	params := store.FindActionTokenParams{TokenHash: hash, Purpose: emailChangePurpose}
	action, err := q.FindActionToken(ctx, params)
	if err != nil {
		return emailChangeTokenError(err)
	}
	if subtle.ConstantTimeCompare([]byte(hash), []byte(action.TokenHash)) != 1 {
		return invalidToken()
	}
	u, err := q.LockUser(ctx, action.UserID)
	if err != nil {
		return emailChangeTokenError(err)
	}
	if u.DeletedAt.Valid || u.BlockedAt.Valid || !u.EmailVerified {
		return invalidToken()
	}
	email, err := q.PendingEmail(ctx, u.ID)
	if err != nil {
		return emailChangeTokenError(err)
	}
	if err := q.DeleteAccountAuthMail(ctx, store.DeleteAccountAuthMailParams{UserID: u.ID, Email: u.Email}); err != nil {
		return err
	}
	// Recheck the specific token under the user lock. Consuming it also removes the pending row.
	if _, err := q.ConsumeActionToken(ctx, store.ConsumeActionTokenParams(params)); err != nil {
		return emailChangeTokenError(err)
	}
	if err := q.ConfirmNewEmail(ctx, store.ConfirmNewEmailParams{ID: u.ID, Email: email}); err != nil {
		if e, ok := errors.AsType[*pgconn.PgError](err); ok && e.Code == "23505" && e.ConstraintName == "users_email_key" {
			return problem("email_taken", "Этот email больше недоступен.")
		}
		return err
	}
	if err := q.RevokeSessions(ctx, u.ID); err != nil {
		return err
	}
	if err := q.RevokeActionTokens(ctx, u.ID); err != nil {
		return err
	}
	if err := s.securityNotice(ctx, q, u.Email, "Email изменён"); err != nil {
		return err
	}
	if err := clearEmailChangeNotice(ctx, q, u.ID); err != nil {
		return err
	}
	s.notifySecurity(ctx, tx, u.ID, notifications.EmailChanged)
	return tx.Commit(ctx)
}

func emailChangeTokenError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return invalidToken()
	}
	return err
}

func (s *Service) CancelEmailChange(ctx context.Context, userID int64, currentHash string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err := s.lockSession(ctx, tx, userID, currentHash); err != nil {
		return err
	}
	count, err := store.New(tx).CancelPendingEmailChange(ctx, userID)
	if err != nil {
		return err
	}
	if count == 0 {
		return problem("email_change_not_pending", "Нет ожидающей смены email.")
	}
	if err := clearEmailChangeNotice(ctx, store.New(tx), userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DeleteAccount(ctx context.Context, userID int64, currentHash, password, nickname string) error {
	if !validCurrentPassword(password) {
		return invalid()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := store.New(tx)
	u, err := s.lockSession(ctx, tx, userID, currentHash)
	if err != nil {
		return err
	}
	if err := s.verifyCurrentPassword(ctx, tx, u, password); err != nil {
		return err
	}
	if normalized, ok := auth.NormalizeNickname(nickname); !ok || normalized != u.Nickname {
		return problem("confirmation_mismatch", "Никнейм не совпадает с никнеймом аккаунта.")
	}
	if u.IsAdmin {
		return problem("admin_cannot_delete", "Администратор не может удалить свой аккаунт.")
	}
	if err := billing.StopForAccountDeletion(ctx, tx, s.notices, u.ID); err != nil {
		return err
	}
	if err := q.DeleteAccountAuthMail(ctx, store.DeleteAccountAuthMailParams{UserID: u.ID, Email: u.Email}); err != nil {
		return err
	}
	if err := q.QueueAccountMediaDeletions(ctx, store.QueueAccountMediaDeletionsParams{
		UserID: u.ID, UploadSeconds: int32(media.TransferTimeout.Seconds()),
	}); err != nil {
		return err
	}
	for _, step := range []func(context.Context, int64) error{
		q.RevokeSessions, q.RevokeActionTokens, q.ClearCurrentPasswordFailures, q.DeleteAccountNotifications,
		q.DeleteAccountPostMedia, q.DeleteAccountProfileImages,
		q.DeleteAccountComments, q.DeleteAccountLikes, q.DeleteAccountNotifiedLikes, q.DeleteAccountPosts,
		q.DeleteAccountUnusedTiers, q.AnonymizeAccountTiers,
		q.DeleteEmptyAccountProfile, q.AnonymizeAccountProfile, q.MarkAccountDeleted,
	} {
		if err := step(ctx, u.ID); err != nil {
			return err
		}
	}
	if err := s.securityNotice(ctx, q, u.Email, "Аккаунт удалён"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func clearEmailChangeNotice(ctx context.Context, q *store.Queries, userID int64) error {
	return notifications.DeleteByPrefix(ctx, q, userID, notifications.EmailChangeRequested, "email_change_requested:", false)
}

func (s *Service) notifySecurity(ctx context.Context, tx pgx.Tx, userID int64, kind notifications.Type) {
	// The random event identifier is independent of credentials and action tokens.
	_ = s.notices.Emit(ctx, tx, notifications.Event{
		Type: kind, RecipientID: userID, DedupeKey: string(kind) + ":" + rand.Text(),
	})
}

func (s *Service) securityNotice(ctx context.Context, q *store.Queries, email, event string) error {
	subject := event + " — etheyl"
	body := event + ".\n\nЕсли это не вы, сбросьте пароль: " + s.cfg.Origin + "/forgot-password\n\netheyl"
	return q.QueueSecurityMail(ctx, store.QueueSecurityMailParams{
		Recipient: email, Subject: subject, Body: s.box.Seal(body, mailqueue.Metadata(email, subject, "")),
	})
}

func (s *Service) actionMailBody(subject, path, token string, lifetime time.Duration) string {
	return subject + "\n\n" + s.cfg.Origin + path + "#token=" + token +
		"\n\nСсылка действует " + strconv.Itoa(int(lifetime.Hours())) + " ч. и может быть использована один раз.\nЕсли вы не запрашивали это письмо, просто проигнорируйте его.\n\netheyl"
}
