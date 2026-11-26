-- name: RecordFirstNotifiedLike :execrows
INSERT INTO notified_post_likes(post_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING;

-- name: DeleteAccountNotifiedLikes :exec
DELETE FROM notified_post_likes WHERE user_id=$1;

-- name: LockInteractionUsers :exec
SELECT u.id FROM users u
WHERE u.id=sqlc.arg(actor_id)::bigint OR u.id=(SELECT p.author_id FROM posts p WHERE p.id=sqlc.arg(post_id)::bigint)
ORDER BY u.id FOR NO KEY UPDATE;

-- name: LockModerationContentOwner :exec
SELECT u.id FROM users u WHERE u.id=CASE sqlc.arg(kind)::text
 WHEN 'post' THEN (SELECT p.author_id FROM posts p WHERE p.id=sqlc.arg(target_id)::bigint)
 WHEN 'comment' THEN (SELECT c.user_id FROM post_comments c WHERE c.id=sqlc.arg(target_id)::bigint)
END FOR SHARE;

-- name: DeleteNotificationPrefix :exec
DELETE FROM notifications
WHERE type=sqlc.arg(type) AND user_id=sqlc.arg(user_id)
 AND dedupe_key LIKE sqlc.arg(prefix_pattern)::text ESCAPE '!'
 AND (NOT sqlc.arg(unread_only)::boolean OR read_at IS NULL);

-- name: RefreshPaymentReviewNotice :exec
UPDATE notifications
SET params=jsonb_set(params,'{failureCode}',to_jsonb(sqlc.arg(failure_code)::text))
WHERE type='payment_review' AND user_id=sqlc.arg(user_id) AND dedupe_key=sqlc.arg(dedupe_key);

-- name: EnqueuePublicationNotification :exec
INSERT INTO notification_jobs(kind,subject_id,published_at)
SELECT 'new_posts',id,published_at FROM posts WHERE id=$1 AND published_at IS NOT NULL
ON CONFLICT DO NOTHING;

-- name: StageStoppedSubscriptions :exec
WITH recipients AS MATERIALIZED (
    SELECT a.subscriber_id,a.id FROM billing_agreements a
    WHERE a.author_id=sqlc.arg(author_id)::bigint AND a.auto_renew AND a.subscriber_id<>a.author_id
), job AS (
    INSERT INTO notification_jobs(kind,subject_id)
    SELECT sqlc.arg(code)::text,sqlc.arg(author_id)::bigint WHERE EXISTS(SELECT 1 FROM recipients)
    ON CONFLICT (kind,subject_id) DO UPDATE
      SET status='pending',cursor=0,attempts=0,available_at=statement_timestamp(),last_error='',updated_at=statement_timestamp()
    RETURNING kind,subject_id
)
INSERT INTO notification_stopped_subscriptions(kind,author_id,subscriber_id,subscription_id)
SELECT j.kind,j.subject_id,r.subscriber_id,r.id FROM job j CROSS JOIN recipients r
ON CONFLICT (kind,author_id,subscriber_id) DO NOTHING;

-- name: ClaimNotificationJob :one
SELECT * FROM notification_jobs
WHERE status='pending' AND available_at<=statement_timestamp()
ORDER BY available_at,created_at,kind,subject_id LIMIT 1 FOR UPDATE SKIP LOCKED;

-- name: AdvanceNotificationJob :exec
UPDATE notification_jobs
SET cursor=sqlc.arg(next_cursor),cursor_time=sqlc.narg(next_time),status=sqlc.arg(status),
    attempts=0,available_at=clock_timestamp(),last_error='',updated_at=clock_timestamp()
WHERE kind=sqlc.arg(kind) AND subject_id=sqlc.arg(subject_id);

-- name: RetryNotificationJob :exec
UPDATE notification_jobs
SET status=sqlc.arg(status),attempts=attempts+1,available_at=sqlc.arg(available_at),
    last_error=sqlc.arg(last_error),updated_at=clock_timestamp()
WHERE kind=sqlc.arg(kind) AND subject_id=sqlc.arg(subject_id);

-- name: LockNotificationPublication :one
SELECT p.author_id
FROM posts p JOIN users u ON u.id=p.author_id
WHERE p.id=sqlc.arg(post_id) AND p.published_at=sqlc.arg(published_at)
 AND p.hidden_at IS NULL AND u.deleted_at IS NULL AND account_visible(u.blocked_at,u.email_verified)
FOR SHARE OF p,u NOWAIT;

-- name: PublicationNotificationRecipients :many
SELECT page.subscriber_id::bigint AS subscriber_id,page.can_read::boolean AS can_read FROM notification_publication_recipients(
 sqlc.arg(post_id)::bigint,sqlc.arg(after_user)::bigint,sqlc.arg(batch_size)::integer
) AS page(subscriber_id,can_read) ORDER BY 1;

-- name: StoppedNotificationRecipients :many
SELECT subscriber_id,subscription_id FROM notification_stopped_subscriptions
WHERE kind=sqlc.arg(kind) AND author_id=sqlc.arg(author_id) AND subscriber_id>sqlc.arg(after_user)::bigint
ORDER BY subscriber_id LIMIT sqlc.arg(batch_size)::integer;

-- name: DeleteDeliveredStops :exec
DELETE FROM notification_stopped_subscriptions
WHERE kind=sqlc.arg(kind) AND author_id=sqlc.arg(author_id) AND subscriber_id<=sqlc.arg(through_user)::bigint;

-- name: EnqueueDailyNotificationReminders :exec
WITH today AS (
    SELECT ((statement_timestamp() AT TIME ZONE 'UTC')::date - DATE '2000-01-01')::bigint AS id
)
INSERT INTO notification_jobs(kind,subject_id)
SELECT 'subscription_expiring',id FROM today ON CONFLICT DO NOTHING;

-- name: ExpiringNotificationSubscriptions :many
SELECT a.id,a.author_id,a.subscriber_id,a.paid_until
FROM billing_agreements a
JOIN subscriptions s ON s.subscriber_id=a.subscriber_id AND s.author_id=a.author_id
JOIN users author ON author.id=a.author_id
WHERE author.deleted_at IS NULL AND account_visible(author.blocked_at,author.email_verified)
 AND NOT a.auto_renew AND a.paid_until IS NOT NULL AND a.paid_until>statement_timestamp()
 AND a.paid_until<=statement_timestamp()+interval '72 hours'
 AND (a.paid_until,a.id)>(COALESCE(sqlc.narg(after_time)::timestamptz,statement_timestamp()),sqlc.arg(after_id)::bigint)
 AND s.revoked_at IS NULL AND s.starts_at<=statement_timestamp() AND s.expires_at>statement_timestamp()
 AND s.expires_at=a.paid_until
ORDER BY a.paid_until,a.id LIMIT sqlc.arg(batch_size)::integer
FOR SHARE OF a NOWAIT;
