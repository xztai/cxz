-- name: LockNotificationRecipients :many
SELECT id FROM users
WHERE id=ANY(sqlc.arg(user_ids)::bigint[]) AND deleted_at IS NULL
 AND (blocked_at IS NULL OR sqlc.arg(allow_blocked)::boolean)
ORDER BY id FOR SHARE;

-- name: NotificationRecipientsWithPreference :many
SELECT user_id FROM notification_preferences
WHERE user_id=ANY(sqlc.arg(user_ids)::bigint[]) AND category=$1 AND NOT enabled;

-- name: InsertNotifications :exec
INSERT INTO notifications(user_id,type,category,params,dedupe_key)
SELECT d.user_id,sqlc.arg(type)::text,sqlc.arg(category)::text,d.params,NULLIF(d.delivery_key,'')
FROM jsonb_to_recordset(sqlc.arg(deliveries)::jsonb)
 AS d(user_id bigint,params jsonb,delivery_key text) ORDER BY d.user_id
ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

-- name: GroupNotifications :exec
INSERT INTO notifications AS n(user_id,type,category,params,group_key)
SELECT d.user_id,sqlc.arg(type)::text,sqlc.arg(category)::text,d.params,d.delivery_key
FROM jsonb_to_recordset(sqlc.arg(deliveries)::jsonb)
 AS d(user_id bigint,params jsonb,delivery_key text) ORDER BY d.user_id
ON CONFLICT (user_id,group_key) WHERE read_at IS NULL AND group_key IS NOT NULL
DO UPDATE SET count=n.count+1,updated_at=GREATEST(n.updated_at,clock_timestamp()),
 params=CASE WHEN sqlc.arg(merge_post_ids)::boolean THEN jsonb_set(n.params, '{postIds}', (
    SELECT jsonb_agg(id ORDER BY first_seen)
    FROM (
        SELECT id,min(position) AS first_seen
        FROM jsonb_array_elements((EXCLUDED.params->'postIds') || (n.params->'postIds'))
            WITH ORDINALITY AS posts(id,position)
        GROUP BY id ORDER BY first_seen LIMIT 3
    ) AS recent_posts
 )) ELSE n.params END;

-- name: ListNotifications :many
SELECT * FROM notifications
WHERE user_id=sqlc.arg(user_id) AND (NOT sqlc.arg(unread)::boolean OR read_at IS NULL)
 AND (sqlc.arg(category)::text='' OR category=sqlc.arg(category))
 AND (sqlc.narg(before_time)::timestamptz IS NULL OR
     (updated_at,id)<(sqlc.narg(before_time)::timestamptz,sqlc.arg(before_id)::bigint))
ORDER BY updated_at DESC,id DESC LIMIT sqlc.arg(page_size)::integer;

-- name: NotificationUnreadCount :one
SELECT count(*)::integer FROM (
    SELECT 1 FROM notifications WHERE user_id=$1 AND read_at IS NULL LIMIT 100
) AS unread;

-- name: ReadNotification :execrows
UPDATE notifications SET read_at=COALESCE(read_at,statement_timestamp())
WHERE id=$1 AND user_id=$2;

-- name: ReadAllNotifications :execrows
UPDATE notifications SET read_at=statement_timestamp()
WHERE user_id=sqlc.arg(user_id) AND read_at IS NULL
 AND updated_at<=COALESCE(sqlc.narg(until)::timestamptz,statement_timestamp())
 AND (sqlc.arg(category)::text='' OR category=sqlc.arg(category));

-- name: DeleteNotification :execrows
DELETE FROM notifications WHERE id=$1 AND user_id=$2;

-- name: ListNotificationPreferences :many
SELECT category,enabled FROM notification_preferences WHERE user_id=$1;

-- name: UpsertNotificationPreferences :exec
INSERT INTO notification_preferences(user_id,category,enabled)
SELECT sqlc.arg(user_id)::bigint,p.category,(sqlc.arg(enabled_flags)::boolean[])[p.position]
FROM unnest(sqlc.arg(categories)::text[]) WITH ORDINALITY AS p(category,position)
ORDER BY p.category
ON CONFLICT (user_id,category) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=statement_timestamp();

-- name: DeleteAccountNotifications :exec
WITH preferences AS (DELETE FROM notification_preferences WHERE user_id=sqlc.arg(user_id))
DELETE FROM notifications n WHERE n.user_id=sqlc.arg(user_id);

-- name: DeleteExpiredNotifications :execrows
WITH expired AS (
    SELECT n.id FROM notifications n WHERE n.updated_at<sqlc.arg(read_cutoff)
     AND (n.read_at IS NOT NULL OR n.updated_at<sqlc.arg(all_cutoff))
    ORDER BY n.updated_at,n.id LIMIT 1000 FOR UPDATE SKIP LOCKED
)
DELETE FROM notifications WHERE id IN (SELECT id FROM expired);

-- name: DeleteOverflowNotifications :execrows
WITH ranked AS (
    SELECT id,updated_at,row_number() OVER (PARTITION BY user_id ORDER BY updated_at DESC,id DESC) AS position
    FROM notifications
), overflow AS (
    SELECT n.id FROM notifications n JOIN ranked r ON r.id=n.id AND r.updated_at=n.updated_at
    WHERE r.position>500 ORDER BY n.id LIMIT 1000 FOR UPDATE OF n SKIP LOCKED
)
DELETE FROM notifications WHERE id IN (SELECT id FROM overflow);

-- name: NotificationPosts :many
SELECT p.id,p.author_id,p.title,u.nickname,cp.display_name
FROM posts p JOIN users u ON u.id=p.author_id JOIN creator_profiles cp ON cp.user_id=p.author_id
WHERE p.id=ANY(sqlc.arg(post_ids)::bigint[]) AND p.published_at IS NOT NULL AND u.deleted_at IS NULL
 AND content_visible(CASE WHEN p.author_id=sqlc.arg(viewer_id)::bigint THEN NULL ELSE p.hidden_at END,p.author_id);

-- name: NotificationCommentPosts :many
SELECT c.id AS comment_id,p.id,p.author_id,p.title,u.nickname,cp.display_name
FROM post_comments c JOIN posts p ON p.id=c.post_id
JOIN users u ON u.id=p.author_id JOIN creator_profiles cp ON cp.user_id=p.author_id
WHERE c.id=ANY(sqlc.arg(comment_ids)::bigint[]) AND c.user_id=sqlc.arg(viewer_id)::bigint
 AND p.published_at IS NOT NULL AND u.deleted_at IS NULL AND content_visible(c.hidden_at,c.user_id)
 AND post_readable(p,sqlc.arg(viewer_id)::bigint);

-- name: NotificationTiers :many
SELECT t.id,t.name FROM subscription_tiers t JOIN users u ON u.id=t.author_id
WHERE t.id=ANY(sqlc.arg(tier_ids)::bigint[]) AND t.author_id=sqlc.arg(viewer_id)::bigint
 AND u.deleted_at IS NULL AND account_visible(u.blocked_at,u.email_verified);

-- name: NotificationSubscriptions :many
SELECT a.id,a.author_id,a.paid_until,u.nickname,cp.display_name,t.id AS tier_id,t.name AS tier_name
FROM billing_agreements a JOIN users u ON u.id=a.author_id
JOIN creator_profiles cp ON cp.user_id=a.author_id JOIN subscription_tiers t ON t.id=a.tier_id
WHERE a.id=ANY(sqlc.arg(subscription_ids)::bigint[]) AND a.subscriber_id=sqlc.arg(viewer_id)::bigint
 AND u.deleted_at IS NULL AND account_visible(u.blocked_at,u.email_verified);

-- name: NotificationPayments :many
SELECT p.id,p.amount_kopecks,p.status
FROM payments p JOIN billing_agreements a ON a.id=p.agreement_id JOIN users u ON u.id=a.author_id
WHERE p.id=ANY(sqlc.arg(payment_ids)::text[]) AND a.subscriber_id=sqlc.arg(viewer_id)::bigint
 AND u.deleted_at IS NULL AND account_visible(u.blocked_at,u.email_verified);
