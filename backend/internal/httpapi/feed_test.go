package httpapi

import (
	"bytes"
	"encoding/json/jsontext"
	"image"
	"image/png"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

func seedFeedAuthors(t *testing.T, h *harness, nicknames ...string) {
	t.Helper()
	accountExec(t, h, `
WITH authors AS (
 INSERT INTO users(email,name,nickname,password_hash,email_verified)
 SELECT name||'@example.com',name,name,'unused',true FROM unnest($1::text[]) AS input(name)
 RETURNING id,nickname
), profiles AS (
 INSERT INTO creator_profiles(user_id,display_name)
 SELECT id,nickname FROM authors RETURNING user_id
)
INSERT INTO subscription_tiers(author_id,name,price_kopecks,position)
SELECT user_id,'Первый уровень',10000,1 FROM profiles`, nicknames)
	accountExec(t, h, `
INSERT INTO subscriptions(subscriber_id,author_id,tier_id,starts_at,expires_at)
SELECT reader.id,author.id,t.id,now()-interval '1 day',now()+interval '1 day'
FROM users reader CROSS JOIN users author JOIN subscription_tiers t ON t.author_id=author.id
WHERE reader.nickname='reader' AND author.nickname=ANY($1::text[])`, nicknames)
}

func TestIntegrationFeedFiltersAndPagination(t *testing.T) {
	f := billingHarness(t, false)
	h := f.h
	f.paid(t)
	seedFeedAuthors(t, h, "another")
	accountExec(t, h, "UPDATE subscription_tiers SET archived_at=now() WHERE id=$1", mustID(t, f.low.ID))
	accountExec(t, h, "UPDATE posts SET published_at='2026-01-01T12:00:00Z' WHERE id=$1", mustID(t, f.post.ID))
	accountExec(t, h, `
INSERT INTO posts(author_id,title,minimum_tier_id,published_at)
SELECT id,'Доступная публикация '||i,$1,'2026-01-01T12:00:00Z'
FROM users CROSS JOIN generate_series(1,26) i WHERE nickname='writer'`, mustID(t, f.low.ID))
	accountExec(t, h, `
INSERT INTO posts(author_id,title,minimum_tier_id,published_at)
SELECT id,'Закрытая публикация '||i,$1,'2026-01-02T12:00:00Z'
FROM users CROSS JOIN generate_series(1,26) i WHERE nickname='writer'`, mustID(t, f.high.ID))
	accountExec(t, h, `
INSERT INTO posts(author_id,title,published_at)
SELECT id,'Открытая публикация '||i,'2026-01-03T12:00:00Z'
FROM users CROSS JOIN generate_series(1,26) i WHERE nickname='another'`)

	for _, tc := range []struct {
		name, query      string
		readable, locked int
		writerOnly       bool
	}{
		{name: "author", query: "author=WrItEr&accessibleOnly=false", readable: 27, locked: 26, writerOnly: true},
		{name: "accessible", query: "accessibleOnly=true", readable: 53},
		{name: "combined", query: "author=WRITER&accessibleOnly=true", readable: 27, writerOnly: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := "/me/feed?" + tc.query
			var cursor *string
			var lastID int64
			readable, locked := 0, 0
			for remaining := tc.readable + tc.locked; remaining > 0; remaining -= 24 {
				target := path
				if cursor != nil {
					target += "&cursor=" + url.QueryEscape(*cursor)
				}
				page := modJSON[feedResponse](t, h.expect("GET", target, "", 200))
				if len(page.Posts) != min(24, remaining) || (page.Next != nil) != (remaining > 24) {
					t.Fatalf("remaining %d: got %d posts, next cursor %v", remaining, len(page.Posts), page.Next)
				}
				for _, p := range page.Posts {
					id := mustID(t, p.ID)
					if lastID != 0 && id >= lastID {
						t.Fatalf("post %s out of order after %d", p.ID, lastID)
					}
					lastID = id
					if tc.writerOnly && p.AuthorNickname != "writer" {
						t.Fatalf("unexpected author %q", p.AuthorNickname)
					}
					if p.CanRead {
						readable++
					} else {
						locked++
					}
				}
				cursor = page.Next
			}
			if readable != tc.readable || locked != tc.locked {
				t.Fatalf("got %d readable and %d locked posts", readable, locked)
			}
		})
	}
	for _, query := range []string{"author=ab", "author=", "author=with.dot", "accessibleOnly=yes",
		"accessibleOnly=", "accessibleOnly=1", "accessibleOnly=true&accessibleOnly=false",
		"author=writer&author=another", "cursor=&cursor=", "author=%ZZ"} {
		modCode(t, h.expect("GET", "/me/feed?"+query, "", 422), "validation")
	}
}

func TestIntegrationFeedMediaSummaryAndThumbnailAccess(t *testing.T) {
	f := billingHarness(t, false)
	h := f.h
	f.paid(t)
	h.server.files = &memoryFiles{data: make(map[string][]byte)}
	authorID := accountQuery[int64](t, h, "SELECT id FROM users WHERE nickname='writer'")
	writer := *h
	setTestSession(t, &writer, authorID)
	locked := postResult(t, writer.expect("POST", "/me/posts", postBody(strconv.Quote(f.high.ID)), 201))
	accountExec(t, h, `
INSERT INTO post_media(author_id,post_id,kind,filename,content_type,size_bytes,object_key,thumbnail_key,state)
VALUES
 ($1,$2,'image','uploading.png','image/png',1,'private-uploading','thumb-uploading','uploading'),
 ($1,$2,'image','deleting.png','image/png',1,'private-deleting','thumb-deleting','deleting'),
 ($1,$2,'image','no-thumb.png','image/png',1,'private-no-thumb','','ready'),
 ($1,$2,'audio','audio.wav','audio/wav',1,'private-audio','','ready'),
 ($1,$2,'video','video.mp4','video/mp4',1,'private-video','','ready'),
 ($1,$2,'attachment','record.zip','application/zip',1,'private-attachment','thumb-attachment','ready'),
 ($1,NULL,'attachment','detached.zip','application/zip',1,'private-detached','','ready')`, authorID, mustID(t, locked.ID))
	var img bytes.Buffer
	if err := png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	first := uploadFile(t, &writer, locked.ID, "image", "first.png", img.Bytes(), true, 201)
	uploadFile(t, &writer, locked.ID, "image", "second.png", img.Bytes(), true, 201)
	writer.expect("POST", "/me/posts/"+locked.ID+"/publish", "", 200)

	path := "/me/feed?author=writer"
	raw := h.expect("GET", path, "", 200)
	for _, private := range []string{"/api/v1/media/", "filename", "first.png", "private-", "Секретный текст"} {
		if strings.Contains(raw, private) {
			t.Fatalf("feed leaked %q: %s", private, raw)
		}
	}
	fields := modJSON[struct {
		Posts []map[string]jsontext.Value `json:"posts"`
	}](t, raw).Posts
	page := modJSON[feedResponse](t, raw)
	want := feedMediaSummary{Images: 3, Audio: 1, Video: 1, Attachments: 1}
	if len(page.Posts) != 2 || page.Posts[0].ID != locked.ID || page.Posts[0].CanRead ||
		string(fields[0]["previewThumbnailUrl"]) != "null" ||
		page.Posts[0].MediaSummary == nil || *page.Posts[0].MediaSummary != want {
		t.Fatalf("locked post summary: %s", raw)
	}
	if page.Posts[1].ID != f.post.ID || !page.Posts[1].CanRead ||
		string(fields[1]["previewThumbnailUrl"]) != "null" ||
		page.Posts[1].MediaSummary == nil || *page.Posts[1].MediaSummary != (feedMediaSummary{}) {
		t.Fatalf("post without media: %s", raw)
	}
	if first.ThumbnailURL == nil {
		t.Fatal("upload did not return a thumbnail")
	}
	mediaRequest(t, h, "GET", *first.ThumbnailURL, "", 403)
	accountExec(t, h, "UPDATE subscriptions SET tier_id=$1", mustID(t, f.high.ID))
	raw = h.expect("GET", path+"&accessibleOnly=true", "", 200)
	page = modJSON[feedResponse](t, raw)
	if len(page.Posts) != 2 || page.Posts[0].ID != locked.ID || !page.Posts[0].CanRead ||
		page.Posts[0].PreviewThumbnailURL == nil || *page.Posts[0].PreviewThumbnailURL != *first.ThumbnailURL ||
		page.Posts[0].MediaSummary == nil || *page.Posts[0].MediaSummary != want {
		t.Fatalf("readable post summary: %s", raw)
	}
	mediaRequest(t, h, "GET", *page.Posts[0].PreviewThumbnailURL, "", 200)
}

func TestIntegrationFeedAuthors(t *testing.T) {
	f := billingHarness(t, false)
	h := f.h
	const path = "/me/feed/authors"
	accountBrowser(t, h).expect("GET", path, "", 401)
	if raw := h.expect("GET", path, "", 200); raw != `{"authors":[]}` {
		t.Fatalf("author without paid access: %s", raw)
	}
	f.paid(t)
	seedFeedAuthors(t, h, "also-active", "no-post", "expired", "blocked", "removed", "future", "revoked", "unpaid")
	accountExec(t, h, `
UPDATE creator_profiles cp SET display_name=CASE WHEN u.nickname='no-post' THEN 'Alpha' ELSE 'Zebra' END
FROM users u WHERE cp.user_id=u.id AND u.nickname IN ('writer','also-active','no-post')`)
	accountExec(t, h, `
INSERT INTO posts(author_id,title,published_at)
SELECT user_id,'Открытая публикация',now() FROM creator_profiles cp JOIN users u ON u.id=cp.user_id
WHERE u.nickname NOT IN ('writer','no-post')`)
	accountExec(t, h, "UPDATE users SET blocked_at=now() WHERE nickname='blocked'")
	accountExec(t, h, "UPDATE users SET deleted_at=now(),email_verified=false,password_hash='',email='deleted:'||id WHERE nickname='removed'")
	accountExec(t, h, `
UPDATE subscriptions s SET starts_at=now()-interval '2 days',expires_at=now()-interval '1 day'
FROM users u WHERE s.author_id=u.id AND u.nickname='expired'`)
	accountExec(t, h, `
UPDATE subscriptions s SET starts_at=now()+interval '1 day',expires_at=now()+interval '2 days'
FROM users u WHERE s.author_id=u.id AND u.nickname='future'`)
	accountExec(t, h, "UPDATE subscriptions SET revoked_at=now() WHERE author_id=(SELECT id FROM users WHERE nickname='revoked')")
	accountExec(t, h, "DELETE FROM subscriptions WHERE author_id=(SELECT id FROM users WHERE nickname='unpaid')")
	hash := strings.Repeat("a", 64)
	accountExec(t, h, `
INSERT INTO profile_images(user_id,kind,object_key,content_type,size_bytes,width,height,sha256)
SELECT id,'avatar','private-avatar','image/jpeg',12345,512,512,$1 FROM users WHERE nickname='writer'`, hash)

	body, _ := mediaRequest(t, h, "GET", "/api/v1"+path, "", 200)
	result := modJSON[struct {
		Authors []struct {
			Nickname    string         `json:"nickname"`
			DisplayName string         `json:"displayName"`
			Avatar      *ImageMetadata `json:"avatar"`
		} `json:"authors"`
	}](t, string(body))
	if len(result.Authors) != 3 ||
		result.Authors[0].Nickname != "no-post" || result.Authors[0].DisplayName != "Alpha" || result.Authors[0].Avatar != nil ||
		result.Authors[1].Nickname != "also-active" || result.Authors[1].DisplayName != "Zebra" || result.Authors[1].Avatar != nil ||
		result.Authors[2].Nickname != "writer" || result.Authors[2].DisplayName != "Zebra" {
		t.Fatalf("unexpected authors: %s", body)
	}
	want := ImageMetadata{URL: "/api/v1/authors/writer/images/avatar?v=" + hash, ContentType: "image/jpeg", SizeBytes: 12345, Width: 512, Height: 512}
	if got := result.Authors[2].Avatar; got == nil || *got != want || strings.Contains(string(body), "private-avatar") {
		t.Fatalf("unexpected avatar: %s", body)
	}
	for _, nickname := range []string{"expired", "blocked", "removed", "future", "revoked", "unpaid", "unknown"} {
		raw := h.expect("GET", "/me/feed?author="+nickname, "", 200)
		page := modJSON[feedResponse](t, raw)
		if page.Posts == nil || len(page.Posts) != 0 || page.Next != nil {
			t.Errorf("filtered feed for %q: %s", nickname, raw)
		}
	}
}
