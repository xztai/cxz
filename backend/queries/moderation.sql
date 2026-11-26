-- name: LockModerationTarget :exec
-- A target lock also exists after deletion, so closing its reports still serializes.
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg(target_type)::text || ':' || sqlc.arg(target_id)::bigint::text, 0));

-- name: ModerationReportPost :one
SELECT p.author_id,p.title,p.teaser,p.body_markdown FROM posts p
WHERE p.id=$1 AND p.published_at IS NOT NULL AND content_visible(p.hidden_at,p.author_id);

-- name: ModerationReportComment :one
SELECT c.user_id,c.body FROM post_comments c JOIN posts p ON p.id=c.post_id
WHERE c.id=$1 AND c.post_id=$2 AND p.published_at IS NOT NULL
 AND post_readable(p,sqlc.arg(viewer_id)::bigint) AND content_visible(c.hidden_at,c.user_id);

-- name: ModerationReportAccount :one
SELECT u.id,u.nickname,cp.display_name FROM users u JOIN creator_profiles cp ON cp.user_id=u.id
WHERE u.nickname=$1 AND account_visible(u.blocked_at,u.email_verified);

-- name: HasOpenModerationReport :one
SELECT EXISTS(SELECT 1 FROM moderation_reports WHERE reporter_id=$1 AND target_type=$2 AND target_id=$3 AND status='open')::boolean;

-- name: ModerationReportQuota :one
SELECT count(*)::bigint AS hits,
 COALESCE(ceil(extract(epoch FROM min(created_at)+interval '1 hour'-statement_timestamp())),0)::integer AS retry_after
FROM moderation_reports WHERE reporter_id=$1 AND created_at>statement_timestamp()-interval '1 hour';

-- name: CreateModerationReport :exec
INSERT INTO moderation_reports(reporter_id,target_type,target_id,reason,comment,evidence,created_at)
VALUES($1,$2,$3,$4,$5,$6,statement_timestamp())
ON CONFLICT(reporter_id,target_type,target_id) WHERE status='open' DO NOTHING;

-- name: ModerationReport :one
SELECT * FROM moderation_reports WHERE id=$1;

-- name: LockModerationReport :one
SELECT * FROM moderation_reports WHERE id=$1 FOR UPDATE;

-- name: CloseModerationReports :execrows
WITH closed AS (
 UPDATE moderation_reports AS r SET status=sqlc.arg(new_status),closed_by=sqlc.arg(actor_id),closed_at=statement_timestamp(),close_reason=sqlc.arg(reason)
 WHERE r.status='open' AND r.target_type=$1 AND r.target_id=$2
  AND (r.id=sqlc.arg(report_id)::bigint OR sqlc.arg(close_all)::boolean)
 RETURNING r.id,r.target_type,r.target_id,r.closed_by,r.close_reason
)
INSERT INTO moderation_audit(actor_id,action,target_type,target_id,report_id,reason,created_at)
SELECT closed.closed_by,sqlc.arg(action)::text,closed.target_type,closed.target_id,closed.id,closed.close_reason,statement_timestamp() FROM closed ORDER BY closed.id;

-- name: ModerationReportQueue :many
WITH page AS (
 SELECT id,target_type,target_id,reporter_id,reason,comment,status,closed_by,closed_at,close_reason,created_at
 FROM moderation_reports
 WHERE moderation_reports.status=sqlc.arg(filter_status)::text AND (sqlc.arg(filter_target)::text='' OR moderation_reports.target_type=sqlc.arg(filter_target))
 ORDER BY created_at,id LIMIT 25 OFFSET sqlc.arg('offset')
)
SELECT page.*,COALESCE(reporter.nickname,'')::text AS reporter_nickname,
 COALESCE(targets.owner_id,0)::bigint AS owner_id,COALESCE(targets.nickname,'')::text AS target_nickname,
 COALESCE(targets.label,'')::text AS target_label,targets.post_id,
 COALESCE(targets.state,'deleted')::text AS target_state,
 (SELECT count(*) FROM moderation_reports open_report WHERE open_report.status='open'
  AND open_report.target_type=page.target_type AND open_report.target_id=page.target_id)::bigint AS open_count
FROM page LEFT JOIN users reporter ON reporter.id=page.reporter_id
LEFT JOIN LATERAL (
 SELECT t.owner_id,t.nickname,t.label,t.post_id,t.state FROM moderation_targets t
 WHERE t.target_type=page.target_type AND t.target_id=page.target_id LIMIT 1
) targets ON true
ORDER BY page.created_at,page.id;

-- name: ModerationTargetReports :many
SELECT r.id,r.target_type,r.target_id,r.reporter_id,r.reason,r.comment,r.status,r.closed_by,r.closed_at,r.close_reason,r.created_at,
 COALESCE(u.nickname,'')::text AS reporter_nickname
FROM moderation_reports r LEFT JOIN users u ON u.id=r.reporter_id
WHERE r.target_type=$1 AND r.target_id=$2 ORDER BY r.created_at,r.id;

-- name: ModerationTarget :one
SELECT owner_id,nickname,label,post_id,state FROM moderation_targets WHERE target_type=$1 AND target_id=$2;

-- name: InsertModerationAudit :one
INSERT INTO moderation_audit(actor_id,action,target_type,target_id,report_id,reason,created_at)
VALUES($1,$2,$3,$4,$5,$6,statement_timestamp()) RETURNING id;

-- name: ListModerationAudit :many
SELECT * FROM moderation_audit
WHERE (sqlc.arg(filter_actor)::bigint=0 OR actor_id=sqlc.arg(filter_actor))
 AND (sqlc.arg(filter_action)::text='' OR action=sqlc.arg(filter_action))
 AND (sqlc.arg(filter_target)::text='' OR target_type=sqlc.arg(filter_target))
 AND (sqlc.arg(filter_id)::bigint=0 OR target_id=sqlc.arg(filter_id))
 AND (sqlc.narg(from_time)::timestamptz IS NULL OR created_at>=sqlc.narg(from_time))
 AND (sqlc.narg(to_time)::timestamptz IS NULL OR created_at<sqlc.narg(to_time))
ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET sqlc.arg('offset');

-- name: ModerationTargetAudit :many
SELECT * FROM moderation_audit WHERE target_type=$1 AND target_id=$2 ORDER BY created_at DESC,id DESC;

-- name: LockModerationPost :one
SELECT * FROM posts WHERE id=$1 FOR NO KEY UPDATE;

-- name: LockModerationComment :one
SELECT * FROM post_comments WHERE id=$1 FOR NO KEY UPDATE;

-- name: SetModerationPost :exec
UPDATE posts SET hidden_at=$2,hidden_by=$3,hidden_reason=$4 WHERE id=$1;

-- name: SetModerationComment :exec
UPDATE post_comments SET hidden_at=$2,hidden_by=$3,hidden_reason=$4 WHERE id=$1;

-- name: SetAccountBlock :exec
UPDATE users SET blocked_at=$2,blocked_by=$3,block_reason=$4 WHERE id=$1;

-- name: ModerationPostDetail :one
SELECT p.*,u.nickname,t.name AS minimum_tier_name
FROM posts p JOIN users u ON u.id=p.author_id
LEFT JOIN subscription_tiers t ON t.id=p.minimum_tier_id AND t.author_id=p.author_id
WHERE p.id=$1;

-- name: ModerationCommentDetail :one
SELECT c.*,u.nickname FROM post_comments c JOIN users u ON u.id=c.user_id WHERE c.id=$1;

-- name: ModerationAccountDetail :one
SELECT u.id,u.nickname,u.email_verified,u.is_admin,u.blocked_at,u.blocked_by,u.block_reason,u.created_at,
 cp.display_name,cp.description
FROM users u LEFT JOIN creator_profiles cp ON cp.user_id=u.id WHERE u.id=$1;

-- name: ModerationProfileImage :one
SELECT * FROM profile_images WHERE user_id=$1 AND kind=$2;
