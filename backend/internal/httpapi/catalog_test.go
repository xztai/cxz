package httpapi

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type catalogQueryCounter struct {
	store.DBTX
	calls int
}

func (c *catalogQueryCounter) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	c.calls++
	return c.DBTX.Query(ctx, sql, args...)
}

func (c *catalogQueryCounter) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	c.calls++
	return c.DBTX.QueryRow(ctx, sql, args...)
}

func (c *catalogQueryCounter) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	c.calls++
	return c.DBTX.Exec(ctx, sql, args...)
}

func TestIntegrationCatalogQueryCount(t *testing.T) {
	h := setup(t)
	ctx := t.Context()

	const eligible = 26
	var profiles [eligible + 2]Profile
	for i := range profiles {
		nickname := fmt.Sprintf("creator-%02d", i)
		displayName := "Directory author"
		switch i {
		case 0:
			displayName = "Mixed Case 100%_ Match"
		case 1:
			displayName = "Mixed Case 100px Match"
		}
		const description = "Public creator description"
		var id int64
		err := h.pool.QueryRow(ctx, `
INSERT INTO users (email, nickname, name, password_hash, email_verified, blocked_at)
VALUES ($1, $2, $3, 'unused', $4, CASE WHEN $5::boolean THEN now() END)
RETURNING id`, nickname+"@catalog.example", nickname, displayName, i != eligible+1, i == eligible).Scan(&id)
		if err != nil {
			t.Fatalf("seed creator %d: %v", i, err)
		}
		createdAt := "2025-01-01T00:00:00Z"
		if i == 0 {
			createdAt = "2025-01-02T00:00:00Z"
		}
		_, err = h.pool.Exec(ctx, `
INSERT INTO creator_profiles (user_id, display_name, description, created_at)
VALUES ($1, $2, $3, $4::text::timestamptz)`, id, displayName, description, createdAt)
		if err != nil {
			t.Fatalf("seed creator profile %d: %v", i, err)
		}
		profiles[i] = Profile{ID: strconv.FormatInt(id, 10), Nickname: nickname, DisplayName: displayName, Description: description}
	}

	addImage := func(index int, kind, mimeType, hash string, size int64, width, height int32) *ImageMetadata {
		t.Helper()
		p := profiles[index]
		id, err := strconv.ParseInt(p.ID, 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		err = h.server.q.SaveProfileImage(ctx, store.SaveProfileImageParams{
			UserID: id, Kind: kind, ObjectKey: "catalog-private/" + p.Nickname + "/" + kind,
			ContentType: mimeType, SizeBytes: size, Width: width, Height: height, Sha256: hash,
		})
		if err != nil {
			t.Fatalf("seed creator %d %s: %v", index, kind, err)
		}
		return &ImageMetadata{
			URL:         "/api/v1/authors/" + p.Nickname + "/images/" + kind + "?v=" + hash,
			ContentType: mimeType,
			SizeBytes:   size,
			Width:       width,
			Height:      height,
		}
	}
	profiles[0].Avatar = addImage(0, "avatar", "image/png", strings.Repeat("a", 64), 1001, 32, 48)
	profiles[0].Cover = addImage(0, "cover", "image/jpeg", strings.Repeat("b", 64), 2002, 640, 480)
	profiles[25].Avatar = addImage(25, "avatar", "image/jpeg", strings.Repeat("c", 64), 3003, 96, 64)
	profiles[1].Cover = addImage(1, "cover", "image/png", strings.Repeat("d", 64), 4004, 800, 400)

	order := []int{0, 25, 1}
	for i := eligible - 2; i > 1; i-- {
		order = append(order, i)
	}
	for _, tc := range []struct {
		name    string
		query   string
		order   []int
		hasMore bool
		total   int
	}{
		{name: "full page", order: order[:24], hasMore: true, total: eligible},
		{name: "next page", query: "?offset=24", order: order[24:], total: eligible},
		{name: "offset past end", query: "?offset=50", total: eligible},
		{name: "literal case-insensitive search", query: "?q=" + url.QueryEscape("mixed CASE 100%_ mATCH"), order: []int{0}, total: 1},
		{name: "empty wildcard search", query: "?q=" + url.QueryEscape("%_missing")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			counter := &catalogQueryCounter{DBTX: h.pool}
			server := *h.server
			server.q = store.New(counter)
			rec := httptest.NewRecorder()
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/authors"+tc.query, nil)
			server.Handler().ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("catalog status = %d, want 200", rec.Code)
			}
			if counter.calls != 1 {
				t.Errorf("database calls = %d, want 1", counter.calls)
			}

			body := rec.Body.Bytes()
			var page struct {
				Authors []Profile `json:"authors"`
				HasMore *bool     `json:"hasMore"`
				Total   int       `json:"total"`
			}
			if err := json.Unmarshal(body, &page); err != nil {
				t.Fatal(err)
			}
			if page.Authors == nil || len(page.Authors) != len(tc.order) || page.HasMore == nil || *page.HasMore != tc.hasMore {
				t.Fatalf("unexpected pagination, authors = %d, hasMore = %v", len(page.Authors), page.HasMore)
			}
			if page.Total != tc.total {
				t.Errorf("total = %d, want %d", page.Total, tc.total)
			}
			if bytes.Contains(body, []byte("@catalog.example")) || bytes.Contains(body, []byte("catalog-private/")) {
				t.Error("catalog exposes private fixture values")
			}

			for _, key := range []string{`"avatar"`, `"cover"`} {
				if count := bytes.Count(body, []byte(key)); count != len(tc.order) {
					t.Errorf("%s field count = %d, want %d", key, count, len(tc.order))
				}
			}
			for i, index := range tc.order {
				got, want := page.Authors[i], profiles[index]
				for _, image := range []struct {
					kind string
					got  *ImageMetadata
					want *ImageMetadata
				}{
					{kind: "avatar", got: got.Avatar, want: want.Avatar},
					{kind: "cover", got: got.Cover, want: want.Cover},
				} {
					if image.got == nil || image.want == nil {
						if image.got != image.want {
							t.Errorf("author %d %s has incorrect nullability", i, image.kind)
						}
					} else if *image.got != *image.want {
						t.Errorf("author %d %s has incorrect metadata", i, image.kind)
					}
				}
				got.Avatar, got.Cover, want.Avatar, want.Cover = nil, nil, nil, nil
				if got != want {
					t.Errorf("author %d = %s, want profile for %s", i, got.Nickname, want.Nickname)
				}
			}
		})
	}
}

func TestIntegrationCatalogFiltersAndPreviewPrivacy(t *testing.T) {
	h := setup(t)
	newTestSession(t, h, "reader")
	seedFeedAuthors(t, h, "writer", "ceramic", "lens")
	accountExec(t, h, `
UPDATE creator_profiles p SET category=CASE u.nickname WHEN 'lens' THEN 'photo' ELSE 'crafts' END
FROM users u WHERE u.id=p.user_id`)
	accountExec(t, h, `
UPDATE subscriptions s SET starts_at=now()-interval '2 days',expires_at=now()-interval '1 day'
FROM users u WHERE u.id=s.author_id AND u.nickname<>'writer'`)
	accountExec(t, h, `
UPDATE subscription_tiers t SET archived_at=now()
FROM users u WHERE t.author_id=u.id AND u.nickname IN ('lens','writer')`)
	accountExec(t, h, `
INSERT INTO subscription_tiers (author_id,name,price_kopecks)
SELECT id,'Работы',35000 FROM users WHERE nickname='writer'`)
	accountExec(t, h, `
WITH fixtures(title,nickname,published,hidden,paid,state) AS (VALUES
 ('work-1','writer',now()-interval '6 days',NULL::timestamptz,false,'ready'),
 ('work-2','writer',now()-interval '5 days',NULL,false,'ready'),
 ('work-3','writer',now()-interval '4 days',NULL,false,'ready'),
 ('work-4','writer',now()-interval '3 days',NULL,false,'ready'),
 ('hidden','writer',now(),now(),false,'ready'),
 ('draft','writer',NULL,NULL,false,'ready'),
 ('paywalled','writer',now()-interval '1 hour',NULL,true,'ready'),
 ('processing','writer',now()-interval '2 days',NULL,false,'uploading'),
 ('recent','lens',now(),NULL,false,'ready')
), inserted AS (
 INSERT INTO posts(author_id,title,published_at,hidden_at,hidden_by,hidden_reason,minimum_tier_id)
 SELECT u.id,f.title,f.published,f.hidden,
  CASE WHEN f.hidden IS NOT NULL THEN u.id END, CASE WHEN f.hidden IS NOT NULL THEN 'Moderation fixture' END,
  CASE WHEN f.paid THEN t.id END
 FROM fixtures f JOIN users u ON f.nickname=u.nickname
 LEFT JOIN subscription_tiers t ON t.author_id=u.id AND t.price_kopecks=10000
 RETURNING id,author_id,title
)
INSERT INTO post_media(author_id,post_id,kind,filename,content_type,size_bytes,object_key,thumbnail_key,state)
SELECT p.author_id,p.id,'image',p.title,'image/png',50,p.title||'/image',p.title||'/thumb',f.state
FROM inserted p JOIN fixtures f ON f.title=p.title`)
	var mediaIDs []int64
	if err := h.pool.QueryRow(t.Context(), `
SELECT array_agg(id ORDER BY filename DESC) FROM post_media WHERE filename IN ('work-2','work-3','work-4')
`).Scan(&mediaIDs); err != nil {
		t.Fatal(err)
	}
	var wantPreviews []string
	for _, id := range mediaIDs {
		wantPreviews = append(wantPreviews, postThumbnailURL(strconv.FormatInt(id, 10)))
	}

	type result struct {
		Authors []catalogAuthor `json:"authors"`
		Total   int             `json:"total"`
		HasMore bool            `json:"hasMore"`
	}
	popular := modJSON[result](t, h.expect("GET", "/authors?sort=popular&limit=1", "", 200))
	if popular.Total != 3 || !popular.HasMore || len(popular.Authors) != 1 {
		t.Fatal("unexpected popular author page")
	}
	writer := popular.Authors[0]
	if writer.Nickname != "writer" || !writer.Subscribed || writer.Category != "crafts" ||
		writer.MinPriceKopecks == nil || *writer.MinPriceKopecks != 35000 || writer.LastPostAt == nil ||
		!slices.Equal(writer.PreviewThumbnailURLs, wantPreviews) {
		t.Fatalf("unexpected writer catalog fields: %+v", writer)
	}
	recent := modJSON[result](t, h.expect("GET", "/authors?sort=recent&limit=1", "", 200))
	if len(recent.Authors) != 1 || recent.Authors[0].Nickname != "lens" || recent.Authors[0].MinPriceKopecks != nil {
		t.Fatal("recent author or missing tier was not returned")
	}
	filtered := modJSON[result](t, h.expect("GET", "/authors?category=crafts&maxPriceKopecks=35000&hideSubscribed=true", "", 200))
	if filtered.Total != 1 || len(filtered.Authors) != 1 || filtered.Authors[0].Nickname != "ceramic" || filtered.Authors[0].Subscribed {
		t.Fatal("combined filters should preserve the author with the expired subscription")
	}
	accountExec(t, h, `
INSERT INTO profile_images(user_id,kind,object_key,content_type,size_bytes,width,height,sha256)
SELECT id,'cover','catalog-private/cover','image/png',50,400,100,repeat('a',64)
FROM users WHERE nickname='writer'`)
	covered := modJSON[result](t, h.expect("GET", "/authors?q=%40writer", "", 200))
	if len(covered.Authors) != 1 || covered.Authors[0].Cover == nil || len(covered.Authors[0].PreviewThumbnailURLs) != 0 {
		t.Fatal("the author cover should take precedence over thumbnails")
	}
	for _, query := range []string{"category=other", "category=", "limit=25", "limit=", "sort=invalid", "maxPriceKopecks=-1", "hideSubscribed=1", "hideSubscribed=", "hasPublicPosts=1", "hasPublicPosts=", "hasPublicPosts=true&hasPublicPosts=false"} {
		modCode(t, h.expect("GET", "/authors?"+query, "", 422), "validation")
	}
}

func TestIntegrationCatalogPublicPostsAndMinimumCheckoutPrice(t *testing.T) {
	h := setup(t)
	newTestSession(t, h, "reader")
	seedFeedAuthors(t, h, "writer", "closed", "unpriced", "blocked")
	accountExec(t, h, `UPDATE users SET blocked_at=now() WHERE nickname='blocked'`)
	accountExec(t, h, `UPDATE subscription_tiers SET archived_at=now()
WHERE author_id=(SELECT id FROM users WHERE nickname='unpriced')`)
	accountExec(t, h, `INSERT INTO subscription_tiers(author_id,name,price_kopecks)
SELECT u.id,'Уровень',price FROM (VALUES ('writer',99),('writer',100),('unpriced',0)) f(nickname,price)
JOIN users u USING(nickname)`)
	accountExec(t, h, `INSERT INTO posts(author_id,title,body_markdown,published_at)
SELECT id,'Открытый пост','Текст без вложений',now() FROM users WHERE nickname IN ('writer','unpriced','blocked')`)
	accountExec(t, h, `INSERT INTO posts(author_id,title,published_at,minimum_tier_id,hidden_at,hidden_by,hidden_reason)
SELECT u.id,f.title,f.published, CASE WHEN f.paid THEN t.id END, f.hidden,
 CASE WHEN f.hidden IS NOT NULL THEN u.id END, CASE WHEN f.hidden IS NOT NULL THEN 'Moderation fixture' END
FROM users u JOIN subscription_tiers t ON t.author_id=u.id
CROSS JOIN (VALUES ('Черновик',NULL::timestamptz,false,NULL::timestamptz),
 ('Скрытый',now(),false,now()),('Закрытый',now(),true,NULL),
 ('Будущий',now()+interval '1 day',false,NULL)) f(title,published,paid,hidden)
WHERE u.nickname='closed'`)

	for _, tc := range []struct {
		query string
		want  map[string]int64 // -1 means no purchasable tier.
	}{
		{"hasPublicPosts=true", map[string]int64{"writer": 100, "unpriced": -1}},
		{"hasPublicPosts=false", map[string]int64{"writer": 100, "unpriced": -1, "closed": 10000}},
		{"maxPriceKopecks=0", nil},
		{"maxPriceKopecks=99", nil},
		{"maxPriceKopecks=100", map[string]int64{"writer": 100}},
		{"maxPriceKopecks=10000&hasPublicPosts=true", map[string]int64{"writer": 100}},
	} {
		t.Run(tc.query, func(t *testing.T) {
			page := modJSON[struct {
				Authors []catalogAuthor `json:"authors"`
				Total   int             `json:"total"`
			}](t, h.expect("GET", "/authors?"+tc.query, "", 200))
			got := make(map[string]int64)
			for _, author := range page.Authors {
				price := int64(-1)
				if author.MinPriceKopecks != nil {
					price = *author.MinPriceKopecks
				}
				got[author.Nickname] = price
			}
			if page.Total != len(tc.want) || !maps.Equal(got, tc.want) {
				t.Errorf("total=%d authors=%v, want %v", page.Total, got, tc.want)
			}
		})
	}
}
