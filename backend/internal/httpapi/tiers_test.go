package httpapi

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func tierBody(name string, price int64) string {
	return fmt.Sprintf(`{"name":%q,"description":"","priceKopecks":%d}`, name, price)
}

func assertTierIDs(t *testing.T, body string, want ...string) {
	t.Helper()
	var response struct {
		Tiers []Tier `json:"tiers"`
	}
	if err := json.Unmarshal([]byte(body), &response); err != nil {
		t.Fatal(err)
	}
	got := make([]string, 0, len(response.Tiers))
	for _, tier := range response.Tiers {
		got = append(got, tier.ID)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("tier IDs %v, want %v", got, want)
	}
}

func TestIntegrationTierPriceConflictsAndUnarchive(t *testing.T) {
	h := publicationHarness(t)
	first := testTier(t, h.expect("POST", "/me/tiers", tierBody("Первый", 300), 201))
	second := testTier(t, h.expect("POST", "/me/tiers", tierBody("Второй", 100), 201))
	unarchive := "/me/tiers/" + first.ID + "/unarchive"
	modCode(t, h.expect("POST", "/me/tiers", tierBody("Дубликат", 300), 409), "tier_price_exists")
	modCode(t, h.expect("PUT", "/me/tiers/"+second.ID, tierBody("Второй", 300), 409), "tier_price_exists")
	h.expect("PUT", "/me/tiers/"+second.ID, tierBody("Второй+", 100), 200)

	_, err := h.pool.Exec(t.Context(), `INSERT INTO subscription_tiers(author_id,name,price_kopecks)
 SELECT user_id,'Дубликат',300 FROM creator_profiles`)
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); !ok || pgErr.Code != "23505" || pgErr.ConstraintName != "subscription_tiers_active_price_unique" {
		t.Fatalf("expected the active price index to reject a duplicate: %v", err)
	}

	h.expect("POST", "/me/tiers/"+first.ID+"/archive", "", 200)
	replacement := testTier(t, h.expect("POST", "/me/tiers", tierBody("Замена", 300), 201))
	assertTierIDs(t, h.expect("GET", "/me/tiers", "", 200), replacement.ID, first.ID, second.ID)
	assertTierIDs(t, h.expect("GET", "/authors/writer", "", 200), replacement.ID, second.ID)
	modCode(t, h.expect("POST", unarchive, "", 409), "tier_price_exists")
	h.expect("PUT", "/me/tiers/"+replacement.ID, tierBody("Замена", 200), 200)
	assertTierIDs(t, h.expect("GET", "/authors/writer", "", 200), replacement.ID, second.ID)

	for range 2 {
		got := testTier(t, h.expect("POST", unarchive, "", 200))
		if got != first {
			t.Fatalf("restored tier = %+v, want %+v", got, first)
		}
	}
	assertTierIDs(t, h.expect("GET", "/authors/writer", "", 200), first.ID, replacement.ID, second.ID)
}

func TestIntegrationUnarchiveTierLimit(t *testing.T) {
	h := publicationHarness(t)
	archived := testTier(t, h.expect("POST", "/me/tiers", tierBody("Архив", 100), 201))
	h.expect("POST", "/me/tiers/"+archived.ID+"/archive", "", 200)
	accountExec(t, h, `INSERT INTO subscription_tiers(author_id,name,price_kopecks)
 SELECT p.user_id,'Уровень '||price,price FROM creator_profiles p CROSS JOIN generate_series(200,249) AS price`)
	path := "/me/tiers/" + archived.ID + "/unarchive"
	modCode(t, h.expect("POST", path, "", 422), "tier_limit")
	modCode(t, h.expect("POST", "/me/tiers", tierBody("Лишний", 300), 422), "tier_limit")
	accountExec(t, h, `DELETE FROM subscription_tiers WHERE price_kopecks=249`)
	h.expect("POST", path, "", 200)
}

func TestIntegrationTierPriceHierarchy(t *testing.T) {
	h := publicationHarness(t)
	create := func(name string, price int64) Tier {
		t.Helper()
		return testTier(t, h.expect("POST", "/me/tiers", tierBody(name, price), 201))
	}
	publish := func(tier Tier) (Post, PostFile) {
		t.Helper()
		post := postResult(t, h.expect("POST", "/me/posts", postBody(strconv.Quote(tier.ID)), 201))
		file := uploadFile(t, h, post.ID, "attachment", "notes.txt", []byte("private file"), true, 201)
		return postResult(t, h.expect("POST", "/me/posts/"+post.ID+"/publish", "", 200)), file
	}

	high := create("Старший", 400)
	grant := create("Оплаченный архивный", 200)
	required := create("Минимальный архивный", 150)
	low := create("Начальный", 100)
	archivedPost, archivedMedia := publish(required)
	h.expect("POST", "/me/tiers/"+required.ID+"/archive", "", 200)
	h.expect("POST", "/me/tiers/"+grant.ID+"/archive", "", 200)
	equal := create("Та же цена", 200)
	equalPost, equalMedia := publish(equal)
	highPost, highMedia := publish(high)
	assertTierIDs(t, h.expect("GET", "/me/tiers", "", 200), high.ID, equal.ID, grant.ID, required.ID, low.ID)

	writerClient, writerCSRF := h.client, h.csrf
	newTestSession(t, h, "reader")
	readerClient, readerCSRF := h.client, h.csrf
	fixtureSubscription(t, h, grant.ID)
	assertAccess := func(post Post, file PostFile, allowed bool) {
		t.Helper()
		path := "/posts/" + post.ID
		got := postResult(t, h.expect("GET", path, "", 200))
		if got.CanRead != allowed || (got.BodyHTML != nil) != allowed || (len(got.Media) > 0) != allowed {
			t.Fatalf("post %s: access = %t, want %t", got.ID, got.CanRead, allowed)
		}
		status := http.StatusForbidden
		if allowed {
			status = http.StatusOK
		}
		h.expect("GET", path+"/discussion", "", status)
		mediaRequest(t, h, "GET", file.URL, "", status)
		var feed feedResponse
		if err := json.Unmarshal([]byte(h.expect("GET", "/me/feed", "", 200)), &feed); err != nil {
			t.Fatal(err)
		}
		for _, item := range feed.Posts {
			if item.ID == post.ID && item.CanRead == allowed {
				return
			}
		}
		t.Fatalf("feed did not show post %s with canRead=%t", post.ID, allowed)
	}
	assertAccess(archivedPost, archivedMedia, true)
	assertAccess(equalPost, equalMedia, true)
	assertAccess(highPost, highMedia, false)

	h.client, h.csrf = writerClient, writerCSRF
	h.expect("PUT", "/me/tiers/"+equal.ID, tierBody(equal.Name, 500), 200)
	assertTierIDs(t, h.expect("GET", "/authors/writer", "", 200), equal.ID, high.ID, low.ID)
	h.client, h.csrf = readerClient, readerCSRF
	assertAccess(equalPost, equalMedia, false)
	fixtureSubscription(t, h, low.ID)
	assertAccess(archivedPost, archivedMedia, false)

	h.client, h.csrf = writerClient, writerCSRF
	h.expect("PUT", "/me/tiers/"+low.ID, tierBody(low.Name, 175), 200)
	h.client, h.csrf = readerClient, readerCSRF
	assertAccess(archivedPost, archivedMedia, true)
	assertAccess(equalPost, equalMedia, false)
}

func TestIntegrationOwnTierStatisticsUseFrozenPrices(t *testing.T) {
	f := billingHarness(t, true)
	f.paid(t)
	h := f.h
	h.expect("POST", "/me/subscriptions/"+f.payment.AgreementID+"/cancel", "", 200)

	setTestSession(t, h, 1)
	h.expect("PUT", "/me/tiers/"+f.low.ID, tierBody(f.low.Name, 12000), 200)
	h.expect("POST", "/me/tiers/"+f.low.ID+"/archive", "", 200)
	empty := testTier(t, h.expect("POST", "/me/tiers", tierBody("Без подписок", 500), 201))

	// Multiple frozen prices, including a second paid grant on the archived tier.
	accountExec(t, h, `
WITH fixtures(nickname,tier_id,price,starts_at,expires_at,revoked_at,blocked_at,email_verified) AS (VALUES
 ('second_paid',$1::bigint,11000,now()-interval '1 day',now()+interval '1 day',NULL::timestamptz,NULL::timestamptz,true),
 ('active_paid',$2::bigint,27000,now()-interval '1 day',now()+interval '1 day',NULL,NULL,true),
 ('blocked_paid',$2,1234,now()-interval '1 day',now()+interval '1 day',NULL,now(),true),
 ('unverified_paid',$2,1234,now()-interval '1 day',now()+interval '1 day',NULL,NULL,false),
 ('future_paid',$2,1234,now()+interval '1 day',now()+interval '2 days',NULL,NULL,true),
 ('expired_paid',$2,1234,now()-interval '2 days',now()-interval '1 second',NULL,NULL,true),
 ('revoked_paid',$2,1234,now()-interval '1 day',now()+interval '1 day',now(),NULL,true)
), readers AS (
 INSERT INTO users(email,name,nickname,password_hash,email_verified,blocked_at)
 SELECT nickname||'@example.com',nickname,nickname,'unused',email_verified,blocked_at FROM fixtures
 RETURNING id,nickname
), agreements AS (
 INSERT INTO billing_agreements(subscriber_id,author_id,tier_id,price_kopecks,paid_until)
 SELECT r.id,1,f.tier_id,f.price,f.expires_at FROM readers r JOIN fixtures f USING (nickname)
 RETURNING subscriber_id,author_id,tier_id
)
INSERT INTO subscriptions(subscriber_id,author_id,tier_id,starts_at,expires_at,revoked_at)
SELECT a.subscriber_id,a.author_id,a.tier_id,f.starts_at,f.expires_at,f.revoked_at
FROM agreements a JOIN readers r ON r.id=a.subscriber_id JOIN fixtures f USING (nickname)`, mustID(t, f.low.ID), mustID(t, f.high.ID))

	body := h.expect("GET", "/me/tiers", "", 200)
	var result struct {
		Tiers                      []OwnTier `json:"tiers"`
		TotalMonthlyRevenueKopecks int64     `json:"totalMonthlyRevenueKopecks"`
	}
	if err := json.Unmarshal([]byte(body), &result); err != nil {
		t.Fatal(err)
	}
	assertTierIDs(t, body, f.high.ID, f.low.ID, empty.ID)
	if result.TotalMonthlyRevenueKopecks != 48000 || result.Tiers[0].ActiveSubscribers != 1 ||
		result.Tiers[0].MonthlyRevenueKopecks != 27000 || !result.Tiers[1].Archived ||
		result.Tiers[1].ActiveSubscribers != 2 || result.Tiers[1].MonthlyRevenueKopecks != 21000 ||
		result.Tiers[2].ActiveSubscribers != 0 || result.Tiers[2].MonthlyRevenueKopecks != 0 {
		t.Fatalf("incorrect tier breakdown: %+v", result)
	}

	h.client = &http.Client{}
	h.expect("GET", "/me/tiers", "", 401)
	public := h.expect("GET", "/authors/writer", "", 200)
	assertTierIDs(t, public, f.high.ID, empty.ID)
	for _, field := range []string{"activeSubscribers", "monthlyRevenueKopecks", "totalMonthlyRevenueKopecks"} {
		if strings.Contains(public, strconv.Quote(field)) {
			t.Fatalf("public profile exposed %s", field)
		}
	}
}
