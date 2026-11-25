package httpapi

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/billing"
	"etheyl.local/backend/internal/config"
	"etheyl.local/backend/internal/mailqueue"
	"etheyl.local/backend/internal/media"
	"etheyl.local/backend/internal/store"
)

const (
	accountPassword = "original password 123"
	changePassword  = `{"currentPassword":"original password 123","newPassword":"replacement password 456"}`
	deleteAccount   = `{"password":"original password 123","nickname":"AUTHOR"}`
)

func accountBrowser(t *testing.T, h *harness) *harness {
	t.Helper()
	browser := *h
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	browser.client = &http.Client{Jar: jar}
	data := browser.expect("GET", "/auth/csrf", "", 200)
	browser.csrf = modJSON[tokenRequest](t, data).Token
	return &browser
}

func accountExec(t *testing.T, h *harness, query string, args ...any) {
	t.Helper()
	if _, err := h.pool.Exec(t.Context(), query, args...); err != nil {
		t.Fatal(err)
	}
}

func accountQuery[T any](t *testing.T, h *harness, query string, args ...any) T {
	t.Helper()
	var result T
	if err := h.pool.QueryRow(t.Context(), query, args...).Scan(&result); err != nil {
		t.Fatal(err)
	}
	return result
}

func accountMail(t *testing.T, h *harness) []store.MailOutbox {
	t.Helper()
	sender := &recordingSender{}
	for {
		found, err := mailqueue.DeliverOne(t.Context(), h.pool, sender, testCipher(t), h.server.log)
		if err != nil {
			t.Fatal(err)
		}
		if !found {
			return sender.items
		}
	}
}

func securityNoticeSent(t *testing.T, items []store.MailOutbox, event string) {
	t.Helper()
	for _, mail := range items {
		if mail.Subject == event+" — etheyl" {
			if mail.Kind != "security" || mail.Recipient != "person@example.com" ||
				!strings.Contains(mail.Body, "http://example.test/forgot-password") || strings.Contains(mail.Body, "#token=") ||
				strings.Contains(mail.Body, accountPassword) || mail.TokenHash != "" {
				t.Fatalf("неверный конверт уведомления %q", event)
			}
			return
		}
	}
	t.Fatalf("нет уведомления %q", event)
}

func emailChangeBody(email, password string) string {
	return fmt.Sprintf(`{"newEmail":%q,"currentPassword":%q}`, email, password)
}

func tokenBody(token string) string { return fmt.Sprintf(`{"token":%q}`, token) }

func emailChangeToken(t *testing.T, h *harness, email string) string {
	t.Helper()
	var mail store.MailOutbox
	err := h.pool.QueryRow(t.Context(), `SELECT recipient,subject,body,token_hash FROM mail_outbox
		WHERE recipient=$1 AND subject='Подтвердите смену email — etheyl' ORDER BY id DESC LIMIT 1`, email).
		Scan(&mail.Recipient, &mail.Subject, &mail.Body, &mail.TokenHash)
	if err != nil {
		t.Fatal(err)
	}
	body, err := testCipher(t).Open(mail.Body, mailqueue.Metadata(mail.Recipient, mail.Subject, mail.TokenHash))
	if err != nil {
		t.Fatal(err)
	}
	_, fragment, found := strings.Cut(body, "http://example.test/auth/confirm-email-change#token=")
	token, _, _ := strings.Cut(fragment, "\n")
	if !found || !auth.ValidToken(token) || strings.Contains(mail.Body, token) || mail.TokenHash != auth.Digest(token) {
		t.Fatal("неверное письмо подтверждения")
	}
	return token
}

func TestIntegrationAccountPasswordChange(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	other := accountBrowser(t, h)
	other.expect("POST", "/auth/login", loginBody, 200)
	h.expect("POST", "/me/email", emailChangeBody("next@example.com", accountPassword), 202)
	emailToken := emailChangeToken(t, h, "next@example.com")
	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	reset := h.mailToken("reset")
	modCode(t, h.expect("POST", "/me/password",
		`{"currentPassword":"original password 123","newPassword":"original password 123"}`, 422), "password_unchanged")
	if status, _, _ := h.call("POST", "/me/password", changePassword, false); status != 403 {
		t.Fatal("смена пароля разрешена без CSRF")
	}
	h.expect("POST", "/me/password", changePassword, 200)
	if me := h.expect("GET", "/me", "", 200); !strings.Contains(me, `"pendingEmail":null`) {
		t.Fatal("текущая сессия или очистка ожидающего email", me)
	}
	other.expect("GET", "/me/sessions", "", 401)
	other.expect("POST", "/auth/confirm-email-change", tokenBody(emailToken), 400)
	other.expect("POST", "/auth/reset-password", fmt.Sprintf(`{"token":%q,"password":"another password 789"}`, reset), 400)
	other.expect("POST", "/auth/login", loginBody, 401)
	other.expect("POST", "/auth/login", `{"email":"person@example.com","password":"replacement password 456"}`, 200)
	securityNoticeSent(t, accountMail(t, h), "Пароль изменён")
}

func TestIntegrationAccountCurrentPasswordQuota(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	badChange := `{"currentPassword":"wrong","newPassword":"replacement password 456"}`
	badDelete := `{"password":"wrong","nickname":"author"}`
	modCode(t, h.expect("POST", "/me/password", badChange, 422), "current_password_invalid")
	// A successful password check in a different endpoint leaves the failure in the window.
	h.expect("POST", "/me/email", emailChangeBody("good@example.com", accountPassword), 202)
	modCode(t, h.expect("DELETE", "/me", badDelete, 422), "current_password_invalid")
	modCode(t, h.expect("POST", "/me/email", emailChangeBody("other@example.com", "wrong"), 422), "current_password_invalid")
	for range 2 {
		modCode(t, h.expect("POST", "/me/password", badChange, 422), "current_password_invalid")
	}
	url := h.url + "/api/v1/me/password"
	req, err := http.NewRequestWithContext(t.Context(), "POST", url, strings.NewReader(changePassword))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://example.test")
	req.Header.Set("X-CSRF-Token", h.csrf)
	res, err := h.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	retry, err := strconv.Atoi(res.Header.Get("Retry-After"))
	if res.StatusCode != 429 || err != nil || retry <= 0 || retry > 900 {
		t.Fatalf("лимит: %d, Retry-After=%q", res.StatusCode, res.Header.Get("Retry-After"))
	}
	accountExec(t, h, `UPDATE current_password_failures SET failed_at=now()-interval '16 minutes'
		WHERE ctid=(SELECT ctid FROM current_password_failures ORDER BY failed_at LIMIT 1)`)
	modCode(t, h.expect("POST", "/me/password", badChange, 422), "current_password_invalid")
	modCode(t, h.expect("DELETE", "/me", deleteAccount, 429), "rate_limit")
}

func accountSessions(t *testing.T, h *harness) []Session {
	t.Helper()
	raw := h.expect("GET", "/me/sessions", "", 200)
	if strings.Contains(raw, "token") || strings.Contains(raw, "hash") || strings.Contains(raw, "127.0.0.1") ||
		strings.Contains(raw, "Mozilla") || strings.Contains(raw, "userAgent") {
		t.Fatal("обнаружены закрытые метаданные в списке сессий")
	}
	return modJSON[struct {
		Sessions []Session `json:"sessions"`
	}](t, raw).Sessions
}

func TestIntegrationAccountSessions(t *testing.T) {
	h := setup(t)
	h.expect("GET", "/me/sessions", "", 401)
	h.registerAndVerify()
	other := accountBrowser(t, h)
	other.userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 " + strings.Repeat("x", 600)
	other.expect("POST", "/auth/login", loginBody, 200)
	third := accountBrowser(t, h)
	third.expect("POST", "/auth/login", loginBody, 200)
	foreign := modUser(t, h, "foreign", false)
	foreignID := accountSessions(t, foreign)[0].ID
	sessions := accountSessions(t, other)
	if len(sessions) != 3 || sessions[0].Current || !sessions[1].Current || sessions[2].Current ||
		sessions[1].Device != "Chrome · Windows" || !sessions[0].CreatedAt.After(sessions[1].CreatedAt) {
		t.Fatalf("неверный список сессий: %+v", sessions)
	}
	id := sessions[1].ID
	parsed, err := url.Parse(h.url)
	if err != nil {
		t.Fatal(err)
	}
	token := ""
	for _, cookie := range other.client.Jar.Cookies(parsed) {
		if cookie.Name == "etheyl_session" {
			token = cookie.Value
		}
	}
	if token == "" || id == token || id == auth.Digest(token) ||
		accountQuery[int](t, h, "SELECT octet_length(user_agent) FROM sessions WHERE public_id=$1", id) != 512 {
		t.Fatal("публичный идентификатор или длина User-Agent")
	}
	accountExec(t, h, "UPDATE sessions SET last_used_at=now()-interval '6 minutes' WHERE public_id=$1", id)
	touched := accountSessions(t, other)[1].LastUsedAt
	if !touched.After(sessions[1].LastUsedAt) || !accountSessions(t, other)[1].LastUsedAt.Equal(touched) {
		t.Fatal("last_used_at не соблюдает порог обновления")
	}
	accountExec(t, h, "UPDATE sessions SET expires_at=now()-interval '1 second' WHERE public_id=$1", sessions[2].ID)
	if len(accountSessions(t, other)) != 2 {
		t.Fatal("истёкшая сессия показана")
	}
	modCode(t, other.expect("DELETE", "/me/sessions/"+foreignID, "", 404), "not_found")
	modCode(t, other.expect("DELETE", "/me/sessions/"+sessions[2].ID, "", 404), "not_found")
	other.expect("DELETE", "/me/sessions/"+sessions[0].ID, "", 200)
	third.expect("GET", "/me/sessions", "", 401)
	third.expect("POST", "/auth/login", loginBody, 200)
	if result := other.expect("POST", "/me/sessions/revoke-others", "", 200); !strings.Contains(result, `"revokedCount":1`) {
		t.Fatal(result)
	}
	third.expect("GET", "/me/sessions", "", 401)
	status, _, cookies := other.call("DELETE", "/me/sessions/"+id, "", true)
	assertSessionCleared(t, status, cookies)
	other.expect("GET", "/me/sessions", "", 401)
}

func assertSessionCleared(t *testing.T, status int, cookies []*http.Cookie) {
	t.Helper()
	if status == 200 {
		for _, c := range cookies {
			if c.Name == "etheyl_session" && c.Value == "" && c.MaxAge < 0 && c.HttpOnly {
				return
			}
		}
	}
	t.Fatalf("сессия не очищена, HTTP %d", status)
}

func TestIntegrationAccountEmailChange(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	other := accountBrowser(t, h)
	other.expect("POST", "/auth/login", loginBody, 200)
	modUser(t, h, "occupied", false)
	modCode(t, h.expect("POST", "/me/email", emailChangeBody(" PERSON@example.com ", accountPassword), 422), "email_unchanged")
	occupied := h.expect("POST", "/me/email", emailChangeBody("occupied@example.com", accountPassword), 202)
	if strings.Contains(h.expect("GET", "/me", "", 200), `"pendingEmail":null`) ||
		accountQuery[int](t, h, "SELECT count(*) FROM mail_outbox WHERE recipient='occupied@example.com'") != 0 {
		t.Fatal("запрос для занятого адреса отличается")
	}
	available := h.expect("POST", "/me/email", emailChangeBody("  Available@EXAMPLE.com ", accountPassword), 202)
	if occupied != available || !strings.Contains(h.expect("GET", "/me", "", 200), `"pendingEmail":"available@example.com"`) {
		t.Fatal("занятый адрес отличается от свободного или email не нормализован")
	}
	token := emailChangeToken(t, h, "available@example.com")
	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	reset := h.mailToken("reset")
	anonymous := accountBrowser(t, h)
	if status, _, _ := anonymous.call("POST", "/auth/confirm-email-change", tokenBody(token), false); status != 403 {
		t.Fatal("подтверждение без CSRF разрешено")
	}
	status, _, cookies := anonymous.call("POST", "/auth/confirm-email-change", tokenBody(token), true)
	if status != 200 || len(cookies) != 0 {
		t.Fatalf("подтверждение email выдало cookie или завершилось с HTTP %d", status)
	}
	for _, client := range []*harness{h, other, anonymous} {
		client.expect("GET", "/me/sessions", "", 401)
	}
	anonymous.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400)
	anonymous.expect("POST", "/auth/reset-password", fmt.Sprintf(`{"token":%q,"password":"another password 789"}`, reset), 400)
	anonymous.expect("POST", "/auth/login", loginBody, 401)
	anonymous.expect("POST", "/auth/login", `{"email":"available@example.com","password":"original password 123"}`, 200)
	if raw := anonymous.expect("GET", "/me", "", 200); !strings.Contains(raw, `"emailVerified":true`) ||
		!strings.Contains(raw, `"pendingEmail":null`) {
		t.Fatal(raw)
	}
	mail := accountMail(t, h)
	securityNoticeSent(t, mail, "Запрошена смена email")
	securityNoticeSent(t, mail, "Email изменён")
}

func TestIntegrationAccountEmailChangeCancellation(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	h.expect("POST", "/me/email", emailChangeBody("expired@example.com", accountPassword), 202)
	token := emailChangeToken(t, h, "expired@example.com")
	accountExec(t, h, "UPDATE action_tokens SET expires_at=now()-interval '1 second' WHERE purpose='email_change'")
	modCode(t, h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400), "invalid_token")
	modCode(t, h.expect("DELETE", "/me/email-change", "", 404), "email_change_not_pending")

	h.expect("POST", "/me/email", emailChangeBody("later@example.com", accountPassword), 202)
	token = emailChangeToken(t, h, "later@example.com")
	modUser(t, h, "later", false)
	modCode(t, h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 409), "email_taken")
	h.expect("DELETE", "/me/email-change", "", 200)
	h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400)
	modCode(t, h.expect("DELETE", "/me/email-change", "", 404), "email_change_not_pending")

	h.expect("POST", "/me/email", emailChangeBody("cancelbyreset@example.com", accountPassword), 202)
	token = emailChangeToken(t, h, "cancelbyreset@example.com")
	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	reset := h.mailToken("reset")
	h.expect("POST", "/auth/reset-password", fmt.Sprintf(`{"token":%q,"password":"another password 789"}`, reset), 200)
	h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400)
	h.expect("POST", "/auth/login", `{"email":"person@example.com","password":"another password 789"}`, 200)
	if got := h.expect("GET", "/me", "", 200); !strings.Contains(got, `"pendingEmail":null`) {
		t.Fatal(got)
	}
}

func TestIntegrationAccountEmailMailQuota(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	h.server.cfg.TrustProxy = true
	// Change the client IP to exercise the global per-recipient ceiling.
	for i := range 5 {
		h.ip = fmt.Sprintf("192.0.2.%d", i/3+1)
		h.expect("POST", "/me/email", emailChangeBody("target@example.com", accountPassword), 202)
	}
	for _, kind := range []string{"action", "security"} {
		if got := accountQuery[int](t, h, `SELECT count(*) FROM mail_outbox
			WHERE (recipient=$1 OR subject='Запрошена смена email — etheyl') AND kind=$2`, "target@example.com", kind); got != 3 {
			t.Fatalf("квота писем %s: %d", kind, got)
		}
	}
	h.ip = "192.0.2.1"
	modCode(t, h.expect("POST", "/me/email", emailChangeBody("target@example.com", accountPassword), 429), "rate_limit")
}

func TestIntegrationAccountDeletionPreconditions(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	modCode(t, h.expect("DELETE", "/me", `{"password":"original password 123","nickname":"someone"}`, 422), "confirmation_mismatch")
	modCode(t, h.expect("DELETE", "/me", `{"password":"wrong","nickname":"author"}`, 422), "current_password_invalid")
	accountExec(t, h, "UPDATE users SET is_admin=true WHERE nickname='author'")
	modCode(t, h.expect("DELETE", "/me", deleteAccount, 409), "admin_cannot_delete")
	accountExec(t, h, "UPDATE users SET is_admin=false WHERE nickname='author'")
	admin := modUser(t, h, "moderator", true)
	admin.expect("POST", "/admin/accounts/"+modID(t, h, "author")+"/block", actionReason, 200)
	h.expect("DELETE", "/me", deleteAccount, 401)
	modCode(t, h.expect("POST", "/auth/login", loginBody, 403), "account_blocked")
}

func TestIntegrationAccountDeletion(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	objects := &memoryFiles{data: make(map[string][]byte), modified: make(map[string]time.Time)}
	h.server.files = objects
	h.expect("PUT", "/me/profile", `{"nickname":"author","displayName":"Личное имя","description":"Сведения об авторе"}`, 200)
	authorTier := testTier(t, h.expect("POST", "/me/tiers", `{"name":"Личный уровень","description":"Сведения автора","priceKopecks":10000}`, 201))
	h.expect("POST", "/me/tiers", `{"name":"Неиспользованный","description":"","priceKopecks":10000}`, 201)
	authorPost := modPost(t, h, "null")
	var imageData bytes.Buffer
	if err := png.Encode(&imageData, image.NewNRGBA(image.Rect(0, 0, 12, 6))); err != nil {
		t.Fatal(err)
	}
	attached := uploadFile(t, h, authorPost.ID, "image", "picture.png", imageData.Bytes(), true, 201)
	userID := mustID(t, modID(t, h, "author"))
	imageKey := fmt.Sprintf("profiles/%d/avatar/test", userID)
	if err := objects.Upload(t.Context(), imageKey, bytes.NewReader(imageData.Bytes()), int64(imageData.Len()), "image/png"); err != nil {
		t.Fatal(err)
	}
	accountExec(t, h, `INSERT INTO profile_images(user_id,kind,object_key,content_type,size_bytes,width,height,sha256)
		VALUES($1,'avatar',$2,'image/png',1,1,1,repeat('0',64))`, userID, imageKey)

	reader := modUser(t, h, "reader", false)
	reader.expect("PUT", "/me/profile", `{"nickname":"reader","displayName":"Другой автор","description":""}`, 200)
	readerTier := testTier(t, reader.expect("POST", "/me/tiers", `{"name":"Другой уровень","description":"","priceKopecks":10000}`, 201))
	readerPost := modPost(t, reader, "null")
	h.expect("PUT", "/posts/"+readerPost.ID+"/like", "", 200)
	modComment(t, h, "/posts/"+readerPost.ID, "Реплика удаляемого пользователя.")
	reader.expect("PUT", "/posts/"+authorPost.ID+"/like", "", 200)
	modComment(t, reader, "/posts/"+authorPost.ID, "Реплика под удаляемым постом.")

	readerID := mustID(t, modID(t, h, "reader"))
	inbound := accountPaidSubscription(t, h, readerID, userID, mustID(t, authorTier.ID), "incoming")
	outbound := accountPaidSubscription(t, h, userID, readerID, mustID(t, readerTier.ID), "outgoing")
	admin := modUser(t, h, "moderator", true)
	reader.expect("POST", "/posts/"+authorPost.ID+"/report", reportSpam, 202)
	reportID := modReportID(t, admin, "post", authorPost.ID)
	admin.expect("POST", "/admin/posts/"+authorPost.ID+"/hide", modLinked(reportID), 200)
	evidence := accountQuery[string](t, h, "SELECT evidence::text FROM moderation_reports WHERE id=$1", mustID(t, reportID))
	audit := accountQuery[string](t, h, "SELECT row_to_json(m)::text FROM moderation_audit m WHERE m.target_type='post' AND m.target_id=$1", mustID(t, authorPost.ID))

	for _, attempt := range []struct {
		agreement int64
		status    string
		sent      bool
	}{{inbound, "queued", true}, {outbound, "pending", true}, {inbound, "review", true}, {outbound, "queued", false}} {
		accountExec(t, h, `INSERT INTO payments(id,agreement_id,tier_id,amount_kopecks,renewal,save_method,request_body,status,first_sent_at)
			SELECT 'blocking',id,tier_id,price_kopecks,false,false,'{}',$2,CASE WHEN $3 THEN now() END FROM billing_agreements WHERE id=$1`,
			attempt.agreement, attempt.status, attempt.sent)
		modCode(t, h.expect("DELETE", "/me", deleteAccount, 409), "pending_payments")
		accountExec(t, h, "DELETE FROM payments WHERE id='blocking'")
	}
	accountExec(t, h, `INSERT INTO payments(id,agreement_id,tier_id,amount_kopecks,renewal,save_method,request_body)
		SELECT 'unsent',id,tier_id,price_kopecks,true,false,'{}' FROM billing_agreements WHERE id=$1`, inbound)
	h.expect("POST", "/me/email", emailChangeBody("afterdelete@example.com", accountPassword), 202)
	token := emailChangeToken(t, h, "afterdelete@example.com")
	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	reset := h.mailToken("reset")

	status, _, cookies := h.call("DELETE", "/me", deleteAccount, true)
	assertSessionCleared(t, status, cookies)
	h.expect("DELETE", "/me", deleteAccount, 401)
	modCode(t, h.expect("POST", "/auth/login", loginBody, 401), "credentials")
	h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400)
	h.expect("POST", "/auth/reset-password", fmt.Sprintf(`{"token":%q,"password":"another password 789"}`, reset), 400)
	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	h.expect("POST", "/auth/resend-verification", `{"email":"person@example.com"}`, 202)
	if count := accountQuery[int](t, h, "SELECT count(*) FROM mail_outbox WHERE kind='action'"); count != 0 {
		t.Fatalf("остались письма действий: %d", count)
	}
	securityNoticeSent(t, accountMail(t, h), "Аккаунт удалён")
	modCode(t, h.expect("POST", "/auth/register", `{"email":"person@example.com","nickname":"author","password":"original password 123"}`, 409), "nickname_exists")
	h.expect("POST", "/auth/register", `{"email":"person@example.com","nickname":"another","password":"original password 123"}`, 202)

	h.expect("GET", "/authors/author", "", 404)
	h.expect("GET", "/authors/author/images/avatar", "", 404)
	h.expect("GET", "/posts/"+authorPost.ID, "", 404)
	h.expect("GET", strings.TrimPrefix(attached.URL, "/api/v1"), "", 404)
	h.expect("GET", "/me/payments", "", 401)
	h.expect("GET", "/me/payments/incoming", "", 401)
	wantParty := PaymentParty{Nickname: "deleted", DisplayName: "Удалённый автор", TierName: "Удалённый уровень"}
	historyRaw := reader.expect("GET", "/me/payments", "", 200)
	history := modJSON[paymentsResponse](t, historyRaw)
	for _, id := range []string{"incoming", "unsent"} {
		detailRaw := reader.expect("GET", "/me/payments/"+id, "", 200)
		assertPaymentParty(t, modJSON[paymentResponse](t, detailRaw).Payment.PaymentParty, wantParty)
		assertPaymentParty(t, paymentInHistory(t, history, id).PaymentParty, wantParty)
		if !strings.Contains(detailRaw, `"tierId":null`) {
			t.Error("payment detail must include a null tierId after deletion")
		}
		if strings.Contains(detailRaw, "Личное имя") || strings.Contains(detailRaw, "Личный уровень") {
			t.Error("payment detail exposes deleted account data")
		}
	}
	if strings.Count(historyRaw, `"tierId":null`) != 2 || strings.Contains(historyRaw, "Личное имя") || strings.Contains(historyRaw, "Личный уровень") {
		t.Error("payment history must include null tier IDs and neutral names after deletion")
	}
	h.expect("GET", "/me/subscriptions", "", 401)
	raw := reader.expect("GET", "/me/subscriptions", "", 200)
	if !strings.Contains(raw, `"stoppedReason":"author_deleted"`) || !strings.Contains(raw, `"active":false`) ||
		!strings.Contains(raw, `"nickname":"deleted"`) || strings.Contains(raw, "Личное имя") || strings.Contains(raw, "Личный уровень") {
		t.Fatal(raw)
	}
	provider := &fakeYooKassa{}
	payments, err := billing.NewWithProvider(h.pool, config.Config{Origin: "http://example.test", OutboxKeys: testOutboxKey,
		YooKassaShopID: "1531842", YooKassaAPIKey: "test_key"}, provider)
	if err != nil {
		t.Fatal(err)
	}
	h.server.billing = payments
	modCode(t, reader.expect("POST", "/billing/checkout",
		fmt.Sprintf(`{"tierId":%q,"priceKopecks":10000,"autoRenew":false}`, authorTier.ID), 404), "tier_unavailable")
	if provider.calls() != 0 {
		t.Fatal("обращение к провайдеру при удалении")
	}
	if !accountQuery[bool](t, h, `SELECT
		(SELECT deleted_at IS NOT NULL AND email='deleted:'||id::text AND password_hash='' AND NOT email_verified FROM users WHERE id=$1)
		AND (SELECT count(*)=2 FROM subscriptions WHERE expires_at>now() AND revoked_at IS NULL)
		AND (SELECT count(*)=2 FROM billing_agreements WHERE NOT auto_renew AND payment_method_id=''
		  AND (id=$2 AND stopped_reason='author_deleted' OR id=$3 AND stopped_reason='account_deleted'))
		AND (SELECT count(*)=2 FROM payments WHERE status='succeeded')
		AND (SELECT status='canceled' AND failure_code='author_deleted' FROM payments WHERE id='unsent')
		AND (SELECT count(*)=1 FROM subscription_tiers WHERE author_id=$1 AND archived_at IS NOT NULL AND name='Удалённый уровень')
		AND NOT EXISTS(SELECT 1 FROM profile_images WHERE user_id=$1)
		AND NOT EXISTS(SELECT 1 FROM post_media WHERE author_id=$1)
		AND NOT EXISTS(SELECT 1 FROM posts WHERE author_id=$1)
		AND NOT EXISTS(SELECT 1 FROM post_comments)
		AND NOT EXISTS(SELECT 1 FROM post_likes)`, userID, inbound, outbound) {
		t.Fatal("содержимое базы после удаления")
	}
	if got := accountQuery[string](t, h, "SELECT evidence::text FROM moderation_reports WHERE id=$1", mustID(t, reportID)); got != evidence {
		t.Fatal("снимок улик изменился")
	}
	if got := accountQuery[string](t, h, "SELECT row_to_json(m)::text FROM moderation_audit m WHERE m.target_type='post' AND m.target_id=$1", mustID(t, authorPost.ID)); got != audit {
		t.Fatal("аудит изменился")
	}
	if n := accountQuery[int](t, h, "SELECT count(*) FROM account_media_deletions"); n != 3 {
		t.Fatalf("ожидались аватар, оригинал и миниатюра, получено %d", n)
	}
	objects.failDelete = true
	cleaner := media.NewCleaner(h.server.q, objects, 8)
	if err := cleaner.RunCycle(t.Context()); err == nil || len(objects.data) != 3 {
		t.Fatal("ошибка удаления не оставила объекты для повтора", err)
	}
	accountExec(t, h, "UPDATE account_media_deletions SET available_at=now()")
	objects.failDelete = false
	if err := cleaner.RunCycle(t.Context()); err != nil || len(objects.data) != 0 || accountQuery[int](t, h, "SELECT count(*) FROM account_media_deletions") != 0 {
		t.Fatal("объекты или задания остались после повтора", err)
	}
}

func accountPaidSubscription(t *testing.T, h *harness, subscriberID, authorID, tierID int64, payment string) int64 {
	t.Helper()
	id := accountQuery[int64](t, h, `INSERT INTO billing_agreements(subscriber_id,author_id,tier_id,price_kopecks,paid_until,auto_renew,payment_method_id)
		VALUES($1,$2,$3,10000,now()+interval '14 days',true,'test_method') RETURNING id`, subscriberID, authorID, tierID)
	accountExec(t, h, `INSERT INTO subscriptions(subscriber_id,author_id,tier_id,starts_at,expires_at)
		VALUES($1,$2,$3,now()-interval '7 days',now()+interval '14 days')`, subscriberID, authorID, tierID)
	accountExec(t, h, `INSERT INTO payments(id,agreement_id,tier_id,amount_kopecks,renewal,save_method,request_body,status,provider_id,completed_at)
		VALUES($1,$2,$3,10000,false,true,'{}','succeeded',$1,now()-interval '7 days')`, payment, id, tierID)
	return id
}

func TestIntegrationAccountConcurrentPasswordAndDeletion(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	var passwordStatus, deletionStatus int
	var passwordRaw, deletionRaw string
	var wg sync.WaitGroup
	start := make(chan struct{})
	wg.Go(func() {
		<-start
		passwordStatus, passwordRaw, _ = h.call("POST", "/me/password", changePassword, true)
	})
	wg.Go(func() {
		<-start
		deletionStatus, deletionRaw, _ = h.call("DELETE", "/me", deleteAccount, true)
	})
	close(start)
	wg.Wait()
	switch {
	case passwordStatus == 200 && deletionStatus == 422:
		modCode(t, deletionRaw, "current_password_invalid")
		h.expect("GET", "/me/sessions", "", 200)
	case deletionStatus == 200 && passwordStatus == 401:
		modCode(t, passwordRaw, "unauthorized")
		h.expect("GET", "/me/sessions", "", 401)
	default:
		t.Fatalf("параллельные изменения: пароль %d, удаление %d", passwordStatus, deletionStatus)
	}
}

func TestIntegrationAccountConcurrentEmailChanges(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	emails := []string{"first@example.com", "second@example.com"}
	statuses := make([]int, len(emails))
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i, email := range emails {
		wg.Go(func() {
			<-start
			statuses[i], _, _ = h.call("POST", "/me/email", emailChangeBody(email, accountPassword), true)
		})
	}
	close(start)
	wg.Wait()
	if statuses[0] != 202 || statuses[1] != 202 {
		t.Fatal(statuses)
	}
	pending := accountQuery[string](t, h, "SELECT new_email FROM pending_email_changes")
	for _, email := range emails {
		if email != pending {
			h.expect("POST", "/auth/confirm-email-change", tokenBody(emailChangeToken(t, h, email)), 400)
		}
	}
	h.expect("POST", "/auth/confirm-email-change", tokenBody(emailChangeToken(t, h, pending)), 200)
	if email := accountQuery[string](t, h, "SELECT email FROM users WHERE nickname='author'"); email != pending {
		t.Fatal("подтверждён адрес от другого запроса")
	}
}
