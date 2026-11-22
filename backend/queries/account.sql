-- name: ActiveAccountSession :one
SELECT EXISTS(SELECT 1 FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>statement_timestamp());

-- name: ListActiveSessions :many
SELECT s.public_id,s.created_at,s.last_used_at,s.user_agent,(s.token_hash=sqlc.arg(current_hash))::boolean AS current_session
FROM sessions s WHERE s.user_id=sqlc.arg(user_id) AND s.expires_at>statement_timestamp()
AND EXISTS (SELECT 1 FROM sessions c WHERE c.user_id=s.user_id AND c.token_hash=sqlc.arg(current_hash)
 AND c.expires_at>statement_timestamp())
ORDER BY s.created_at DESC,s.public_id;

-- name: RevokePublicSession :one
DELETE FROM sessions WHERE user_id=sqlc.arg(user_id) AND public_id=sqlc.arg(public_id) AND expires_at>statement_timestamp()
RETURNING (token_hash=sqlc.arg(current_hash))::boolean AS current_session;

-- name: RevokeOtherSessions :execrows
DELETE FROM sessions WHERE user_id=sqlc.arg(user_id) AND token_hash<>sqlc.arg(current_hash) AND expires_at>statement_timestamp();

-- name: RevokeAllOtherSessions :exec
DELETE FROM sessions WHERE user_id=sqlc.arg(user_id) AND token_hash<>sqlc.arg(current_hash);

-- name: CurrentPasswordFailures :one
SELECT count(*) AS failures,
 COALESCE(ceil(extract(epoch FROM min(failed_at)+interval '15 minutes'-statement_timestamp())),0)::integer AS retry_after
FROM current_password_failures WHERE user_id=$1 AND failed_at>statement_timestamp()-interval '15 minutes';

-- name: RecordCurrentPasswordFailure :exec
INSERT INTO current_password_failures(user_id) VALUES ($1);

-- name: CleanupCurrentPasswordFailures :exec
DELETE FROM current_password_failures WHERE failed_at<=statement_timestamp()-interval '15 minutes';

-- name: ClearCurrentPasswordFailures :exec
DELETE FROM current_password_failures WHERE user_id=$1;

-- name: PendingEmail :one
SELECT p.new_email FROM pending_email_changes p JOIN action_tokens t USING(token_hash)
WHERE p.user_id=$1 AND t.expires_at>statement_timestamp();

-- name: PutPendingEmailChange :exec
INSERT INTO pending_email_changes(user_id,token_hash,new_email) VALUES($1,$2,$3);

-- name: CancelPendingEmailChange :execrows
DELETE FROM action_tokens WHERE user_id=$1 AND purpose='email_change' AND expires_at>statement_timestamp();

-- name: DeleteEmailChangeToken :exec
DELETE FROM action_tokens WHERE user_id=$1 AND purpose='email_change';

-- name: RevokeActionTokens :exec
DELETE FROM action_tokens WHERE user_id=$1;

-- name: ConfirmNewEmail :exec
UPDATE users SET email=$2,email_verified=true WHERE id=$1;

-- name: QueueEmailChangeConfirmation :exec
INSERT INTO mail_outbox(recipient,subject,body,token_hash,expires_at)
SELECT sqlc.arg(recipient)::text,sqlc.arg(subject)::text,sqlc.arg(body)::text,sqlc.arg(token_hash)::text,sqlc.arg(expires_at)::timestamptz
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email=sqlc.arg(recipient));

-- name: QueueSecurityMail :exec
INSERT INTO mail_outbox(recipient,subject,body,token_hash,expires_at,kind)
VALUES($1,$2,$3,'',now()+interval '7 days','security');

-- name: DeleteAccountAuthMail :exec
DELETE FROM mail_outbox WHERE recipient_user_id=sqlc.arg(user_id)::bigint
 OR (kind='action' AND recipient=sqlc.arg(email))
 OR token_hash IN (SELECT token_hash FROM action_tokens WHERE user_id=sqlc.arg(user_id)::bigint);

-- name: QueueAccountMediaDeletions :exec
INSERT INTO account_media_deletions(object_key,available_at)
SELECT i.object_key,now() FROM profile_images i WHERE i.user_id=sqlc.arg(user_id)
UNION ALL
SELECT m.object_key,now()+make_interval(secs=>CASE WHEN m.state='uploading' THEN sqlc.arg(upload_seconds)::integer ELSE 0 END)
FROM post_media m WHERE m.author_id=sqlc.arg(user_id)
UNION ALL
SELECT m.thumbnail_key,now()+make_interval(secs=>CASE WHEN m.state='uploading' THEN sqlc.arg(upload_seconds)::integer ELSE 0 END)
FROM post_media m WHERE m.author_id=sqlc.arg(user_id) AND m.thumbnail_key<>''
ON CONFLICT DO NOTHING;

-- name: DeleteAccountPostMedia :exec
DELETE FROM post_media WHERE author_id=$1;

-- name: DeleteAccountProfileImages :exec
DELETE FROM profile_images WHERE user_id=$1;

-- name: DeleteAccountPosts :exec
DELETE FROM posts WHERE author_id=$1;

-- name: DeleteAccountComments :exec
DELETE FROM post_comments WHERE user_id=$1;

-- name: DeleteAccountLikes :exec
DELETE FROM post_likes WHERE user_id=$1;

-- name: DeleteAccountUnusedTiers :exec
DELETE FROM subscription_tiers t WHERE t.author_id=$1 AND t.used_at IS NULL
AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.author_id=t.author_id AND s.tier_id=t.id)
AND NOT EXISTS (SELECT 1 FROM billing_agreements a WHERE a.author_id=t.author_id AND (a.tier_id=t.id OR a.next_tier_id=t.id))
AND NOT EXISTS (SELECT 1 FROM payments p JOIN billing_agreements a ON a.id=p.agreement_id WHERE a.author_id=t.author_id AND p.tier_id=t.id);

-- name: AnonymizeAccountTiers :exec
UPDATE subscription_tiers SET name='Удалённый уровень',description='',archived_at=COALESCE(archived_at,now())
WHERE author_id=$1;

-- name: DeleteEmptyAccountProfile :exec
DELETE FROM creator_profiles p WHERE p.user_id=$1
AND NOT EXISTS(SELECT 1 FROM subscription_tiers WHERE author_id=p.user_id)
AND NOT EXISTS(SELECT 1 FROM billing_agreements WHERE author_id=p.user_id)
AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE author_id=p.user_id);

-- name: AnonymizeAccountProfile :exec
UPDATE creator_profiles SET display_name='Удалённый автор',description='',updated_at=now() WHERE user_id=$1;

-- name: MarkAccountDeleted :exec
UPDATE users SET deleted_at=now(),email='deleted:' || id::text,email_verified=false,password_hash='',name='Удалённый аккаунт'
WHERE id=$1;

-- name: ClaimAccountMediaDeletions :many
UPDATE account_media_deletions SET available_at=now()+interval '1 minute' WHERE object_key IN (
 SELECT object_key FROM account_media_deletions WHERE available_at<=now()
 ORDER BY available_at,object_key LIMIT 100 FOR UPDATE SKIP LOCKED
) RETURNING object_key;

-- name: CompleteAccountMediaDeletion :exec
DELETE FROM account_media_deletions WHERE object_key=$1;
