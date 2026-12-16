-- name: UpdateNickname :exec
UPDATE users SET nickname = $2 WHERE id = $1;

-- name: SaveCreatorProfile :one
INSERT INTO creator_profiles (user_id, display_name, description, category) VALUES ($1, $2, $3, $4)
ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name,
 description = EXCLUDED.description,
 category = CASE WHEN sqlc.arg(set_category)::boolean THEN EXCLUDED.category ELSE creator_profiles.category END,
 updated_at = now() RETURNING *;

-- name: CreatorProfile :one
SELECT p.*, u.nickname FROM creator_profiles p JOIN users u ON u.id = p.user_id
WHERE p.user_id = $1 AND account_visible(u.blocked_at,u.email_verified);

-- name: PublicCreator :one
SELECT p.*, u.nickname FROM creator_profiles p JOIN users u ON u.id = p.user_id
WHERE u.nickname = $1 AND account_visible(u.blocked_at,u.email_verified);

-- name: ListCreators :many
WITH matches AS MATERIALIZED (
 SELECT p.*, u.nickname, price.min_price_kopecks,
  (sub.subscriber_id IS NOT NULL)::boolean AS subscribed
 FROM creator_profiles p JOIN users u ON u.id = p.user_id
 LEFT JOIN subscriptions sub ON sub.author_id = p.user_id AND sub.subscriber_id = sqlc.arg(viewer_id)::bigint
  AND sub.revoked_at IS NULL AND sub.starts_at <= now() AND sub.expires_at > now()
 CROSS JOIN LATERAL (
  SELECT min(t.price_kopecks)::bigint AS min_price_kopecks
  FROM subscription_tiers t WHERE t.author_id = p.user_id AND t.archived_at IS NULL AND t.price_kopecks >= 100
 ) price
 WHERE account_visible(u.blocked_at,u.email_verified) AND u.deleted_at IS NULL
  AND (sqlc.arg(search)::text = '' OR strpos(lower(p.display_name), lower(sqlc.arg(search))) > 0
   OR strpos('@' || u.nickname, lower(sqlc.arg(search))) > 0 OR strpos(lower(p.description), lower(sqlc.arg(search))) > 0)
  AND (sqlc.arg(category)::text = '' OR p.category = sqlc.arg(category))
  AND (sqlc.arg(max_price)::bigint < 0 OR price.min_price_kopecks <= sqlc.arg(max_price))
  AND (NOT sqlc.arg(has_public_posts)::boolean OR EXISTS (
   SELECT 1 FROM posts post WHERE post.author_id = p.user_id
    AND post.published_at <= now() AND post.hidden_at IS NULL AND post_readable(post, 0)
  ))
  AND (NOT sqlc.arg(hide_subscribed)::boolean OR sub.subscriber_id IS NULL)
), scored AS (
 SELECT m.*, latest.published_at AS last_post_at, audience.subscribers,
  3 * (avatar.user_id IS NOT NULL)::integer + 3 * (cover.user_id IS NOT NULL)::integer
  + 2 * (btrim(m.description) <> '')::integer
  + CASE
     WHEN latest.published_at >= now() - interval '7 days' THEN 5
     WHEN latest.published_at >= now() - interval '30 days' THEN 3
     WHEN latest.published_at >= now() - interval '90 days' THEN 1
     ELSE 0
    END
  + least(6, 2 * ln(1 + audience.subscribers::numeric)) AS score
 FROM matches m
 LEFT JOIN profile_images avatar ON avatar.user_id = m.user_id AND avatar.kind = 'avatar'
 LEFT JOIN profile_images cover ON cover.user_id = m.user_id AND cover.kind = 'cover'
 LEFT JOIN LATERAL (
  SELECT p.published_at FROM posts p
  WHERE p.author_id = m.user_id AND p.published_at <= now() AND p.hidden_at IS NULL
  ORDER BY p.published_at DESC, p.id DESC LIMIT 1
 ) latest ON true
 CROSS JOIN LATERAL (
  SELECT count(*)::bigint AS subscribers
  FROM subscriptions sub JOIN users reader ON reader.id = sub.subscriber_id
  WHERE sub.author_id = m.user_id AND sub.revoked_at IS NULL AND sub.starts_at <= now() AND sub.expires_at > now()
   AND account_visible(reader.blocked_at,reader.email_verified) AND reader.deleted_at IS NULL
 ) audience
), page AS (
 SELECT *, row_number() OVER (ORDER BY
  CASE WHEN sqlc.arg(sort)::text = 'recommended' THEN score END DESC,
  CASE WHEN sqlc.arg(sort) = 'popular' THEN subscribers END DESC,
  last_post_at DESC NULLS LAST, created_at DESC, user_id DESC) AS position
 FROM scored ORDER BY position LIMIT sqlc.arg('limit') OFFSET sqlc.arg('offset')
)
SELECT total.match_count AS total,
 COALESCE(page.user_id, 0::bigint) AS user_id,
 COALESCE(page.nickname, ''::text) AS nickname,
 COALESCE(page.display_name, ''::text) AS display_name,
 COALESCE(page.description, ''::text) AS description,
 COALESCE(page.category, ''::text) AS category,
 COALESCE(page.min_price_kopecks, -1::bigint) AS min_price_kopecks,
 COALESCE(page.subscribed, false) AS subscribed,
 page.last_post_at::timestamptz AS last_post_at,
 COALESCE(avatar.sha256, ''::text) AS avatar_sha256,
 COALESCE(avatar.content_type, ''::text) AS avatar_content_type,
 COALESCE(avatar.size_bytes, 0::bigint) AS avatar_size_bytes,
 COALESCE(avatar.width, 0::integer) AS avatar_width,
 COALESCE(avatar.height, 0::integer) AS avatar_height,
 COALESCE(cover.sha256, ''::text) AS cover_sha256,
 COALESCE(cover.content_type, ''::text) AS cover_content_type,
 COALESCE(cover.size_bytes, 0::bigint) AS cover_size_bytes,
 COALESCE(cover.width, 0::integer) AS cover_width,
 COALESCE(cover.height, 0::integer) AS cover_height,
 CASE WHEN page.user_id IS NOT NULL AND cover.user_id IS NULL THEN ARRAY(
  SELECT thumbnail.id FROM posts p
  JOIN LATERAL (
   SELECT media.id FROM post_media media
   WHERE media.post_id = p.id AND media.kind = 'image' AND media.state = 'ready' AND media.thumbnail_key <> ''
   ORDER BY media.id LIMIT 1
  ) thumbnail ON true
  WHERE p.author_id = page.user_id AND p.published_at <= now() AND p.hidden_at IS NULL
   AND post_readable(p, 0)
  ORDER BY p.published_at DESC, p.id DESC LIMIT 3
 ) ELSE ARRAY[]::bigint[] END AS preview_media_ids
FROM (SELECT count(*)::bigint AS match_count FROM matches) total
LEFT JOIN page ON true
LEFT JOIN profile_images avatar ON avatar.user_id = page.user_id AND avatar.kind = 'avatar'
LEFT JOIN profile_images cover ON cover.user_id = page.user_id AND cover.kind = 'cover'
ORDER BY page.position;

-- name: LockCreator :one
SELECT * FROM creator_profiles WHERE user_id = $1 FOR UPDATE;

-- name: ProfileImages :many
SELECT * FROM profile_images WHERE user_id = $1 ORDER BY kind;

-- name: ProfileImage :one
SELECT i.* FROM profile_images i JOIN users u ON u.id = i.user_id
WHERE u.nickname = $1 AND i.kind = $2 AND account_visible(u.blocked_at,u.email_verified);

-- name: SaveProfileImage :exec
INSERT INTO profile_images (user_id,kind,object_key,content_type,size_bytes,width,height,sha256)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
ON CONFLICT (user_id,kind) DO UPDATE SET object_key=EXCLUDED.object_key,
 content_type=EXCLUDED.content_type,size_bytes=EXCLUDED.size_bytes,width=EXCLUDED.width,
 height=EXCLUDED.height,sha256=EXCLUDED.sha256,updated_at=now();

-- name: DeleteProfileImage :exec
DELETE FROM profile_images WHERE user_id = $1 AND kind = $2;

-- name: ListTiers :many
SELECT * FROM subscription_tiers WHERE author_id = $1 ORDER BY price_kopecks DESC, id DESC;

-- name: GetTier :one
SELECT * FROM subscription_tiers WHERE id=$1 AND author_id=$2;

-- name: CountActiveTiers :one
SELECT count(*) FROM subscription_tiers WHERE author_id=$1 AND archived_at IS NULL;

-- name: ActiveTierPriceExists :one
SELECT EXISTS (
 SELECT 1 FROM subscription_tiers
 WHERE author_id=$1 AND price_kopecks=$2 AND archived_at IS NULL AND id<>sqlc.arg(exclude_id)::bigint
);

-- name: CreateTier :one
INSERT INTO subscription_tiers (author_id,name,description,price_kopecks)
VALUES ($1,$2,$3,$4) RETURNING *;

-- name: UpdateTier :one
UPDATE subscription_tiers SET name=$3,description=$4,price_kopecks=$5
WHERE id=$1 AND author_id=$2 AND archived_at IS NULL RETURNING *;

-- name: ArchiveTier :execrows
UPDATE subscription_tiers SET archived_at=COALESCE(archived_at,now()) WHERE id=$1 AND author_id=$2;

-- name: UnarchiveTier :one
UPDATE subscription_tiers SET archived_at=NULL WHERE id=$1 AND author_id=$2 RETURNING *;

-- name: DeleteUnusedTier :execrows
DELETE FROM subscription_tiers WHERE id=$1 AND author_id=$2 AND used_at IS NULL;

-- name: MarkTierUsed :execrows
UPDATE subscription_tiers SET used_at=COALESCE(used_at,now()) WHERE id=$1 AND author_id=$2 AND archived_at IS NULL;
