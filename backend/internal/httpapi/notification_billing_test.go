package httpapi

import (
	"fmt"
	"testing"
	"time"

	"etheyl.local/backend/internal/notifications"
)

func assertPaymentEvent(t *testing.T, h *harness, user int64, id, status, code string, renewal bool) {
	t.Helper()
	kind := notifications.PaymentSucceeded
	params := fmt.Sprintf(`{"paymentId":%q,"renewal":%t}`, id, renewal)
	switch status {
	case "canceled":
		kind = notifications.PaymentFailed
	case "review":
		kind = notifications.PaymentReview
	}
	if code != "" {
		params = fmt.Sprintf(`{"paymentId":%q,"renewal":%t,"failureCode":%q}`, id, renewal, code)
	}
	assertEvent(t, h, user, kind, "", fmt.Sprintf("payment:%s:%s", id, status), 1, params)
}

func TestIntegrationNotificationPaymentAndSubscriptionEvents(t *testing.T) {
	f := billingHarness(t, true)
	h := f.h
	reader := mustID(t, modID(t, h, "reader"))
	writer := mustID(t, modID(t, h, "writer"))
	assertNoEvent(t, h, reader, notifications.PaymentSucceeded, notifications.PaymentFailed, notifications.PaymentReview)
	f.process(t)
	assertNoEvent(t, h, reader, notifications.PaymentSucceeded, notifications.PaymentFailed, notifications.PaymentReview)
	f.provider.succeed(f.payment.ID)
	for range 2 {
		modWebhook(t, h, "remote-"+f.payment.ID)
	}
	assertPaymentEvent(t, h, reader, f.payment.ID, "succeeded", "", false)
	assertNoEvent(t, h, writer, notifications.PaymentSucceeded)
	assertNoEvent(t, h, reader, notifications.NewSubscription)
	assertEvent(t, h, writer, notifications.NewSubscription, "new_subscription:"+f.low.ID, "", 1,
		fmt.Sprintf(`{"tierId":%s}`, f.low.ID))

	h.expect("PUT", "/me/subscriptions/"+f.payment.AgreementID+"/tier",
		fmt.Sprintf(`{"tierId":%q,"priceKopecks":30000}`, f.high.ID), 200)
	assertNoEvent(t, h, reader, notifications.SubscriptionStopped)
	f.due(t)
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	f.process(t)
	renewal := accountQuery[string](t, h, "SELECT id FROM payments WHERE renewal")
	assertPaymentEvent(t, h, reader, renewal, "succeeded", "", true)
	assertEvent(t, h, writer, notifications.NewSubscription, "new_subscription:"+f.low.ID, "", 1,
		fmt.Sprintf(`{"tierId":%s}`, f.low.ID))
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE type='new_subscription'"); n != 1 {
		t.Fatalf("после продления автор получил %d записей", n)
	}

	h.expect("POST", "/me/subscriptions/"+f.payment.AgreementID+"/cancel", "", 200)
	drainNotificationJobs(t, h)
	assertNoEvent(t, h, reader, notifications.SubscriptionStopped)
}

func TestIntegrationNotificationSystemStops(t *testing.T) {
	for _, code := range []string{notifications.AuthorBlocked, notifications.AuthorDeleted} {
		t.Run(code, func(t *testing.T) {
			h := setup(t)
			h.registerAndVerify()
			author := mustID(t, modID(t, h, "author"))
			h.expect("PUT", "/me/profile", `{"nickname":"author","displayName":"Автор","description":""}`, 200)
			tier := testTier(t, h.expect("POST", "/me/tiers", `{"name":"Читатель","description":"","priceKopecks":10000}`, 201))
			admin := modUser(t, h, "admin", true)
			recipients := make(map[string]int64)
			agreements := make(map[string]int64)
			for _, nick := range []string{"renewing", "stopped", "blocked"} {
				_, id := notificationUser(t, h, nick)
				recipients[nick] = id
				agreements[nick] = accountPaidSubscription(t, h, id, author, mustID(t, tier.ID), "paid-"+nick)
			}
			accountExec(t, h, "UPDATE billing_agreements SET auto_renew=false,stopped_reason='canceled' WHERE id=$1", agreements["stopped"])
			admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/block", recipients["blocked"]), actionReason, 200)
			drainNotificationJobs(t, h)
			assertNoEvent(t, h, recipients["blocked"], notifications.SubscriptionStopped)
			assertNoEvent(t, h, author, notifications.SubscriptionStopped)
			accountExec(t, h, `INSERT INTO payments(id,agreement_id,tier_id,amount_kopecks,renewal,save_method,request_body)
				VALUES('queued-renewal',$1,$2,10000,true,false,'{}')`, agreements["renewing"], mustID(t, tier.ID))
			if code == notifications.AuthorBlocked {
				admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/block", author), actionReason, 200)
			} else {
				h.expect("DELETE", "/me", deleteAccount, 200)
			}
			assertPaymentEvent(t, h, recipients["renewing"], "queued-renewal", "canceled", code, true)
			assertNoEvent(t, h, recipients["renewing"], notifications.SubscriptionStopped)
			drainNotificationJobs(t, h)
			assertEvent(t, h, recipients["renewing"], notifications.SubscriptionStopped, "",
				fmt.Sprintf("sub_stopped:%d:%s", agreements["renewing"], code), 1,
				fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"code":%q}`, agreements["renewing"], author, code))
			assertNoEvent(t, h, recipients["stopped"], notifications.SubscriptionStopped, notifications.PaymentFailed)
			assertNoEvent(t, h, recipients["blocked"], notifications.SubscriptionStopped, notifications.PaymentFailed)
		})
	}
}

func TestIntegrationNotificationExpiringEvents(t *testing.T) {
	f := billingHarness(t, true)
	h := f.h
	f.paid(t)
	reader := mustID(t, modID(t, h, "reader"))
	author := mustID(t, modID(t, h, "writer"))
	agreement := mustID(t, f.payment.AgreementID)
	addAgreement := func(nick string, renew bool, interval string) int64 {
		t.Helper()
		_, user := notificationUser(t, h, nick)
		id := accountPaidSubscription(t, h, user, author, mustID(t, f.low.ID), "paid-"+nick)
		accountExec(t, h, `WITH changed AS (UPDATE billing_agreements SET paid_until=now()+$2::interval,auto_renew=$3
			WHERE id=$1 RETURNING subscriber_id,author_id,paid_until)
			UPDATE subscriptions s SET expires_at=changed.paid_until FROM changed
			WHERE s.subscriber_id=changed.subscriber_id AND s.author_id=changed.author_id`, id, interval, renew)
		return user
	}
	outside := addAgreement("toolate", false, "72 hours 1 minute")
	auto := addAgreement("auto", true, "2 days")
	active := addAgreement("active", false, "71 hours 59 minutes")
	accountExec(t, h, `WITH changed AS (UPDATE billing_agreements SET paid_until=now()+interval '2 days',auto_renew=false
		WHERE id=$1 RETURNING subscriber_id,author_id,paid_until)
		UPDATE subscriptions s SET expires_at=changed.paid_until FROM changed
		WHERE s.subscriber_id=changed.subscriber_id AND s.author_id=changed.author_id`, agreement)
	admin := modUser(t, h, "admin", true)
	other, otherAuthor := notificationUser(t, h, "otherauthor")
	other.expect("PUT", "/me/profile", `{"nickname":"otherauthor","displayName":"Автор","description":""}`, 200)
	tier := testTier(t, other.expect("POST", "/me/tiers", `{"name":"Читатель","description":"","priceKopecks":10000}`, 201))
	_, paused := notificationUser(t, h, "paused")
	pausedAgreement := accountPaidSubscription(t, h, paused, otherAuthor, mustID(t, tier.ID), "paid-paused")
	admin.expect("POST", fmt.Sprintf("/admin/accounts/%d/block", otherAuthor), actionReason, 200)
	accountExec(t, h, `WITH changed AS (UPDATE billing_agreements SET paid_until=now()+interval '2 days'
		WHERE id=$1 RETURNING subscriber_id,author_id,paid_until)
		UPDATE subscriptions s SET expires_at=changed.paid_until FROM changed
		WHERE s.subscriber_id=changed.subscriber_id AND s.author_id=changed.author_id`, pausedAgreement)
	until := accountQuery[time.Time](t, h, "SELECT paid_until FROM billing_agreements WHERE id=$1", agreement).UTC()
	if err := h.server.q.EnqueueDailyNotificationReminders(t.Context()); err != nil {
		t.Fatal(err)
	}
	drainNotificationJobs(t, h)
	key := fmt.Sprintf("expiring:%d:%s", agreement, until.Format(time.DateOnly))
	params := fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"paidUntil":%q}`, agreement, author, until.Format(time.RFC3339Nano))
	assertEvent(t, h, reader, notifications.SubscriptionExpiring, "", key, 1, params)
	assertNoEvent(t, h, outside, notifications.SubscriptionExpiring)
	assertNoEvent(t, h, auto, notifications.SubscriptionExpiring)
	assertNoEvent(t, h, paused, notifications.SubscriptionExpiring)
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE user_id=$1 AND type='subscription_expiring'", active); n != 1 {
		t.Fatalf("подписка внутри порога: %d уведомлений", n)
	}
	accountExec(t, h, `UPDATE notification_jobs SET cursor=0,cursor_time=NULL,status='pending' WHERE kind='subscription_expiring'`)
	drainNotificationJobs(t, h)
	assertEvent(t, h, reader, notifications.SubscriptionExpiring, "", key, 1, params)
	readKey := fmt.Sprintf("expiring:%d:2000-01-01", agreement)
	prior := notice(reader, notifications.SubscriptionExpiring, params)
	prior.DedupeKey = readKey
	notificationEmit(t, h, prior)
	accountExec(t, h, "UPDATE notifications SET read_at=now() WHERE user_id=$1 AND dedupe_key=$2", reader, readKey)
	accountExec(t, h, "UPDATE billing_agreements SET auto_renew=true WHERE id=$1", agreement)
	f.due(t)
	if err := f.svc.Schedule(t.Context()); err != nil {
		t.Fatal(err)
	}
	f.process(t)
	if n := accountQuery[int](t, h, "SELECT count(*) FROM notifications WHERE user_id=$1 AND type='subscription_expiring' AND read_at IS NULL", reader); n != 0 {
		t.Fatalf("после продления осталось %d непрочитанных напоминаний", n)
	}
	assertEvent(t, h, reader, notifications.SubscriptionExpiring, "", readKey, 1, params)
}
