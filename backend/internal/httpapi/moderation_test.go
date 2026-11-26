package httpapi

import (
	"bytes"
	"encoding/json/v2"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"etheyl.local/backend/internal/store"
)

const (
	reportSpam   = `{"reason":"spam"}`
	actionReason = `{"reason":"  Проверено модератором.  "}`
)

func modUser(t *testing.T, h *harness, nickname string, admin bool) *harness {
	t.Helper()
	client := *h
	newTestSession(t, &client, nickname)
	if admin {
		_, err := h.pool.Exec(t.Context(), "UPDATE users SET is_admin=true WHERE nickname=$1", nickname)
		if err != nil {
			t.Fatal(err)
		}
	}
	return &client
}

func modID(t *testing.T, h *harness, nickname string) string {
	t.Helper()
	var id int64
	if err := h.pool.QueryRow(t.Context(), "SELECT id FROM users WHERE nickname=$1", nickname).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return strconv.FormatInt(id, 10)
}

func modJSON[T any](t *testing.T, raw string) T {
	t.Helper()
	var data T
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		t.Fatal(err)
	}
	return data
}

func modCode(t *testing.T, raw, want string) {
	t.Helper()
	got := modJSON[struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}](t, raw)
	if got.Error.Code != want {
		t.Fatalf("error code = %q, want %q", got.Error.Code, want)
	}
}

func modReportID(t *testing.T, admin *harness, target, id string) string {
	t.Helper()
	var reportID int64
	if err := admin.pool.QueryRow(t.Context(), `SELECT id FROM moderation_reports
		WHERE target_type=$1 AND target_id=$2 ORDER BY id LIMIT 1`, target, mustID(t, id)).Scan(&reportID); err != nil {
		t.Fatal(err)
	}
	return strconv.FormatInt(reportID, 10)
}

func modLinked(reportID string) string {
	return fmt.Sprintf(`{"reason":"Проверено модератором.","reportId":%q}`, reportID)
}

func modPost(t *testing.T, h *harness, tier string) Post {
	t.Helper()
	p := postResult(t, h.expect("POST", "/me/posts", postBody(tier), 201))
	h.expect("POST", "/me/posts/"+p.ID+"/publish", "", 200)
	return p
}

func modComment(t *testing.T, h *harness, path, body string) Comment {
	t.Helper()
	raw := h.expect("POST", path+"/comments", fmt.Sprintf(`{"body":%q}`, body), 201)
	return modJSON[struct {
		Comment Comment `json:"comment"`
	}](t, raw).Comment
}

func TestIntegrationModerationReportsAndEvidence(t *testing.T) {
	writer := publicationHarness(t)
	reader := modUser(t, writer, "reader", false)
	admin := modUser(t, writer, "admin", true)
	anonymous := *writer
	anonymous.client = &http.Client{}
	anonymous.expect("GET", "/admin/reports", "", 401)
	reader.expect("GET", "/admin/reports", "", 403)
	tier := testTier(t, writer.expect("POST", "/me/tiers", `{"name":"Подписка","description":"","priceKopecks":15000}`, 201))
	locked := modPost(t, writer, strconv.Quote(tier.ID))
	public := modPost(t, writer, "null")
	publicPath := "/posts/" + public.ID
	lockedPath := "/posts/" + locked.ID
	comment := modComment(t, writer, publicPath, "Исходный комментарий")
	lockedComment := modComment(t, writer, lockedPath, "Закрытый комментарий")
	commentReport := publicPath + "/comments/" + comment.ID + "/report"
	for _, path := range []string{publicPath + "/report", commentReport, "/authors/writer/report"} {
		modCode(t, writer.expect("POST", path, reportSpam, 422), "report_self")
	}
	if status, _, _ := reader.call("POST", lockedPath+"/report", reportSpam, false); status != 403 {
		t.Fatal("report bypassed CSRF", status)
	}
	reader.expect("POST", lockedPath+"/report", `{"reason":"other","comment":"  "}`, 422)
	reader.expect("POST", lockedPath+"/report", `{"reason":"spam","comment":"`+strings.Repeat("я", 1001)+`"}`, 422)
	reader.expect("POST", lockedPath+"/comments/"+lockedComment.ID+"/report", reportSpam, 404)
	reader.expect("POST", lockedPath+"/comments/"+comment.ID+"/report", reportSpam, 404)
	reader.expect("POST", "/authors/nonexistent/report", reportSpam, 404)
	draft := postResult(t, writer.expect("POST", "/me/posts", postBody("null"), 201))
	reader.expect("POST", "/posts/"+draft.ID+"/report", reportSpam, 404)
	if postResult(t, reader.expect("GET", lockedPath, "", 200)).CanRead {
		t.Fatal("fixture is not paywalled")
	}
	accepted := reader.expect("POST", lockedPath+"/report", `{"reason":"other","comment":"<b>Исходный текст</b>"}`, 202)
	if accepted != reader.expect("POST", lockedPath+"/report", reportSpam, 202) || strings.Contains(accepted, "status") {
		t.Fatal("duplicate changed public response", accepted)
	}
	reader.expect("POST", commentReport, reportSpam, 202)
	reader.expect("POST", "/authors/writer/report", reportSpam, 202)
	admin.expect("POST", lockedPath+"/report", reportSpam, 202)
	queue := modJSON[struct {
		Reports []struct {
			adminReport
			Target    adminTarget `json:"target"`
			OpenCount int64       `json:"openCount"`
		} `json:"reports"`
	}](t, admin.expect("GET", "/admin/reports?targetType=post", "", 200))
	if len(queue.Reports) != 2 || queue.Reports[0].OpenCount != 2 || queue.Reports[0].Reporter.Nickname == nil ||
		*queue.Reports[0].Reporter.Nickname != "reader" || queue.Reports[0].Target.State != "visible" {
		t.Fatalf("unexpected queue: %+v", queue)
	}
	reportID := queue.Reports[0].ID
	reportPath := "/admin/reports/" + reportID
	if status, _, _ := admin.call("POST", reportPath+"/resolve", actionReason, false); status != 403 {
		t.Fatal("admin mutation bypassed CSRF", status)
	}
	modCode(t, admin.expect("POST", reportPath+"/resolve", `{"reason":"   "}`, 422), "reason_required")
	admin.expect("POST", reportPath+"/resolve", `{"reason":"Проверены обе жалобы.","closeAllForTarget":true}`, 200)
	modCode(t, admin.expect("POST", reportPath+"/dismiss", actionReason, 409), "report_closed")
	reader.expect("GET", lockedPath, "", 200)
	raw := admin.expect("GET", "/admin/reports?status=resolved&targetType=post&offset=1", "", 200)
	if !strings.Contains(raw, queue.Reports[1].ID) || strings.Contains(raw, "bodyMarkdown") {
		t.Fatal(raw)
	}

	writer.expect("PUT", "/me/posts/"+locked.ID, `{"title":"Новый заголовок","teaser":"Новый анонс","bodyMarkdown":"Новый текст","minimumTierId":null}`, 200)
	raw = admin.expect("GET", reportPath, "", 200)
	if !strings.Contains(raw, "Секретный текст") || !strings.Contains(raw, "Новый текст") || !strings.Contains(raw, "<b>Исходный текст</b>") {
		t.Fatal("missing snapshot and live state", raw)
	}
	writer.expect("DELETE", "/me/posts/"+locked.ID, "", 200)
	raw = admin.expect("GET", reportPath, "", 200)
	if !strings.Contains(raw, `"state":"deleted"`) || !strings.Contains(raw, `"live":null`) ||
		!strings.Contains(raw, "Секретный текст") || !strings.Contains(raw, "report_resolved") {
		t.Fatal("snapshot or audit did not survive deletion", raw)
	}
	admin.expect("GET", "/admin/posts/"+locked.ID, "", 404)
	writer.expect("DELETE", "/me/posts/"+public.ID, "", 200)
	raw = admin.expect("GET", "/admin/reports/"+modReportID(t, admin, "comment", comment.ID), "", 200)
	if !strings.Contains(raw, "Исходный комментарий") || !strings.Contains(raw, `"state":"deleted"`) {
		t.Fatal(raw)
	}
	accountReport := modReportID(t, admin, "account", modID(t, writer, "writer"))
	writer.expect("PUT", "/me/profile", `{"nickname":"newwriter","displayName":"Новое имя","description":""}`, 200)
	raw = admin.expect("GET", "/admin/reports/"+accountReport, "", 200)
	if !strings.Contains(raw, `"nickname":"writer"`) || !strings.Contains(raw, `"nickname":"newwriter"`) {
		t.Fatal(raw)
	}
	admin.expect("POST", "/admin/reports/"+accountReport+"/dismiss", actionReason, 200)
	admin.expect("GET", "/admin/reports?status=dismissed&targetType=account", "", 200)
}

func TestIntegrationModerationReportQuota(t *testing.T) {
	writer := publicationHarness(t)
	reader := modUser(t, writer, "reader", false)
	rows, err := writer.pool.Query(t.Context(), `INSERT INTO posts(author_id,title,published_at)
		SELECT $1,'Опубликовано',now() FROM generate_series(1,21) RETURNING id`, mustID(t, modID(t, writer, "writer")))
	if err != nil {
		t.Fatal(err)
	}
	paths := make([]string, 0, 21)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, fmt.Sprintf("/posts/%d/report", id))
	}
	if err := rows.Err(); err != nil || len(paths) != 21 {
		t.Fatal(err, len(paths))
	}
	for _, path := range paths[:20] {
		reader.expect("POST", path, reportSpam, 202)
	}
	reader.expect("POST", paths[0], reportSpam, 202)
	req, err := http.NewRequestWithContext(t.Context(), "POST", reader.url+"/api/v1"+paths[20], strings.NewReader(reportSpam))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://example.test")
	req.Header.Set("X-CSRF-Token", reader.csrf)
	resp, err := reader.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	retry, err := strconv.Atoi(resp.Header.Get("Retry-After"))
	if err != nil || resp.StatusCode != 429 || retry < 3500 || retry > 3600 {
		t.Fatal("invalid quota response", resp.StatusCode, retry, err)
	}
	if _, err := writer.pool.Exec(t.Context(), "UPDATE moderation_reports SET created_at=now()-interval '1 hour'"); err != nil {
		t.Fatal(err)
	}
	reader.expect("POST", paths[20], reportSpam, 202)
	_, err = writer.pool.Exec(t.Context(), "UPDATE rate_limits SET hits=60")
	if err != nil {
		t.Fatal(err)
	}
	reader.expect("POST", paths[0], reportSpam, 429)
}

func TestIntegrationModerationHiddenContent(t *testing.T) {
	writer := publicationHarness(t)
	reader := modUser(t, writer, "reader", false)
	admin := modUser(t, writer, "admin", true)
	tier := testTier(t, writer.expect("POST", "/me/tiers", `{"name":"Подписка","description":"","priceKopecks":15000}`, 201))
	fixtureSubscription(t, reader, tier.ID)
	p := modPost(t, writer, "null")
	path := "/posts/" + p.ID
	studio := "/me/posts/" + p.ID
	adminPost := "/admin/posts/" + p.ID
	file := uploadFile(t, writer, p.ID, "attachment", "sample.txt", []byte("protected file"), true, 201)
	comment := modComment(t, reader, path, "Скрываемый комментарий")
	commentPath := path + "/comments/" + comment.ID
	adminComment := "/admin/comments/" + comment.ID
	writer.expect("POST", commentPath+"/report", reportSpam, 202)
	commentReport := modReportID(t, admin, "comment", comment.ID)
	reader.expect("POST", path+"/report", reportSpam, 202)
	postReport := modReportID(t, admin, "post", p.ID)
	modCode(t, admin.expect("POST", adminPost+"/hide", modLinked(commentReport), 409), "report_target_mismatch")
	reader.expect("GET", path, "", 200)
	admin.expect("POST", adminComment+"/hide", modLinked(commentReport), 200)
	d := discussionResult(t, reader.expect("GET", path+"/discussion", "", 200))
	if d.Summary.CommentCount != 0 || len(d.Comments) != 0 {
		t.Fatal("hidden comment included in discussion", d)
	}
	reader.expect("DELETE", commentPath, "", 404)
	writer.expect("POST", commentPath+"/report", reportSpam, 404)
	if raw := admin.expect("GET", adminComment, "", 200); !strings.Contains(raw, "Скрываемый комментарий") || !strings.Contains(raw, `"state":"hidden"`) {
		t.Fatal(raw)
	}
	admin.expect("POST", adminComment+"/restore", actionReason, 200)
	if d = discussionResult(t, reader.expect("GET", path+"/discussion", "", 200)); d.Summary.CommentCount != 1 {
		t.Fatal(d)
	}

	if raw := reader.expect("GET", "/me/feed", "", 200); !strings.Contains(raw, `"id":"`+p.ID+`"`) {
		t.Fatal("visible post is absent from the test feed", raw)
	}
	admin.expect("POST", adminPost+"/hide", modLinked(postReport), 200)
	modCode(t, admin.expect("POST", adminPost+"/hide", actionReason, 409), "already_hidden")
	for _, request := range []struct{ method, path, body string }{
		{"GET", path, ""}, {"GET", path + "/discussion", ""}, {"PUT", path + "/like", ""},
		{"DELETE", path + "/like", ""}, {"POST", path + "/comments", `{"body":"Новый комментарий"}`},
		{"DELETE", commentPath, ""}, {"POST", path + "/report", reportSpam}, {"POST", commentPath + "/report", reportSpam},
	} {
		reader.expect(request.method, request.path, request.body, 404)
	}
	for _, request := range []struct{ method, byteRange string }{{"GET", ""}, {"HEAD", ""}, {"GET", "bytes=0-2"}} {
		mediaRequest(t, reader, request.method, file.URL, request.byteRange, 404)
	}
	mediaRequest(t, writer, "GET", file.URL, "", 404)
	mediaRequest(t, admin, "GET", file.URL, "bytes=0-2", 206)
	for _, target := range []string{"/authors/writer/posts", "/me/feed"} {
		if raw := reader.expect("GET", target, "", 200); !strings.Contains(raw, `"posts":[]`) {
			t.Fatal(raw)
		}
	}
	for _, target := range []string{studio, "/me/posts"} {
		raw := writer.expect("GET", target, "", 200)
		if !strings.Contains(raw, `"moderation":{"hidden":true}`) || strings.Contains(raw, "Проверено модератором") {
			t.Fatal(raw)
		}
	}
	for _, verb := range []string{"unpublish", "publish"} {
		writer.expect("POST", studio+"/"+verb, "", 200)
		reader.expect("GET", path, "", 404)
	}
	writer.expect("PUT", studio, postBody("null"), 200)
	reader.expect("GET", path, "", 404)
	raw := admin.expect("GET", adminPost, "", 200)
	if !strings.Contains(raw, "Секретный текст") || !strings.Contains(raw, "sample.txt") || !strings.Contains(raw, "Проверено модератором.") {
		t.Fatal(raw)
	}
	admin.expect("POST", adminPost+"/restore", actionReason, 200)
	modCode(t, admin.expect("POST", adminPost+"/restore", actionReason, 409), "not_hidden")
	reader.expect("GET", path, "", 200)

	audit := admin.expect("GET", "/admin/audit?action=content_hidden&targetType=post&targetId="+p.ID+"&actorId="+modID(t, admin, "admin")+
		"&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z", "", 200)
	if entries := modJSON[struct {
		Audit []adminAuditEntry `json:"audit"`
	}](t, audit).Audit; len(entries) != 1 || entries[0].Reason != "Проверено модератором." || entries[0].ReportID == nil {
		t.Fatal(audit)
	}
	admin.expect("GET", "/admin/audit?from=2100-01-01T00:00:00Z&to=2000-01-01T00:00:00Z", "", 422)
	admin.expect("GET", "/admin/audit?from=2026-01-01T00:00:00%2B01:00", "", 422)
	for _, sql := range []string{"UPDATE moderation_audit SET reason=reason", "DELETE FROM moderation_audit"} {
		if _, err := admin.pool.Exec(t.Context(), sql); err == nil {
			t.Fatal("rewrote audit", sql)
		}
	}
	// A hidden post can be removed by its owner without losing the report or audit.
	admin.expect("POST", adminPost+"/hide", actionReason, 200)
	writer.expect("DELETE", studio, "", 200)
	raw = admin.expect("GET", "/admin/reports/"+postReport, "", 200)
	if !strings.Contains(raw, `"state":"deleted"`) || !strings.Contains(raw, "content_hidden") {
		t.Fatal(raw)
	}
}

func TestIntegrationModerationAccountSessions(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	admin := modUser(t, h, "admin", true)
	otherAdmin := modUser(t, h, "otheradmin", true)
	id := modID(t, h, "author")
	path := "/admin/accounts/" + id
	modCode(t, h.expect("POST", path+"/block", actionReason, 403), "forbidden")
	modCode(t, admin.expect("POST", "/admin/accounts/"+modID(t, h, "admin")+"/block", actionReason, 409), "cannot_block_admin")
	modCode(t, admin.expect("POST", "/admin/accounts/"+modID(t, h, "otheradmin")+"/block", actionReason, 409), "cannot_block_admin")
	otherAdmin.expect("GET", "/admin/status", "", 200)

	h.expect("POST", "/auth/forgot-password", `{"email":"person@example.com"}`, 202)
	reset := h.mailToken("reset")
	admin.expect("POST", path+"/block", actionReason, 200)
	modCode(t, admin.expect("POST", path+"/block", actionReason, 409), "already_blocked")
	if raw := h.expect("GET", "/me", "", 200); raw != `{"user":null}` {
		t.Fatal(raw)
	}
	var sessions int
	if err := h.pool.QueryRow(t.Context(), "SELECT count(*) FROM sessions WHERE user_id=$1", mustID(t, id)).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatal(sessions, err)
	}
	// Even a session that somehow survived revocation cannot authenticate.
	guard := *h
	setTestSession(t, &guard, mustID(t, id))
	if raw := guard.expect("GET", "/me", "", 200); raw != `{"user":null}` {
		t.Fatal(raw)
	}
	_, err := h.pool.Exec(t.Context(), "DELETE FROM sessions WHERE user_id=$1", mustID(t, id))
	if err != nil {
		t.Fatal(err)
	}
	modCode(t, h.expect("POST", "/auth/login", `{"email":"person@example.com","password":"incorrect password 123"}`, 401), "credentials")
	modCode(t, h.expect("POST", "/auth/login", loginBody, 403), "account_blocked")
	for _, endpoint := range []string{"/auth/forgot-password", "/auth/resend-verification"} {
		got := h.expect("POST", endpoint, `{"email":"person@example.com"}`, 202)
		if got != h.expect("POST", endpoint, `{"email":"unknown@example.com"}`, 202) {
			t.Fatal("email response exposed the block")
		}
	}
	var mails int
	if err := h.pool.QueryRow(t.Context(), "SELECT count(*) FROM mail_outbox WHERE recipient='person@example.com'").Scan(&mails); err != nil || mails != 2 {
		t.Fatal(mails, err)
	}
	modCode(t, h.expect("POST", "/auth/register", `{"email":"new@example.com","nickname":"author","password":"original password 123"}`, 409), "nickname_exists")
	h.expect("POST", "/auth/reset-password", fmt.Sprintf(`{"token":%q,"password":"replacement password 123"}`, reset), 200)
	if raw := h.expect("GET", "/me", "", 200); raw != `{"user":null}` {
		t.Fatal(raw)
	}
	admin.expect("POST", path+"/unblock", actionReason, 200)
	modCode(t, admin.expect("POST", path+"/unblock", actionReason, 409), "not_blocked")
	if raw := h.expect("GET", "/me", "", 200); raw != `{"user":null}` {
		t.Fatal("old session came back", raw)
	}
	h.expect("POST", "/auth/login", `{"email":"person@example.com","password":"replacement password 123"}`, 200)
	h.expect("POST", "/auth/register", `{"email":"new@example.com","nickname":"pending","password":"original password 123"}`, 202)
	token := h.mailToken("verify")
	pending := "/admin/accounts/" + modID(t, h, "pending")
	admin.expect("POST", pending+"/block", actionReason, 200)
	status, raw, cookies := h.call("POST", "/auth/verify-email", fmt.Sprintf(`{"token":%q}`, token), true)
	if status != 403 || len(cookies) != 0 {
		t.Fatal("verification created a session", status)
	}
	modCode(t, raw, "account_blocked")
	var verified bool
	if err := h.pool.QueryRow(t.Context(), "SELECT email_verified FROM users WHERE nickname='pending'").Scan(&verified); err != nil || verified {
		t.Fatal(verified, err)
	}
	admin.expect("POST", pending+"/unblock", actionReason, 200)
	h.expect("POST", "/auth/verify-email", fmt.Sprintf(`{"token":%q}`, token), 200)
}

func TestIntegrationModerationAuthorBlock(t *testing.T) {
	f := billingHarness(t, true)
	reader := f.h
	f.paid(t)
	writerID := modID(t, reader, "writer")
	writer := *reader
	setTestSession(t, &writer, mustID(t, writerID))
	admin := modUser(t, reader, "admin", true)
	reader.server.files = &memoryFiles{data: make(map[string][]byte)}
	reader.server.images = &memoryImages{objects: make(map[string][]byte)}
	var avatar bytes.Buffer
	if err := png.Encode(&avatar, image.NewNRGBA(image.Rect(0, 0, 12, 6))); err != nil {
		t.Fatal(err)
	}
	if got := uploadTestProfileImage(t, &writer, avatar.Bytes(), "avatar", "image/png", true); got != 200 {
		t.Fatal(got)
	}
	reader.expect("GET", "/authors/writer/images/avatar", "", 200)
	hidden := modPost(t, &writer, "null")
	admin.expect("POST", "/admin/posts/"+hidden.ID+"/hide", actionReason, 200)
	file := uploadFile(t, &writer, f.post.ID, "attachment", "premium.txt", []byte("private"), true, 201)
	postPath := "/posts/" + f.post.ID
	comment := modComment(t, reader, postPath, "Доступный комментарий")
	if raw := reader.expect("GET", "/me/feed", "", 200); !strings.Contains(raw, `"id":"`+f.post.ID+`"`) {
		t.Fatal(raw)
	}
	// Start an already-due renewal while keeping a paid grant to demonstrate
	// that block and unblock preserve both paid_until and existing grants.
	f.due(t)
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	attempt, before := f.openCheckout(t)
	reader.expect("POST", "/authors/writer/report", reportSpam, 202)
	accountReport := modReportID(t, admin, "account", writerID)
	path := "/admin/accounts/" + writerID
	admin.expect("POST", path+"/block", modLinked(accountReport), 200)
	for _, request := range []struct{ method, path, body string }{
		{"GET", "/authors/writer", ""}, {"GET", "/authors/writer/images/avatar", ""},
		{"GET", "/authors/writer/posts", ""}, {"GET", postPath, ""}, {"GET", postPath + "/discussion", ""},
		{"PUT", postPath + "/like", ""}, {"DELETE", postPath + "/like", ""},
		{"POST", postPath + "/comments", `{"body":"Текст"}`},
		{"DELETE", postPath + "/comments/" + comment.ID, ""},
		{"POST", postPath + "/report", reportSpam},
		{"POST", postPath + "/comments/" + comment.ID + "/report", reportSpam},
		{"POST", "/authors/writer/report", reportSpam},
	} {
		reader.expect(request.method, request.path, request.body, 404)
	}
	mediaRequest(t, reader, "HEAD", file.URL, "bytes=0-2", 404)
	mediaRequest(t, admin, "HEAD", file.URL, "bytes=0-2", 200)
	mediaRequest(t, admin, "GET", file.URL, "bytes=0-2", 206)
	admin.expect("GET", path+"/images/avatar", "", 200)
	if raw := admin.expect("GET", path, "", 200); !strings.Contains(raw, `"state":"blocked"`) || !strings.Contains(raw, "Проверено модератором.") {
		t.Fatal(raw)
	}
	if raw := reader.expect("GET", "/authors?q=writer", "", 200); strings.Contains(raw, `"nickname":"writer"`) {
		t.Fatal(raw)
	}
	if raw := reader.expect("GET", "/me/feed", "", 200); !strings.Contains(raw, `"posts":[]`) {
		t.Fatal(raw)
	}
	if raw := reader.expect("GET", "/me/subscriptions", "", 200); !strings.Contains(raw, `"stoppedReason":"author_blocked"`) || !strings.Contains(raw, `"active":false`) {
		t.Fatal(raw)
	}
	paymentRaw := reader.expect("GET", "/me/payments/"+attempt.ID, "", 200)
	historyRaw := reader.expect("GET", "/me/payments", "", 200)
	wantParty := PaymentParty{Nickname: "writer", DisplayName: "Автор", TierID: new(f.low.ID), TierName: f.low.Name}
	assertPaymentParty(t, modJSON[paymentResponse](t, paymentRaw).Payment.PaymentParty, wantParty)
	assertPaymentParty(t, paymentInHistory(t, modJSON[paymentsResponse](t, historyRaw), attempt.ID).PaymentParty, wantParty)
	if strings.Contains(paymentRaw, "Проверено модератором.") || strings.Contains(historyRaw, "Проверено модератором.") {
		t.Error("payments expose a private moderation reason")
	}
	checkout := fmt.Sprintf(`{"tierId":%q,"priceKopecks":10000,"autoRenew":true}`, f.low.ID)
	modCode(t, reader.expect("POST", "/billing/checkout", checkout, 404), "tier_unavailable")
	after, err := reader.server.q.Agreement(t.Context(), store.AgreementParams{SubscriberID: before.SubscriberID, AuthorID: before.AuthorID})
	if err != nil || after.AutoRenew || after.StoppedReason != "author_blocked" || !after.PaidUntil.Time.Equal(before.PaidUntil.Time) {
		t.Fatalf("block changed paid period or left renewals on: %+v, %v", after, err)
	}
	canceled, err := reader.server.q.PaymentByID(t.Context(), attempt.ID)
	if err != nil || canceled.Status != "canceled" || canceled.FirstSentAt.Valid {
		t.Fatal(canceled.Status, canceled.FirstSentAt, err)
	}
	// Analytics and studio routes use the revoked session too.
	writer.expect("GET", "/me/posts", "", 401)
	writer.expect("GET", "/me/analytics?from=2026-01-01&to=2026-01-02", "", 401)
	admin.expect("POST", path+"/unblock", actionReason, 200)
	reader.expect("GET", "/authors/writer", "", 200)
	reader.expect("GET", "/authors/writer/images/avatar", "", 200)
	reader.expect("GET", "/posts/"+hidden.ID, "", 404)
	if p := postResult(t, reader.expect("GET", postPath, "", 200)); !p.CanRead {
		t.Fatal("paid access after unblock was lost")
	}
	if raw := reader.expect("GET", "/me/subscriptions", "", 200); !strings.Contains(raw, `"stoppedReason":"author_blocked"`) ||
		!strings.Contains(raw, `"autoRenew":false`) || !strings.Contains(raw, `"active":true`) {
		t.Fatal(raw)
	}
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	if found, err := f.svc.ProcessOne(t.Context()); found || err != nil || f.provider.count() != 1 {
		t.Fatal("unblock caused a payment", found, err)
	}
	// The test agreement is already due. An explicit checkout can choose fresh consent.
	reader.expect("POST", "/billing/checkout", checkout, 202)
}

func TestIntegrationModerationSubscriberBlock(t *testing.T) {
	f := billingHarness(t, true)
	f.paid(t)
	f.due(t)
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	reader := f.h
	attempt, before := f.openCheckout(t)
	path := "/posts/" + f.post.ID
	admin := modUser(t, reader, "admin", true)
	writer := *reader
	setTestSession(t, &writer, before.AuthorID)
	comment := modComment(t, reader, path, "Комментарий подписчика")
	reader.expect("PUT", path+"/like", "", 200)
	if d := discussionResult(t, writer.expect("GET", path+"/discussion", "", 200)); d.Summary.CommentCount != 1 || d.Summary.LikeCount != 1 {
		t.Fatal(d)
	}
	block := "/admin/accounts/" + strconv.FormatInt(before.SubscriberID, 10)
	admin.expect("POST", block+"/block", actionReason, 200)
	reader.expect("GET", "/me/subscriptions", "", 401)
	reader.expect("POST", path+"/comments", `{"body":"Запрещено"}`, 401)
	if d := discussionResult(t, writer.expect("GET", path+"/discussion", "", 200)); d.Summary.CommentCount != 0 || d.Summary.LikeCount != 0 {
		t.Fatal(d)
	}
	writer.expect("POST", path+"/comments/"+comment.ID+"/report", reportSpam, 404)
	if raw := admin.expect("GET", "/admin/comments/"+comment.ID, "", 200); !strings.Contains(raw, `"state":"blocked"`) {
		t.Fatal(raw)
	}
	admin.expect("POST", block+"/unblock", actionReason, 200)
	if d := discussionResult(t, writer.expect("GET", path+"/discussion", "", 200)); d.Summary.CommentCount != 1 || d.Summary.LikeCount != 1 {
		t.Fatal(d)
	}
	after, err := reader.server.q.Agreement(t.Context(), store.AgreementParams{SubscriberID: before.SubscriberID, AuthorID: before.AuthorID})
	if err != nil || after.AutoRenew || after.StoppedReason != "account_blocked" || !after.PaidUntil.Time.Equal(before.PaidUntil.Time) {
		t.Fatal(after, err)
	}
	payment, err := reader.server.q.PaymentByID(t.Context(), attempt.ID)
	if err != nil || payment.Status != "canceled" {
		t.Fatal(payment.Status, err)
	}
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	if found, err := f.svc.ProcessOne(t.Context()); found || err != nil || f.provider.count() != 1 {
		t.Fatal("unblock caused a payment", found, err)
	}
}

func modWebhook(t *testing.T, h *harness, id string) {
	t.Helper()
	body := fmt.Sprintf(`{"type":"notification","event":"payment.succeeded","object":{"id":%q,"amount":{"value":"0.01"}}}`, id)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, h.url+"/api/v1/billing/yookassa/webhook", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != 200 {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("webhook failed: %d %s", resp.StatusCode, raw)
	}
}

func TestIntegrationModerationPaymentReview(t *testing.T) {
	for _, blockTarget := range []string{"writer", "reader"} {
		t.Run(blockTarget, func(t *testing.T) {
			f := billingHarness(t, true)
			reader := f.h
			admin := modUser(t, reader, "admin", true)
			f.process(t)
			path := "/admin/accounts/" + modID(t, reader, blockTarget)
			admin.expect("POST", path+"/block", actionReason, 200)
			pending, err := reader.server.q.PaymentByID(t.Context(), f.payment.ID)
			if err != nil || pending.Status != "pending" || !pending.ModerationHold {
				t.Fatal(pending.Status, pending.ModerationHold, err)
			}
			if blockTarget == "reader" {
				// The hold survives unblocking before the provider notification.
				admin.expect("POST", path+"/unblock", actionReason, 200)
			}
			f.provider.succeed(f.payment.ID)
			modWebhook(t, reader, pending.ProviderID)
			p, err := reader.server.q.PaymentByID(t.Context(), f.payment.ID)
			if err != nil || p.Status != "review" || p.ProviderID != pending.ProviderID || !p.CompletedAt.Valid ||
				p.PeriodStart.Valid || p.PeriodEnd.Valid || p.FailureCode != "moderation_payment_captured" {
				t.Fatal(p.Status, p.CompletedAt, p.FailureCode, err)
			}
			if blockTarget == "writer" {
				reader.expect("GET", "/posts/"+f.post.ID, "", 404)
				admin.expect("POST", path+"/unblock", actionReason, 200)
			} else {
				setTestSession(t, reader, mustID(t, modID(t, reader, "reader")))
			}
			modWebhook(t, reader, pending.ProviderID)
			again, err := reader.server.q.PaymentByID(t.Context(), f.payment.ID)
			if err != nil || again.Status != "review" || !again.CompletedAt.Time.Equal(p.CompletedAt.Time) {
				t.Fatal(again.Status, again.CompletedAt, err)
			}
			assertPaymentEvent(t, reader, mustID(t, modID(t, reader, "reader")), p.ID, "review", "moderation_payment_captured", false)
			if postResult(t, reader.expect("GET", "/posts/"+f.post.ID, "", 200)).CanRead {
				t.Fatal("review granted access")
			}
			var grants int
			if err := reader.pool.QueryRow(t.Context(), "SELECT count(*) FROM subscriptions").Scan(&grants); err != nil || grants != 0 {
				t.Fatal(grants, err)
			}
			raw := reader.expect("GET", "/me/payments/"+f.payment.ID, "", 200)
			payment := modJSON[struct {
				Payment Payment `json:"payment"`
			}](t, raw).Payment
			if payment.Status != "review" || payment.ConfirmationURL != "" {
				t.Fatal(raw)
			}
		})
	}
}

func TestIntegrationModerationConcurrentActions(t *testing.T) {
	writer := publicationHarness(t)
	reader := modUser(t, writer, "reader", false)
	admin := modUser(t, writer, "admin", true)
	post := modPost(t, writer, "null")
	postPath := "/admin/posts/" + post.ID
	reader.expect("POST", "/authors/writer/report", reportSpam, 202)
	writerID := modID(t, writer, "writer")
	report := modReportID(t, admin, "account", writerID)
	accountPath := "/admin/accounts/" + writerID
	concurrent := func(url1, body1, url2, body2 string) (int, int) {
		var a, b int
		var wg sync.WaitGroup
		start := make(chan struct{})
		wg.Go(func() { <-start; a, _, _ = admin.call("POST", url1, body1, true) })
		wg.Go(func() { <-start; b, _, _ = admin.call("POST", url2, body2, true) })
		close(start)
		wg.Wait()
		return a, b
	}
	a, b := concurrent(postPath+"/hide", actionReason, postPath+"/hide", actionReason)
	if min(a, b) != 200 || max(a, b) != 409 {
		t.Fatal("concurrent hide", a, b)
	}
	a, b = concurrent(accountPath+"/block", modLinked(report), "/admin/reports/"+report+"/dismiss", actionReason)
	if a == 409 && b == 200 {
		// The link lost the race. The entire block, including revocation, rolled back.
		writer.expect("GET", "/me/posts", "", 200)
		admin.expect("POST", accountPath+"/block", actionReason, 200)
	} else if a != 200 || b != 409 {
		t.Fatal("concurrent block/close", a, b)
	}
	raw := admin.expect("GET", "/admin/audit", "", 200)
	if entries := modJSON[struct {
		Audit []adminAuditEntry `json:"audit"`
	}](t, raw).Audit; len(entries) != 3 {
		t.Fatal(raw)
	}
	if raw := writer.expect("GET", "/me", "", 200); raw != `{"user":null}` {
		t.Fatal(raw)
	}
}

func TestIntegrationModerationUnknownPaymentIsNeverResent(t *testing.T) {
	f := billingHarness(t, true)
	f.provider.loseResponse = true
	f.process(t)
	admin := modUser(t, f.h, "admin", true)
	path := "/admin/accounts/" + modID(t, f.h, "writer")
	admin.expect("POST", path+"/block", actionReason, 200)
	// Unblocking before the retry window must not undo the hold.
	admin.expect("POST", path+"/unblock", actionReason, 200)
	_, err := f.h.pool.Exec(t.Context(), "UPDATE payments SET available_at=now() WHERE id=$1", f.payment.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.process(t)
	p, err := f.h.server.q.PaymentByID(t.Context(), f.payment.ID)
	if err != nil || p.Status != "review" || p.ProviderID != "" || p.FailureCode != "moderation_unknown_result" || f.provider.calls() != 1 {
		t.Fatal(p.Status, p.FailureCode, f.provider.calls(), err)
	}
	readerID := mustID(t, modID(t, f.h, "reader"))
	assertPaymentEvent(t, f.h, readerID, p.ID, "review", "moderation_unknown_result", false)
	f.provider.succeed(f.payment.ID)
	modWebhook(t, f.h, "remote-"+f.payment.ID)
	p, err = f.h.server.q.PaymentByID(t.Context(), f.payment.ID)
	if err != nil || p.Status != "review" || p.FailureCode != "moderation_payment_captured" || !p.CompletedAt.Valid {
		t.Fatal(p.Status, p.FailureCode, err)
	}
	assertPaymentEvent(t, f.h, readerID, p.ID, "review", "moderation_payment_captured", false)
}

func TestIntegrationModerationConcurrentBlockAndCheckout(t *testing.T) {
	f := billingHarness(t, true)
	admin := modUser(t, f.h, "admin", true)
	another := modUser(t, f.h, "another", false)
	author := modID(t, f.h, "writer")
	checkout := fmt.Sprintf(`{"tierId":%q,"priceKopecks":10000,"autoRenew":true}`, f.low.ID)
	var checkoutStatus, blockStatus int
	var wg sync.WaitGroup
	start := make(chan struct{})
	wg.Go(func() {
		<-start
		checkoutStatus, _, _ = another.call("POST", "/billing/checkout", checkout, true)
	})
	wg.Go(func() {
		<-start
		blockStatus, _, _ = admin.call("POST", "/admin/accounts/"+author+"/block", actionReason, true)
	})
	close(start)
	wg.Wait()
	if blockStatus != 200 || (checkoutStatus != 202 && checkoutStatus != 404) {
		t.Fatal("concurrent block/checkout", blockStatus, checkoutStatus)
	}
	var queued, renewing int
	err := f.h.pool.QueryRow(t.Context(), `SELECT
		(SELECT count(*) FROM payments WHERE status IN ('queued','pending')),
		(SELECT count(*) FROM billing_agreements WHERE auto_renew)`).Scan(&queued, &renewing)
	if err != nil || queued != 0 || renewing != 0 {
		t.Fatal("block missed queued attempts", queued, renewing, err)
	}
	if found, err := f.svc.ProcessOne(t.Context()); found || err != nil || f.provider.calls() != 0 {
		t.Fatal("the worker sent a payment", found, err)
	}
}
