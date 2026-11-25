package httpapi

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"maps"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
)

type paymentResponse struct {
	Payment Payment `json:"payment"`
}

type paymentsResponse struct {
	Payments []PaymentHistory `json:"payments"`
	HasMore  bool             `json:"hasMore"`
}

func paymentInHistory(t *testing.T, history paymentsResponse, id string) PaymentHistory {
	t.Helper()
	for _, p := range history.Payments {
		if p.ID == id {
			return p
		}
	}
	t.Fatal("payment missing from history", id)
	return PaymentHistory{}
}

func assertPaymentParty(t *testing.T, got, want PaymentParty) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("payment party = %q, %q, %v, %q; want %q, %q, %v, %q",
			got.Nickname, got.DisplayName, got.TierID, got.TierName,
			want.Nickname, want.DisplayName, want.TierID, want.TierName)
	}
}

func TestIntegrationPaymentPartyCheckoutRenameAndArchive(t *testing.T) {
	f := billingHarness(t, false)
	h := f.h
	want := PaymentParty{Nickname: "writer", DisplayName: "Автор", TierID: new(f.low.ID), TierName: f.low.Name}
	assertPaymentParty(t, f.payment.PaymentParty, want)
	checkout := fmt.Sprintf(`{"tierId":%q,"priceKopecks":10000,"autoRenew":false}`, f.low.ID)
	assertReplay := func() {
		t.Helper()
		got := modJSON[paymentResponse](t, h.expect("POST", "/billing/checkout", checkout, 202)).Payment
		if got.ID != f.payment.ID || got.Status != "queued" || f.provider.calls() != 0 {
			t.Fatal("checkout did not reuse the queued payment locally")
		}
		assertPaymentParty(t, got.PaymentParty, want)
	}
	assertReplay()
	path := "/me/payments/" + f.payment.ID
	assertReads := func() {
		t.Helper()
		got := modJSON[paymentResponse](t, h.expect("GET", path, "", 200)).Payment
		assertPaymentParty(t, got.PaymentParty, want)
		history := modJSON[paymentsResponse](t, h.expect("GET", "/me/payments", "", 200))
		assertPaymentParty(t, paymentInHistory(t, history, got.ID).PaymentParty, want)
	}
	assertReads()
	writer := *h
	setTestSession(t, &writer, mustID(t, modID(t, h, "writer")))
	missing := h.expect("GET", "/me/payments/missing", "", 404)
	modCode(t, missing, "not_found")
	foreign := writer.expect("GET", path, "", 404)
	if !maps.Equal(modJSON[map[string]map[string]string](t, foreign)["error"], modJSON[map[string]map[string]string](t, missing)["error"]) {
		t.Fatal("foreign and missing payments produce different errors")
	}
	if history := modJSON[paymentsResponse](t, writer.expect("GET", "/me/payments", "", 200)); len(history.Payments) != 0 {
		t.Fatal("author can read another user's payment history")
	}
	writer.expect("PUT", "/me/tiers/"+f.low.ID, `{"name":"Новое название","description":"","priceKopecks":10000}`, 200)
	want.TierName = "Новое название"
	assertReplay()
	assertReads()
	f.paid(t)
	writer.expect("POST", "/me/tiers/"+f.low.ID+"/archive", "", 200)
	assertReads()
}

func TestIntegrationPaymentPartyAcrossStatuses(t *testing.T) {
	for _, scenario := range []struct {
		name    string
		renewal bool
	}{{"manual", false}, {"renewal", true}} {
		t.Run(scenario.name, func(t *testing.T) {
			f := billingHarness(t, true)
			h := f.h
			tier := f.low
			schedule := func() string {
				t.Helper()
				if err := f.svc.Schedule(t.Context()); err != nil {
					t.Fatal(err)
				}
				p, _ := f.openCheckout(t)
				return p.ID
			}
			id := f.payment.ID
			if scenario.renewal {
				f.paid(t)
				tier = f.high
				h.expect("PUT", "/me/subscriptions/"+f.payment.AgreementID+"/tier",
					fmt.Sprintf(`{"tierId":%q,"priceKopecks":%d}`, tier.ID, tier.PriceKopecks), 200)
				f.due(t)
				id = schedule()
				f.provider.renewalStatus = "pending"
			}
			setStatus := func(status string) {
				t.Helper()
				f.provider.setStatus(id, status)
				if err := f.svc.Webhook(t.Context(), "remote-"+id); err != nil {
					t.Fatal(err)
				}
			}
			want := PaymentParty{Nickname: "writer", DisplayName: "Автор", TierID: new(tier.ID), TierName: tier.Name}
			check := func(status string) {
				t.Helper()
				payment := modJSON[paymentResponse](t, h.expect("GET", "/me/payments/"+id, "", 200)).Payment
				history := modJSON[paymentsResponse](t, h.expect("GET", "/me/payments", "", 200))
				for _, p := range []PaymentHistory{payment.PaymentHistory, paymentInHistory(t, history, id)} {
					if p.ID != id || p.Status != status || p.Renewal != scenario.renewal {
						t.Errorf("payment %q status/renewal = %q/%t, want %q/%t", p.ID, p.Status, p.Renewal, status, scenario.renewal)
					}
					assertPaymentParty(t, p.PaymentParty, want)
				}
			}
			check("queued")
			f.process(t)
			check("pending")
			setStatus("waiting_for_capture")
			check("review")
			setStatus("succeeded")
			check("succeeded")
			if scenario.renewal {
				history := modJSON[paymentsResponse](t, h.expect("GET", "/me/payments", "", 200))
				assertPaymentParty(t, paymentInHistory(t, history, f.payment.ID).PaymentParty, f.payment.PaymentParty)
				currentTier := accountQuery[int64](t, h, "SELECT tier_id FROM subscriptions")
				if currentTier != mustID(t, tier.ID) {
					t.Fatal("successful renewal and subscription refer to different tiers")
				}
			}
			f.due(t)
			if scenario.renewal {
				id = schedule()
			} else {
				checkout := fmt.Sprintf(`{"tierId":%q,"priceKopecks":%d,"autoRenew":true}`, tier.ID, tier.PriceKopecks)
				id = modJSON[paymentResponse](t, h.expect("POST", "/billing/checkout", checkout, 202)).Payment.ID
			}
			f.process(t)
			setStatus("canceled")
			check("canceled")
		})
	}
}

func TestIntegrationPaymentAvatar(t *testing.T) {
	f := billingHarness(t, false)
	h := f.h
	path := "/me/payments/" + f.payment.ID
	read := func() Payment {
		t.Helper()
		return modJSON[paymentResponse](t, h.expect("GET", path, "", 200)).Payment
	}
	if got := read().Avatar; got != nil {
		t.Fatalf("payment avatar without an uploaded image = %+v", got)
	}

	hash := strings.Repeat("a", 64)
	accountExec(t, h, `INSERT INTO profile_images (user_id,kind,object_key,content_type,size_bytes,width,height,sha256)
		SELECT id,'avatar','profiles/writer/avatar/test','image/png',1001,32,48,$1 FROM users WHERE nickname='writer'`, hash)
	want := ImageMetadata{
		URL:         "/api/v1/authors/writer/images/avatar?v=" + hash,
		ContentType: "image/png", SizeBytes: 1001, Width: 32, Height: 48,
	}
	checkout := fmt.Sprintf(`{"tierId":%q,"priceKopecks":10000,"autoRenew":false}`, f.low.ID)
	replay := modJSON[paymentResponse](t, h.expect("POST", "/billing/checkout", checkout, 202)).Payment
	for _, p := range []Payment{read(), replay} {
		if p.ID != f.payment.ID || p.Avatar == nil || *p.Avatar != want {
			t.Errorf("payment %q avatar = %+v, want %+v for %q", p.ID, p.Avatar, want, f.payment.ID)
		}
	}

	accountExec(t, h, "UPDATE users SET blocked_at=now() WHERE nickname='writer'")
	if got := read().Avatar; got != nil {
		t.Errorf("blocked author's payment avatar = %+v, want nil", got)
	}
}

type paymentQueryCounter struct{ queries atomic.Int32 }

func (c *paymentQueryCounter) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	c.queries.Add(1)
	return ctx
}

func (*paymentQueryCounter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func TestIntegrationPaymentHistoryQueryCount(t *testing.T) {
	counter := &paymentQueryCounter{}
	f := setupBilling(t, setupWithQueryTracer(t, counter), false)
	h := f.h
	checkPage := func(count int, hasMore bool) {
		t.Helper()
		before := counter.queries.Load()
		raw := h.expect("GET", "/me/payments", "", 200)
		if queries := counter.queries.Load() - before; queries != 2 {
			t.Errorf("history used %d queries for %d payments, want 2 (session and history)", queries, count)
		}
		page := modJSON[paymentsResponse](t, raw)
		if len(page.Payments) != count || page.HasMore != hasMore {
			t.Fatalf("history has %d payments, hasMore=%t, want %d, %t", len(page.Payments), page.HasMore, count, hasMore)
		}
		for _, p := range page.Payments {
			assertPaymentParty(t, p.PaymentParty, f.payment.PaymentParty)
		}
		// The confirmation URL remains exclusive to the checkout and detail responses.
		fields := modJSON[struct {
			Payments []map[string]jsontext.Value `json:"payments"`
		}](t, raw)
		for _, p := range fields.Payments {
			if _, ok := p["confirmationUrl"]; ok {
				t.Error("history exposes confirmationUrl")
			}
		}
	}
	checkPage(1, false)
	accountExec(t, h, `INSERT INTO payments(id,agreement_id,tier_id,amount_kopecks,renewal,save_method,request_body,status,created_at,completed_at)
		SELECT 'history-'||g.n,p.agreement_id,p.tier_id,p.amount_kopecks,false,false,'{}','canceled',now()-g.n*interval '1 day',now()
		FROM payments p CROSS JOIN generate_series(1,24) g(n) WHERE p.id=$1`, f.payment.ID)
	checkPage(24, true)
}
