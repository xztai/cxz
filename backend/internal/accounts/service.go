package accounts

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"strings"
	"time"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/config"
	"etheyl.local/backend/internal/mailqueue"
	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const SessionLifetime = 30 * 24 * time.Hour

type Service struct {
	pool          *pgxpool.Pool
	q             *store.Queries
	cfg           config.Config
	box           *mailqueue.Cipher
	notices       *notifications.Service
	dummyPassword string
	passwordSlots chan struct{}
}
type Session struct {
	User  store.User
	Token string
}
type Error struct{ Code, Message string }

func (e *Error) Error() string           { return e.Code }
func problem(code, message string) error { return &Error{code, message} }
func invalid() error {
	return problem("validation", "Проверьте заполненные поля.")
}
func blockedAccount() error {
	return problem("account_blocked", "Аккаунт заблокирован.")
}
func invalidToken() error {
	return problem("invalid_token", "Ссылка недействительна или срок её действия истёк. Запросите новое письмо.")
}
func timestamp(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }
func New(pool *pgxpool.Pool, cfg config.Config) (*Service, error) {
	box, err := mailqueue.NewCipher(cfg.OutboxKeys)
	if err != nil {
		return nil, err
	}
	dummy, err := auth.HashPassword("dummy-password-never-used-for-login")
	if err != nil {
		return nil, err
	}
	return &Service{pool: pool, q: store.New(pool), cfg: cfg, box: box, notices: notifications.New(slog.Default()), dummyPassword: dummy, passwordSlots: make(chan struct{}, 4)}, nil
}
func (s *Service) passwordSlot(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	select {
	case s.passwordSlots <- struct{}{}:
		return func() { <-s.passwordSlots }, nil
	default:
		return nil, problem("busy", "Сервис занят. Попробуйте через несколько секунд.")
	}
}
func (s *Service) hashPassword(ctx context.Context, password string) (string, error) {
	release, err := s.passwordSlot(ctx)
	if err != nil {
		return "", err
	}
	defer release()
	hash, err := auth.HashPassword(password)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return hash, nil
}
func (s *Service) checkPassword(ctx context.Context, hash, password string) (bool, error) {
	release, err := s.passwordSlot(ctx)
	if err != nil {
		return false, err
	}
	defer release()
	matches := auth.CheckPassword(hash, password)
	return matches, ctx.Err()
}
func (s *Service) limit(ctx context.Context, key string, maxHits int32) error {
	hits, err := s.q.RateLimit(ctx, auth.Digest(key))
	if err != nil {
		return err
	}
	if hits > maxHits {
		return problem("rate_limit", "Слишком много попыток. Попробуйте через 15 минут.")
	}
	return nil
}
func rollback(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}

// The hosted demo delivers only to a private development inbox. Keep real
// addresses out of both new accounts and pending address changes.
func (s *Service) newAddress(value string) (string, bool) {
	email, valid := auth.NormalizeEmail(value)
	if !valid || s.cfg.DemoMode && !strings.HasSuffix(email, "@example.test") {
		return "", false
	}
	return email, true
}

func (s *Service) Register(ctx context.Context, emailInput, nicknameInput, password, ip, next string) error {
	email, valid := s.newAddress(emailInput)
	nickname, validNickname := auth.NormalizeNickname(nicknameInput)
	if !validNickname {
		return problem("invalid_nickname", "Никнейм должен содержать от 3 до 30 символов: латинские буквы, цифры, _ и -. Без точек и пробелов.")
	}
	if nickname == auth.DeletedAuthorNickname {
		return problem("nickname_exists", "Этот никнейм уже занят. Выберите другой.")
	}
	if !valid || !auth.ValidPassword(password) {
		return invalid()
	}
	if err := s.limit(ctx, "register:"+ip, 5); err != nil {
		return err
	}
	hash, err := s.hashPassword(ctx, password)
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := s.q.WithTx(tx)
	// Nickname availability is public. Return the same conflict regardless of email availability.
	taken, err := q.NicknameExists(ctx, nickname)
	if err != nil {
		return err
	}
	if taken {
		return problem("nickname_exists", "Этот никнейм уже занят. Выберите другой.")
	}
	u, err := q.CreateUser(ctx, store.CreateUserParams{Email: email, Nickname: nickname, PasswordHash: hash})
	if err != nil {
		if pgerr, ok := errors.AsType[*pgconn.PgError](err); ok && pgerr.Code == "23505" {
			switch pgerr.ConstraintName {
			case "users_email_key":
				return nil
			case "users_nickname_key":
				return problem("nickname_exists", "Этот никнейм уже занят. Выберите другой.")
			}
		}
		return err
	}
	if err := s.queueAction(ctx, q, u, "verify", next); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return nil
}
func (s *Service) Login(ctx context.Context, emailInput, password, ip, oldSession, userAgent string) (Session, error) {
	email, valid := auth.NormalizeEmail(emailInput)
	if !valid || len(password) > 256 || password == "" {
		return Session{}, invalid()
	}
	if err := s.checkLoginLimit(ctx, email, ip); err != nil {
		return Session{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Session{}, err
	}
	defer rollback(tx)
	q := store.New(tx)
	u, err := s.authenticate(ctx, tx, email, password, ip, true)
	if err != nil {
		return Session{}, err
	}
	if err := q.ClearRateLimit(ctx, auth.Digest("login:"+ip+":"+email)); err != nil {
		return Session{}, err
	}
	if u.BlockedAt.Valid {
		return Session{}, blockedAccount()
	}
	if !u.EmailVerified {
		return Session{}, problem("email_unverified", "Сначала подтвердите email. Можно запросить новое письмо.")
	}
	token, err := s.createSession(ctx, q, oldSession, u.ID, userAgent)
	if err != nil {
		return Session{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Session{}, err
	}
	return Session{User: u, Token: token}, nil
}

func (s *Service) checkLoginLimit(ctx context.Context, email, ip string) error {
	key := "login:" + ip + ":" + email
	hits, err := s.q.FailedLoginHits(ctx, auth.Digest(key))
	if err != nil {
		return err
	}
	if hits >= 10 {
		return problem("rate_limit", "Слишком много попыток. Попробуйте через 15 минут.")
	}
	risk, err := s.q.FailedLoginHits(ctx, auth.Digest("risk:"+email))
	if err != nil {
		return err
	}
	if risk >= 10 {
		select {
		case <-time.After(300 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// authenticate checks credentials and leaves the user locked for the caller's mutation.
func (s *Service) authenticate(ctx context.Context, tx pgx.Tx, email, password, ip string, allowBlocked bool) (store.User, error) {
	key := "login:" + ip + ":" + email
	q := store.New(tx)
	u, err := q.LockUserByEmail(ctx, email)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return store.User{}, err
	}
	hash := u.PasswordHash
	if errors.Is(err, pgx.ErrNoRows) {
		hash = s.dummyPassword
	}
	matches, err := s.checkPassword(ctx, hash, password)
	if err != nil {
		return store.User{}, err
	}
	if !matches || u.ID == 0 || (u.BlockedAt.Valid && !allowBlocked) {
		if err := tx.Rollback(ctx); err != nil {
			return store.User{}, err
		}
		if err := s.limit(ctx, key, 1000000); err != nil {
			return store.User{}, err
		}
		if err := s.limit(ctx, "risk:"+email, 1000000); err != nil {
			return store.User{}, err
		}
		return store.User{}, problem("credentials", "Неверный email или пароль.")
	}
	return u, nil
}

func (s *Service) ChangeUnverifiedEmail(ctx context.Context, emailInput, newEmailInput, password, ip, next string) error {
	email, valid := auth.NormalizeEmail(emailInput)
	newEmail, validNew := s.newAddress(newEmailInput)
	if !valid || !validNew || email == newEmail || password == "" || len(password) > 256 {
		return invalid()
	}
	if err := s.limit(ctx, "change-email:"+ip, 5); err != nil {
		return err
	}
	if err := s.checkLoginLimit(ctx, email, ip); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := store.New(tx)
	u, err := s.authenticate(ctx, tx, email, password, ip, false)
	if err != nil {
		return err
	}
	if u.EmailVerified {
		return problem("email_already_verified", "Этот email уже подтверждён. Войдите в аккаунт.")
	}
	u, err = q.UpdateUnverifiedEmail(ctx, store.UpdateUnverifiedEmailParams{ID: u.ID, Email: newEmail})
	if err != nil {
		if pgerr, ok := errors.AsType[*pgconn.PgError](err); ok && pgerr.Code == "23505" && pgerr.ConstraintName == "users_email_key" {
			return nil
		}
		return err
	}
	// Replacing the token invalidates every link sent to the previous address.
	if err := s.queueAction(ctx, q, u, "verify", next); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// The caller holds the user's row lock and sets the cookie only after committing.
func (s *Service) createSession(ctx context.Context, q *store.Queries, oldSession string, userID int64, userAgent string) (string, error) {
	token, err := auth.Token()
	if err != nil {
		return "", err
	}
	if err := q.CreateSession(ctx, store.CreateSessionParams{TokenHash: auth.Digest(token), UserID: userID, ExpiresAt: timestamp(time.Now().Add(SessionLifetime)), UserAgent: sessionUserAgent(userAgent)}); err != nil {
		return "", err
	}
	if oldSession != "" {
		if err := q.DeleteSession(ctx, auth.Digest(oldSession)); err != nil {
			return "", err
		}
	}
	return token, nil
}
func (s *Service) EmailAction(ctx context.Context, emailInput, purpose, ip, next string) error {
	email, valid := auth.NormalizeEmail(emailInput)
	if !valid {
		return invalid()
	}
	if err := s.limit(ctx, "mail-ip:"+purpose+":"+ip+":"+email, 3); err != nil {
		return err
	}
	if err := s.limit(ctx, "mail:"+purpose+":"+email, 3); err != nil {
		if _, ok := errors.AsType[*Error](err); ok {
			return nil
		}
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollback(tx)
	q := s.q.WithTx(tx)
	u, err := q.LockUserByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if u.BlockedAt.Valid || (purpose == "verify" && u.EmailVerified) || (purpose == "reset" && !u.EmailVerified) {
		return nil
	}
	if err := s.queueAction(ctx, q, u, purpose, next); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return nil
}
func (s *Service) queueAction(ctx context.Context, q *store.Queries, u store.User, purpose, next string) error {
	token, err := auth.Token()
	if err != nil {
		return err
	}
	lifetime := 24 * time.Hour
	path := "/auth/verify"
	subject := "Подтвердите email — etheyl"
	if purpose == "reset" {
		lifetime = time.Hour
		path = "/auth/reset"
		subject = "Восстановление пароля — etheyl"
	} else if validVerificationReturn(next) {
		path += "?" + url.Values{"next": {next}}.Encode()
	}
	expires := timestamp(time.Now().Add(lifetime))
	if err := q.PutActionToken(ctx, store.PutActionTokenParams{TokenHash: auth.Digest(token), UserID: u.ID, Purpose: purpose, ExpiresAt: expires}); err != nil {
		return err
	}
	body := s.actionMailBody(subject, path, token, lifetime)
	encrypted := s.box.Seal(body, mailqueue.Metadata(u.Email, subject, auth.Digest(token)))
	return q.QueueMail(ctx, store.QueueMailParams{Recipient: u.Email, Subject: subject, Body: encrypted, TokenHash: auth.Digest(token), ExpiresAt: expires})
}

func validVerificationReturn(next string) bool {
	if len(next) > 2048 || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") ||
		strings.ContainsAny(next, "\\\r\n\t") {
		return false
	}
	target, err := url.Parse(next)
	if err != nil || target.Host != "" || target.IsAbs() || target.Path != target.EscapedPath() {
		return false
	}
	for segment := range strings.SplitSeq(target.Path, "/") {
		if segment == "." || segment == ".." {
			return false
		}
	}
	return true
}

func (s *Service) Consume(ctx context.Context, token, purpose, password, oldSession, ip, userAgent string) (Session, error) {
	if purpose != "verify" && purpose != "reset" {
		return Session{}, invalidToken()
	}
	if purpose == "reset" && !auth.ValidPassword(password) {
		return Session{}, invalid()
	}
	if !auth.ValidToken(token) {
		return Session{}, invalidToken()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Session{}, err
	}
	defer rollback(tx)
	q := s.q.WithTx(tx)
	params := store.FindActionTokenParams{TokenHash: auth.Digest(token), Purpose: purpose}
	t, err := q.FindActionToken(ctx, params)
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, invalidToken()
	}
	if err != nil {
		return Session{}, err
	}
	u, err := q.LockUser(ctx, t.UserID)
	if err != nil {
		return Session{}, err
	}
	if _, err := q.ConsumeActionToken(ctx, store.ConsumeActionTokenParams(params)); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, invalidToken()
		}
		return Session{}, err
	}
	if purpose == "verify" && u.BlockedAt.Valid {
		return Session{}, blockedAccount()
	}
	if purpose == "reset" {
		matches, err := s.checkPassword(ctx, u.PasswordHash, password)
		if err != nil {
			return Session{}, err
		}
		if matches {
			// Rollback restores the token so the user can submit a different password.
			return Session{}, problem("password_unchanged", "Новый пароль должен отличаться от текущего.")
		}
	}
	var sessionToken string
	if purpose == "verify" {
		err = q.VerifyEmail(ctx, u.ID)
		if err == nil {
			u.EmailVerified = true
			sessionToken, err = s.createSession(ctx, q, oldSession, u.ID, userAgent)
		}
	} else {
		var hash string
		hash, err = s.hashPassword(ctx, password)
		if err == nil {
			err = q.UpdatePassword(ctx, store.UpdatePasswordParams{ID: u.ID, PasswordHash: hash})
		}
		if err == nil {
			err = q.RevokeSessions(ctx, u.ID)
		}
		if err == nil {
			err = q.DeleteEmailChangeToken(ctx, u.ID)
		}
		if err == nil {
			err = q.ClearRateLimit(ctx, auth.Digest("login:"+ip+":"+u.Email))
		}
		if err == nil {
			err = q.ClearRateLimit(ctx, auth.Digest("risk:"+u.Email))
		}
	}
	if err != nil {
		return Session{}, err
	}
	if purpose == "reset" {
		if err := clearEmailChangeNotice(ctx, q, u.ID); err != nil {
			return Session{}, err
		}
		s.notifySecurity(ctx, tx, u.ID, notifications.PasswordChanged)
	}
	if err := tx.Commit(ctx); err != nil {
		return Session{}, err
	}
	return Session{User: u, Token: sessionToken}, nil
}
