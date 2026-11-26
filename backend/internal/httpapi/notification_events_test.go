package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

func assertEvent(t *testing.T, h *harness, recipient int64, kind notifications.Type, group, key string, count int64, params string) store.Notification {
	t.Helper()
	var matches []store.Notification
	for _, row := range notificationRows(t, h, recipient) {
		if row.Type == string(kind) && (key == "" || row.DedupeKey.String == key) &&
			(group == "" || row.GroupKey.String == group) {
			matches = append(matches, row)
		}
	}
	if len(matches) != 1 {
		t.Fatalf("получатель %d: тип %s, ключ %q, записей %d", recipient, kind, key, len(matches))
	}
	row := matches[0]
	if row.GroupKey.String != group || row.DedupeKey.String != key || row.Count != count ||
		!reflect.DeepEqual(modJSON[map[string]any](t, string(row.Params)), modJSON[map[string]any](t, params)) {
		t.Fatalf("неожиданное уведомление: %+v, params=%s", row, row.Params)
	}
	return row
}

func assertNoEvent(t *testing.T, h *harness, recipient int64, kinds ...notifications.Type) {
	t.Helper()
	for _, row := range notificationRows(t, h, recipient) {
		for _, kind := range kinds {
			if row.Type == string(kind) {
				t.Fatalf("получатель %d: лишнее уведомление %s", recipient, kind)
			}
		}
	}
}

func drainNotificationJobs(t *testing.T, h *harness) {
	t.Helper()
	for range 100 {
		found, err := h.server.notices.ProcessJobBatch(t.Context(), h.pool)
		if err != nil {
			t.Fatal(err)
		}
		if !found {
			return
		}
	}
	t.Fatal("очередь уведомлений не опустела")
}

func TestIntegrationNotificationPublicationEvents(t *testing.T) {
	writer := publicationHarness(t)
	author := mustID(t, modID(t, writer, "writer"))
	low := testTier(t, writer.expect("POST", "/me/tiers", `{"name":"Читатель","description":"","priceKopecks":10000}`, 201))
	high := testTier(t, writer.expect("POST", "/me/tiers", `{"name":"Друг","description":"","priceKopecks":20000}`, 201))
	_, lowID := notificationUser(t, writer, "low")
	_, highID := notificationUser(t, writer, "high")
	disabled, disabledID := notificationUser(t, writer, "disabled")
	_, expiredID := notificationUser(t, writer, "expired")
	_, blockedID := notificationUser(t, writer, "blocked")
	_, outsider := notificationUser(t, writer, "outsider")
	disabled.expect("PUT", preferencesPath, `{"categories":[{"category":"content","enabled":false}]}`, 200)
	for _, u := range []int64{highID, disabledID, blockedID, expiredID, lowID} {
		tierID := high.ID
		if u == lowID {
			tierID = low.ID
		}
		accountExec(t, writer, `INSERT INTO subscriptions(subscriber_id,author_id,tier_id,starts_at,expires_at)
			VALUES ($1,$2,$3,now()-interval '2 days',now()+interval '2 days')`, u, author, mustID(t, tierID))
	}
	accountExec(t, writer, "UPDATE subscriptions SET expires_at=now()-interval '1 day' WHERE subscriber_id=$1", expiredID)
	accountExec(t, writer, "UPDATE users SET blocked_at=now() WHERE id=$1", blockedID)

	restricted := modPost(t, writer, strconv.Quote(high.ID))
	group := fmt.Sprintf("new_posts:%d", author)
	drainNotificationJobs(t, writer)
	assertEvent(t, writer, highID, notifications.NewPosts, group, "", 1,
		fmt.Sprintf(`{"authorId":%d,"postIds":[%s]}`, author, restricted.ID))
	assertNoEvent(t, writer, lowID, notifications.NewPosts)
	public := modPost(t, writer, "null")
	quick := modPost(t, writer, "null")
	writer.expect("POST", "/me/posts/"+quick.ID+"/unpublish", "", 200)
	secondQuick := modPost(t, writer, "null")
	writer.expect("POST", "/me/posts/"+secondQuick.ID+"/unpublish", "", 200)
	writer.expect("POST", "/me/posts/"+secondQuick.ID+"/publish", "", 200)
	drainNotificationJobs(t, writer)
	writer.expect("POST", "/me/posts/"+restricted.ID+"/unpublish", "", 200)
	writer.expect("POST", "/me/posts/"+restricted.ID+"/publish", "", 200)
	writer.expect("POST", "/me/posts/"+public.ID+"/publish", "", 200)
	drainNotificationJobs(t, writer)
	assertEvent(t, writer, highID, notifications.NewPosts, group, "", 2,
		fmt.Sprintf(`{"authorId":%d,"postIds":[%s,%s]}`, author, public.ID, restricted.ID))
	assertEvent(t, writer, lowID, notifications.NewPosts, group, "", 1,
		fmt.Sprintf(`{"authorId":%d,"postIds":[%s]}`, author, public.ID))
	for _, u := range []int64{author, expiredID, disabledID, blockedID, outsider} {
		assertNoEvent(t, writer, u, notifications.NewPosts)
	}
	writer.expect("DELETE", "/me/posts/"+public.ID, "", 200)
	if raw := modJSON[struct {
		Notifications []notifications.Notification `json:"notifications"`
	}](t, withTestUser(t, writer, lowID).expect("GET", notificationPath, "", 200)); len(raw.Notifications) != 1 || raw.Notifications[0].Available {
		t.Fatal("удалённый пост остался доступным", raw)
	}
	admin := modUser(t, writer, "admin", true)
	hidden := modPost(t, writer, "null")
	admin.expect("POST", "/admin/posts/"+hidden.ID+"/hide", actionReason, 200)
	drainNotificationJobs(t, writer)
	modPost(t, writer, "null")
	admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/block", author), actionReason, 200)
	drainNotificationJobs(t, writer)
	assertEvent(t, writer, highID, notifications.NewPosts, group, "", 2,
		fmt.Sprintf(`{"authorId":%d,"postIds":[%s,%s]}`, author, public.ID, restricted.ID))
}

func withTestUser(t *testing.T, h *harness, user int64) *harness {
	t.Helper()
	client := *h
	setTestSession(t, &client, user)
	return &client
}

func TestIntegrationNotificationInteractionEvents(t *testing.T) {
	writer := publicationHarness(t)
	author := mustID(t, modID(t, writer, "writer"))
	reader, recipient := notificationUser(t, writer, "reader")
	post := modPost(t, writer, "null")
	path := "/posts/" + post.ID
	writer.expect("PUT", path+"/like", "", 200)
	modComment(t, writer, path, "Собственный комментарий")
	assertNoEvent(t, writer, author, notifications.PostLikes, notifications.PostComments)
	reader.expect("PUT", path+"/like", "", 200)
	reader.expect("PUT", path+"/like", "", 200)
	reader.expect("DELETE", path+"/like", "", 200)
	reader.expect("PUT", path+"/like", "", 200)
	params := fmt.Sprintf(`{"postId":%s}`, post.ID)
	assertEvent(t, writer, author, notifications.PostLikes, "post_likes:"+post.ID, "", 1, params)
	comment := modComment(t, reader, path, "Частный текст для проверки параметров")
	modComment(t, reader, path, "Другой комментарий")
	reader.expect("DELETE", path+"/comments/"+comment.ID, "", 200)
	assertEvent(t, writer, author, notifications.PostComments, "post_comments:"+post.ID, "", 2, params)
	assertNoEvent(t, writer, recipient, notifications.PostLikes, notifications.PostComments)

	// A deferred failure after Emit must roll back the comment and its group increment.
	accountExec(t, writer, `CREATE FUNCTION test_rollback_notification_event() RETURNS trigger LANGUAGE plpgsql
		AS $$ BEGIN RAISE EXCEPTION 'injected failure before commit'; END; $$`)
	t.Cleanup(func() { dropTestNotificationFunction(t, writer, "test_rollback_notification_event") })
	accountExec(t, writer, `CREATE CONSTRAINT TRIGGER test_rollback_notification_event AFTER INSERT ON post_comments
		DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_rollback_notification_event()`)
	reader.expect("POST", path+"/comments", `{"body":"Попытка без коммита"}`, 500)
	assertEvent(t, writer, author, notifications.PostComments, "post_comments:"+post.ID, "", 2, params)
	if n := accountQuery[int](t, writer, "SELECT count(*) FROM post_comments WHERE body='Попытка без коммита'"); n != 0 {
		t.Fatalf("после отката осталось %d комментариев", n)
	}
}

func dropTestNotificationFunction(t *testing.T, h *harness, name string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if _, err := h.pool.Exec(ctx, "DROP FUNCTION IF EXISTS "+pgx.Identifier{name}.Sanitize()+"() CASCADE"); err != nil {
		t.Error(err)
	}
}

func TestIntegrationNotificationModerationEvents(t *testing.T) {
	writer := publicationHarness(t)
	author := mustID(t, modID(t, writer, "writer"))
	commenter, commenterID := notificationUser(t, writer, "commenter")
	reporter, reporterID := notificationUser(t, writer, "reporter")
	admin := modUser(t, writer, "admin", true)
	post := modPost(t, writer, "null")
	postPath := "/posts/" + post.ID
	comment := modComment(t, commenter, postPath, "Комментарий")
	for _, target := range []struct {
		kind, id, reportPath, adminPath string
		user                            int64
	}{
		{"post", post.ID, postPath + "/report", "/admin/posts/" + post.ID, author},
		{"comment", comment.ID, postPath + "/comments/" + comment.ID + "/report", "/admin/comments/" + comment.ID, commenterID},
	} {
		reporter.expect(http.MethodPost, target.reportPath, reportSpam, 202)
		report := modReportID(t, admin, target.kind, target.id)
		admin.expect(http.MethodPost, target.adminPath+"/hide", modLinked(report), 200)
		admin.expect(http.MethodPost, target.adminPath+"/restore", actionReason, 200)
		for _, kind := range []notifications.Type{notifications.ContentHidden, notifications.ContentRestored} {
			audit := accountQuery[int64](t, writer,
				"SELECT id FROM moderation_audit WHERE action=$1 AND target_type=$2 AND target_id=$3 AND details='{}'",
				kind, target.kind, mustID(t, target.id))
			assertEvent(t, writer, target.user, kind, "", fmt.Sprintf("moderation:%d", audit), 1,
				fmt.Sprintf(`{"targetKind":%q,"targetId":%s}`, target.kind, target.id))
		}
	}
	admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/block", commenterID), actionReason, 200)
	assertNoEvent(t, writer, commenterID, notifications.AccountUnblocked)
	admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/unblock", commenterID), actionReason, 200)
	audit := accountQuery[int64](t, writer, "SELECT id FROM moderation_audit WHERE action='account_unblocked' AND target_id=$1", commenterID)
	assertEvent(t, writer, commenterID, notifications.AccountUnblocked, "", fmt.Sprintf("moderation:%d", audit), 1, "{}")
	if rows := notificationRows(t, writer, reporterID); len(rows) != 0 {
		t.Fatalf("жалобщик получил %d уведомлений", len(rows))
	}
}

func securityEventKey(t *testing.T, h *harness, user int64, kind notifications.Type) string {
	t.Helper()
	return accountQuery[string](t, h, `SELECT dedupe_key FROM notifications
		WHERE user_id=$1 AND type=$2 AND dedupe_key LIKE $3 ORDER BY id DESC LIMIT 1`, user, kind, string(kind)+":%")
}

func TestIntegrationNotificationSecurityEvents(t *testing.T) {
	h := setup(t)
	h.registerAndVerify()
	author := mustID(t, modID(t, h, "author"))
	h.expect("POST", "/me/password", changePassword, 200)
	h.expect("POST", "/me/password", changePassword, 422)
	kind := notifications.PasswordChanged
	assertEvent(t, h, author, kind, "", securityEventKey(t, h, author, kind), 1, "{}")
	kind = notifications.EmailChangeRequested
	h.expect("POST", "/me/email", emailChangeBody("first@example.com", "replacement password 456"), 202)
	key := securityEventKey(t, h, author, kind)
	assertEvent(t, h, author, kind, "", key, 1, "{}")
	h.expect("POST", "/me/email", emailChangeBody("second@example.com", "replacement password 456"), 202)
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE type=$1 AND user_id=$2 AND dedupe_key<>$3", kind, author, key); n != 1 {
		t.Fatalf("после замены запроса новых уведомлений %d", n)
	}
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE dedupe_key=$1", key); n != 0 {
		t.Fatalf("после замены запроса старых уведомлений %d", n)
	}
	h.expect("DELETE", "/me/email-change", "", 200)
	assertNoEvent(t, h, author, kind)
	h.expect("POST", "/me/email", emailChangeBody("third@example.com", "replacement password 456"), 202)
	token := emailChangeToken(t, h, "third@example.com")
	h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 200)
	h.expect("POST", "/auth/confirm-email-change", tokenBody(token), 400)
	assertNoEvent(t, h, author, kind)
	kind = notifications.EmailChanged
	assertEvent(t, h, author, kind, "", securityEventKey(t, h, author, kind), 1, "{}")
	h.expect("GET", notificationPath, "", 401)
	h.expect("POST", "/auth/forgot-password", `{"email":"third@example.com"}`, 202)
	token = h.mailToken("reset")
	body := fmt.Sprintf(`{"token":%q,"password":"another password 789"}`, token)
	h.expect("POST", "/auth/reset-password", body, 200)
	h.expect("POST", "/auth/reset-password", body, 400)
	h.expect("POST", "/auth/login", `{"email":"third@example.com","password":"another password 789"}`, 200)
	assertUnread(t, h.expect("GET", notificationPath+"/summary", "", 200), 3)
	kind = notifications.PasswordChanged
	assertEvent(t, h, author, kind, "", securityEventKey(t, h, author, kind), 1, "{}")
}

func TestIntegrationNotificationFanoutLoadAndRetry(t *testing.T) {
	h := setup(t)
	newTestSession(t, h, "writer")
	h.expect("PUT", "/me/profile", `{"nickname":"writer","displayName":"Автор","description":""}`, 200)
	author := mustID(t, modID(t, h, "writer"))
	tier := testTier(t, h.expect("POST", "/me/tiers", `{"name":"Читатель","description":"","priceKopecks":10000}`, 201))
	accountExec(t, h, `INSERT INTO users(email,nickname,name,password_hash,email_verified)
		SELECT 'load'||i||'@example.test','load-'||i,'Читатель','unused',true FROM generate_series(1,10000) i`)
	accountExec(t, h, `INSERT INTO subscriptions(subscriber_id,author_id,tier_id,starts_at,expires_at)
		SELECT id,$1,$2,now()-interval '2 days',now()+interval '2 days' FROM users WHERE id<>$1`, author, mustID(t, tier.ID))
	accountExec(t, h, "VACUUM (ANALYZE) subscriptions")
	accountExec(t, h, "ANALYZE users")
	post := postResult(t, h.expect("POST", "/me/posts", postBody(strconv.Quote(tier.ID)), 201))
	start := time.Now()
	h.expect("POST", "/me/posts/"+post.ID+"/publish", "", 200)
	publish := time.Since(start)
	if count := accountQuery[int](t, h, "SELECT count(*) FROM notifications"); count != 0 {
		t.Fatalf("пакет записан в запросе публикации: %d", count)
	}

	jobID := mustID(t, post.ID)
	accountExec(t, h, `CREATE FUNCTION test_fail_notification_batch() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF OLD.cursor>0 AND NEW.cursor>OLD.cursor THEN RAISE EXCEPTION 'injected failure'; END IF;
			RETURN NEW;
		END; $$`)
	t.Cleanup(func() { dropTestNotificationFunction(t, h, "test_fail_notification_batch") })
	accountExec(t, h, `CREATE TRIGGER test_fail_notification_batch BEFORE UPDATE ON notification_jobs
		FOR EACH ROW EXECUTE FUNCTION test_fail_notification_batch()`)
	var elapsed, maxBatch time.Duration
	advance := func(expectError bool) {
		t.Helper()
		start := time.Now()
		found, err := h.server.notices.ProcessJobBatch(t.Context(), h.pool)
		duration := time.Since(start)
		if !found || (err != nil) != expectError {
			t.Fatalf("пакет: найден=%v ошибка=%v", found, err)
		}
		if !expectError {
			elapsed += duration
			maxBatch = max(maxBatch, duration)
		}
	}
	claim := notificationTx(t, h)
	if _, err := store.New(claim).ClaimNotificationJob(t.Context()); err != nil {
		t.Fatal(err)
	}
	if found, err := h.server.notices.ProcessJobBatch(t.Context(), h.pool); found || err != nil {
		t.Fatalf("второй воркер получил занятую задачу: %v, %v", found, err)
	}
	if err := claim.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	advance(false)
	cursor := accountQuery[int64](t, h, "SELECT cursor FROM notification_jobs WHERE kind='new_posts' AND subject_id=$1", jobID)
	advance(true)
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE type='new_posts'"); n != 500 {
		t.Fatalf("после сбоя осталось %d уведомлений", n)
	}
	if n := accountQuery[int](t, h, `SELECT count(*) FROM notification_jobs WHERE subject_id=$1 AND cursor=$2
		AND attempts=1 AND status='pending' AND available_at>now() AND last_error='batch_failed'`, jobID, cursor); n != 1 {
		t.Fatal("не сохранён исходный курсор или задержка повтора")
	}
	accountExec(t, h, "UPDATE notification_jobs SET attempts=7,available_at=now() WHERE subject_id=$1", jobID)
	advance(true)
	if n := accountQuery[int](t, h, `SELECT count(*) FROM notification_jobs WHERE subject_id=$1 AND cursor=$2
		AND attempts=8 AND status='attention'`, jobID, cursor); n != 1 {
		t.Fatal("исчерпавшая попытки задача не переведена в attention")
	}
	if found, err := h.server.notices.ProcessJobBatch(t.Context(), h.pool); found || err != nil {
		t.Fatalf("воркер повторно взял задачу в attention: %v, %v", found, err)
	}
	dropTestNotificationFunction(t, h, "test_fail_notification_batch")
	accountExec(t, h, "UPDATE notification_jobs SET status='pending',attempts=0,available_at=now() WHERE kind='new_posts' AND subject_id=$1", jobID)

	for range 20 {
		advance(false)
	}
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE type='new_posts' AND count=1"); n != 10000 {
		t.Fatalf("успешных получателей после повтора %d", n)
	}
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notification_jobs WHERE status='done' AND subject_id=$1", jobID); n != 1 {
		t.Fatal("задача не завершилась")
	}

	query := accountQuery[string](t, h, `SELECT prosrc FROM pg_proc
		WHERE oid='notification_publication_recipients(bigint,bigint,integer)'::regprocedure`)
	rows, err := h.pool.Query(t.Context(), "EXPLAIN (ANALYZE, BUFFERS) "+query, jobID, cursor, 500)
	if err != nil {
		t.Fatal(err)
	}
	plan, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	planText := strings.Join(plan, "\n")
	if !strings.Contains(planText, "subscriptions_fanout") && !strings.Contains(planText, "subscriptions_pkey") {
		t.Fatalf("индекс подписчиков не использован\n%s", planText)
	}
	t.Logf("Публикация %s, 21 успешная транзакция за %s, самая длинная %s\n%s", publish, elapsed, maxBatch, planText)
}
