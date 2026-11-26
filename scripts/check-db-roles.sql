\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
 migrator oid := 'etheyl_migrator'::regrole;
 table_name text;
 function_signature text;
 table_oid oid;
 owner_oid oid;
 sequence_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY[
  'users', 'sessions', 'action_tokens', 'mail_outbox', 'rate_limits',
  'creator_profiles', 'profile_images', 'subscription_tiers', 'posts', 'post_media',
  'subscriptions', 'billing_agreements', 'payments', 'post_likes', 'post_comments',
  'moderation_reports', 'moderation_audit', 'goose_db_version',
  'pending_email_changes', 'current_password_failures', 'account_media_deletions',
  'notifications', 'notification_preferences', 'notification_jobs', 'notification_stopped_subscriptions', 'notified_post_likes'
 ] LOOP
  SELECT c.oid, c.relowner INTO table_oid, owner_oid
   FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
   AND c.relname = table_name;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Missing application table public.%', table_name;
  END IF;
  IF owner_oid <> migrator THEN
   RAISE EXCEPTION 'Application table public.% must be owned by etheyl_migrator', table_name;
  END IF;

  -- Each application identity column, including goose's, must still have an owned sequence.
  IF table_name IN ('users', 'mail_outbox', 'subscription_tiers', 'posts', 'post_media',
                    'billing_agreements', 'notifications', 'post_comments', 'moderation_reports', 'moderation_audit', 'goose_db_version')
     AND pg_get_serial_sequence(format('public.%I', table_name), 'id') IS NULL THEN
   RAISE EXCEPTION 'Missing owned sequence for public.%.id', table_name;
  END IF;
  SELECT s.oid::regclass::text INTO sequence_name
   FROM pg_depend d JOIN pg_class s ON s.oid = d.objid
   WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
   AND d.refobjid = table_oid AND d.refobjsubid > 0 AND d.deptype IN ('a', 'i')
   AND s.relkind = 'S' AND s.relowner <> migrator
   LIMIT 1;
  IF FOUND THEN
   RAISE EXCEPTION 'Sequence % must be owned by etheyl_migrator', sequence_name;
  END IF;
 END LOOP;

 FOREACH function_signature IN ARRAY ARRAY[
  'public.protect_used_tier()', 'public.mark_referenced_tier()',
  'public.stop_billing_for_tier()', 'public.stop_billing_for_user()',
  'public.post_readable(public.posts,bigint)', 'public.account_visible(timestamptz,boolean)',
  'public.content_visible(timestamptz,bigint)', 'public.protect_moderation_audit()',
  'public.notification_publication_recipients(bigint,bigint,integer)'
 ] LOOP
  SELECT p.proowner INTO owner_oid
   FROM pg_proc p WHERE p.oid = to_regprocedure(function_signature) AND p.prokind = 'f';
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Missing application function %', function_signature;
  END IF;
  IF owner_oid <> migrator THEN
   RAISE EXCEPTION 'Application function % must be owned by etheyl_migrator', function_signature;
  END IF;
 END LOOP;
 IF has_function_privilege('etheyl_api', 'public.notification_publication_recipients(bigint,bigint,integer)', 'EXECUTE') THEN
  RAISE EXCEPTION 'API unexpectedly can run the publication fan-out selection';
 END IF;
 IF NOT EXISTS (SELECT FROM pg_class WHERE oid=to_regclass('public.moderation_targets')
                AND relkind='v' AND relowner=migrator) THEN
  RAISE EXCEPTION 'Moderation view must be owned by etheyl_migrator';
 END IF;
END $$;
SET LOCAL ROLE etheyl_migrator;
ALTER TABLE public.payments ADD COLUMN restore_ownership_probe boolean;
RESET ROLE;
SET LOCAL ROLE etheyl_api;
SELECT user_id, display_name FROM creator_profiles LIMIT 0;
SELECT user_id, object_key FROM profile_images LIMIT 0;
SELECT id, author_id, price_kopecks FROM subscription_tiers LIMIT 0;
SELECT id, body_markdown FROM posts LIMIT 0;
SELECT post_id,user_id FROM post_likes LIMIT 0;
SELECT id,body FROM post_comments LIMIT 0;
SELECT id, object_key FROM post_media LIMIT 0;
SELECT subscriber_id, tier_id FROM subscriptions LIMIT 0;
SELECT id,status FROM payments LIMIT 0;
SELECT id,auto_renew FROM billing_agreements LIMIT 0;
SELECT id,evidence FROM moderation_reports LIMIT 0;
SELECT id,reason FROM moderation_audit LIMIT 0;
SELECT state FROM moderation_targets LIMIT 0;
SELECT id,params FROM notifications LIMIT 0;
SELECT enabled FROM notification_preferences LIMIT 0;
INSERT INTO notification_jobs(kind,subject_id)
 SELECT 'new_posts',1 WHERE false ON CONFLICT DO NOTHING;
INSERT INTO notified_post_likes(post_id,user_id) SELECT 1,1 WHERE false ON CONFLICT DO NOTHING;
DELETE FROM mail_outbox WHERE recipient_user_id IS NULL AND token_hash='' AND recipient='' AND kind='action' AND false;
SELECT new_email FROM pending_email_changes LIMIT 0;
DELETE FROM current_password_failures WHERE user_id=0;
INSERT INTO account_media_deletions(object_key) SELECT '' WHERE false ON CONFLICT DO NOTHING;
UPDATE post_comments SET hidden_at=NULL,hidden_by=NULL,hidden_reason=NULL WHERE false;
UPDATE moderation_reports SET status=status WHERE false;
UPDATE subscriptions SET expires_at=expires_at WHERE false;
UPDATE creator_profiles SET updated_at=now() WHERE false;
UPDATE profile_images SET updated_at=now() WHERE false;
UPDATE subscription_tiers SET name=name WHERE false;
DO $$
BEGIN
 BEGIN
  UPDATE moderation_audit SET reason=reason WHERE false;
  RAISE EXCEPTION 'API unexpectedly can change moderation audit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  CREATE TABLE public.forbidden_api_ddl (id integer);
  RAISE EXCEPTION 'API unexpectedly has DDL permission';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM body FROM mail_outbox LIMIT 1;
  RAISE EXCEPTION 'API unexpectedly can read outbox bodies';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
SET LOCAL ROLE etheyl_worker;
SELECT object_key FROM profile_images LIMIT 0;
SELECT id,email,blocked_at FROM users LIMIT 0;
SELECT id FROM users WHERE false FOR SHARE;
SELECT p.id,u.id FROM posts p JOIN users u ON u.id=p.author_id
 WHERE p.published_at IS NOT NULL AND p.hidden_at IS NULL AND u.deleted_at IS NULL AND false FOR SHARE OF p,u;
SELECT subscriber_id,can_read FROM notification_publication_recipients(0,0,1);
SELECT kind FROM notification_jobs WHERE false FOR UPDATE SKIP LOCKED;
SELECT enabled FROM notification_preferences LIMIT 0;
INSERT INTO notifications(user_id,type,category,params)
 SELECT 1,'new_posts','content','{}'::jsonb WHERE false;
DELETE FROM notification_stopped_subscriptions WHERE false;
SELECT id,status FROM payments LIMIT 0;
SELECT id,auto_renew FROM billing_agreements LIMIT 0;
UPDATE subscriptions SET expires_at=expires_at WHERE false;
SELECT object_key, thumbnail_key FROM post_media LIMIT 0;
UPDATE post_media SET state=state WHERE false;
UPDATE account_media_deletions SET available_at=now() WHERE false;
DELETE FROM current_password_failures WHERE failed_at<now() AND false;
DO $$
BEGIN
 BEGIN
  CREATE TABLE public.forbidden_worker_ddl (id integer);
  RAISE EXCEPTION 'worker unexpectedly has DDL permission';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM password_hash FROM users LIMIT 1;
  RAISE EXCEPTION 'worker unexpectedly can read password hashes';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM evidence FROM moderation_reports LIMIT 1;
  RAISE EXCEPTION 'worker unexpectedly can read moderation evidence';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM body_markdown FROM posts LIMIT 1;
  RAISE EXCEPTION 'worker unexpectedly can read post bodies';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  UPDATE users SET is_admin=true WHERE false;
  RAISE EXCEPTION 'worker unexpectedly can change users';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
ROLLBACK;
