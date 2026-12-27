-- name: ListFeed :many
WITH page AS (
 SELECT p.id,p.author_id,p.title,p.teaser,p.minimum_tier_id,p.published_at,u.nickname,cp.display_name,
  post_readable(p,sqlc.arg(viewer_id)::bigint)::boolean AS can_read
 FROM posts p JOIN users u ON u.id=p.author_id JOIN creator_profiles cp ON cp.user_id=p.author_id
 JOIN subscriptions sub ON sub.author_id=p.author_id AND sub.subscriber_id=sqlc.arg(viewer_id)
 WHERE p.published_at IS NOT NULL AND u.deleted_at IS NULL AND content_visible(p.hidden_at,p.author_id)
  AND sub.revoked_at IS NULL AND sub.starts_at<=now() AND sub.expires_at>now()
  AND (sqlc.arg(author_nickname)::text='' OR u.nickname=sqlc.arg(author_nickname))
  AND (NOT sqlc.arg(accessible_only)::boolean OR post_readable(p,sqlc.arg(viewer_id)::bigint))
  AND (sqlc.arg(before_id)::bigint=0 OR (p.published_at,p.id)<(sqlc.arg(before_time)::timestamptz,sqlc.arg(before_id)))
 ORDER BY p.published_at DESC,p.id DESC LIMIT 25
), media AS (
 SELECT m.post_id,
  count(*) FILTER (WHERE m.kind='image') AS images,
  count(*) FILTER (WHERE m.kind='audio') AS audio,
  count(*) FILTER (WHERE m.kind='video') AS video,
  count(*) FILTER (WHERE m.kind='attachment') AS attachments,
  min(m.id) FILTER (WHERE p.can_read AND m.kind='image' AND m.thumbnail_key<>'') AS preview_media_id
 FROM page p JOIN post_media m ON m.post_id=p.id AND m.state='ready'
 GROUP BY m.post_id
)
SELECT p.id,p.title,p.teaser,p.minimum_tier_id,t.name AS minimum_tier_name,p.published_at,p.nickname,p.display_name,p.can_read,
 COALESCE(m.images,0::bigint) AS images,COALESCE(m.audio,0::bigint) AS audio,
 COALESCE(m.video,0::bigint) AS video,COALESCE(m.attachments,0::bigint) AS attachments,
 COALESCE(m.preview_media_id,0)::bigint AS preview_media_id
FROM page p LEFT JOIN media m ON m.post_id=p.id
LEFT JOIN subscription_tiers t ON t.id=p.minimum_tier_id AND t.author_id=p.author_id
ORDER BY p.published_at DESC,p.id DESC;

-- name: ListFeedAuthors :many
SELECT u.nickname,cp.display_name,
 COALESCE(avatar.sha256,''::text) AS avatar_sha256,
 COALESCE(avatar.content_type,''::text) AS avatar_content_type,
 COALESCE(avatar.size_bytes,0::bigint) AS avatar_size_bytes,
 COALESCE(avatar.width,0::integer) AS avatar_width,
 COALESCE(avatar.height,0::integer) AS avatar_height
FROM subscriptions sub JOIN users u ON u.id=sub.author_id JOIN creator_profiles cp ON cp.user_id=sub.author_id
LEFT JOIN profile_images avatar ON avatar.user_id=cp.user_id AND avatar.kind='avatar'
WHERE sub.subscriber_id=$1 AND u.deleted_at IS NULL AND account_visible(u.blocked_at,u.email_verified)
 AND sub.revoked_at IS NULL AND sub.starts_at<=now() AND sub.expires_at>now()
ORDER BY cp.display_name,u.nickname;

-- name: LockInteractionPost :one
SELECT p.id,p.author_id,post_readable(p,sqlc.arg(viewer_id)::bigint)::boolean AS can_read
FROM posts p
WHERE p.id=$1 AND p.published_at IS NOT NULL AND content_visible(p.hidden_at,p.author_id) FOR SHARE OF p;

-- name: InteractionSummary :one
SELECT
 (SELECT count(*) FROM post_likes l JOIN users u ON u.id=l.user_id WHERE l.post_id=sqlc.arg(post_id) AND account_visible(u.blocked_at,u.email_verified))::bigint AS like_count,
 EXISTS(SELECT 1 FROM post_likes own_like WHERE own_like.post_id=sqlc.arg(post_id) AND own_like.user_id=sqlc.arg(viewer_id))::boolean AS liked,
 (SELECT count(*) FROM post_comments c WHERE c.post_id=sqlc.arg(post_id) AND content_visible(c.hidden_at,c.user_id))::bigint AS comment_count;

-- name: LikePost :execrows
INSERT INTO post_likes(post_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING;

-- name: UnlikePost :exec
DELETE FROM post_likes WHERE post_id=$1 AND user_id=$2;

-- name: ListComments :many
SELECT c.id,c.post_id,c.body,c.created_at,u.nickname,c.user_id
FROM post_comments c JOIN users u ON u.id=c.user_id
WHERE c.post_id=$1 AND content_visible(c.hidden_at,c.user_id) AND (sqlc.arg(before_id)::bigint=0 OR c.id<sqlc.arg(before_id))
ORDER BY c.id DESC LIMIT 25;

-- name: CreateComment :one
INSERT INTO post_comments(post_id,user_id,body) VALUES($1,$2,$3) RETURNING *;

-- name: DeleteOwnComment :execrows
DELETE FROM post_comments c USING posts p
WHERE c.id=$1 AND c.post_id=$2 AND c.user_id=$3 AND p.id=c.post_id
 AND content_visible(c.hidden_at,c.user_id) AND content_visible(p.hidden_at,p.author_id);
