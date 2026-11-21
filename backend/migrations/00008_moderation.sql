-- +goose Up
DROP TRIGGER stop_billing_for_user ON users;
ALTER TABLE users
 ADD COLUMN blocked_at timestamptz,
 ADD COLUMN blocked_by bigint,
 ADD COLUMN block_reason text,
 ADD CONSTRAINT users_block_details CHECK (
  (blocked_by IS NULL AND block_reason IS NULL) OR
  (blocked_at IS NOT NULL AND blocked_by IS NOT NULL AND block_reason IS NOT NULL
   AND char_length(btrim(block_reason)) BETWEEN 10 AND 1000)
 );
ALTER TABLE posts
 ADD COLUMN hidden_at timestamptz,
 ADD COLUMN hidden_by bigint,
 ADD COLUMN hidden_reason text,
 ADD CONSTRAINT posts_hide_details CHECK (
  (hidden_at IS NULL AND hidden_by IS NULL AND hidden_reason IS NULL) OR
  (hidden_at IS NOT NULL AND hidden_by IS NOT NULL AND hidden_reason IS NOT NULL
   AND char_length(btrim(hidden_reason)) BETWEEN 10 AND 1000)
 );
ALTER TABLE post_comments
 ADD COLUMN hidden_at timestamptz,
 ADD COLUMN hidden_by bigint,
 ADD COLUMN hidden_reason text,
 ADD CONSTRAINT comments_hide_details CHECK (
  (hidden_at IS NULL AND hidden_by IS NULL AND hidden_reason IS NULL) OR
  (hidden_at IS NOT NULL AND hidden_by IS NOT NULL AND hidden_reason IS NOT NULL
   AND char_length(btrim(hidden_reason)) BETWEEN 10 AND 1000)
 );
ALTER TABLE payments ADD COLUMN moderation_hold boolean NOT NULL DEFAULT false;
CREATE INDEX billing_agreements_author_idx ON billing_agreements(author_id,id);

-- Historical references outlive deletion of content and accounts.
CREATE TABLE moderation_reports (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 target_type text NOT NULL CHECK (target_type IN ('post','comment','account')),
 target_id bigint NOT NULL CHECK (target_id > 0),
 reporter_id bigint NOT NULL CHECK (reporter_id > 0),
 reason text NOT NULL CHECK (reason IN ('spam','harassment','illegal_content','explicit_content','impersonation','other')),
 comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000 AND (reason <> 'other' OR btrim(comment) <> '')),
 evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
 closed_by bigint,
 closed_at timestamptz,
 close_reason text,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (
  (status='open' AND closed_at IS NULL AND closed_by IS NULL AND close_reason IS NULL) OR
  (status<>'open' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND close_reason IS NOT NULL
   AND char_length(btrim(close_reason)) BETWEEN 10 AND 1000)
 )
);
CREATE UNIQUE INDEX moderation_report_open ON moderation_reports(reporter_id,target_type,target_id) WHERE status='open';
CREATE INDEX moderation_report_queue ON moderation_reports(status,created_at,id);
CREATE INDEX moderation_report_target ON moderation_reports(target_type,target_id,created_at,id);
CREATE INDEX moderation_report_reporter ON moderation_reports(reporter_id,created_at);

CREATE TABLE moderation_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id bigint NOT NULL CHECK (actor_id > 0),
 action text NOT NULL CHECK (action IN (
  'report_resolved','report_dismissed','content_hidden','content_restored','account_blocked','account_unblocked'
 )),
 target_type text NOT NULL CHECK (target_type IN ('post','comment','account')),
 target_id bigint NOT NULL CHECK (target_id > 0),
 report_id bigint,
 reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
 details jsonb NOT NULL DEFAULT '{}' CHECK (
  jsonb_typeof(details)='object' AND NOT jsonb_path_exists(details, '$.* ? (@.type() != "number")')
 ),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moderation_audit_page ON moderation_audit(created_at DESC,id DESC);
CREATE INDEX moderation_audit_target ON moderation_audit(target_type,target_id,created_at DESC,id DESC);
CREATE INDEX moderation_audit_actor ON moderation_audit(actor_id,created_at DESC,id DESC);

-- +goose StatementBegin
CREATE FUNCTION protect_moderation_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'moderation audit is append-only' USING ERRCODE='check_violation';
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER protect_moderation_audit BEFORE UPDATE OR DELETE ON moderation_audit
 FOR EACH ROW EXECUTE FUNCTION protect_moderation_audit();

-- +goose StatementBegin
CREATE FUNCTION account_visible(blocked_at timestamptz, verified boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT blocked_at IS NULL AND verified;
$$;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE FUNCTION content_visible(hidden_at timestamptz, author_id bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT hidden_at IS NULL AND EXISTS(
  SELECT 1 FROM users u WHERE u.id=author_id AND account_visible(u.blocked_at,u.email_verified)
 );
$$;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION post_readable(p posts, viewer bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT content_visible(p.hidden_at,p.author_id)
 AND (p.published_at IS NOT NULL OR p.author_id=viewer)
 AND (viewer=0 OR EXISTS(
  SELECT 1 FROM users u WHERE u.id=viewer AND account_visible(u.blocked_at,u.email_verified)
 ))
 AND (p.author_id=viewer OR p.minimum_tier_id IS NULL OR EXISTS(
  SELECT 1 FROM subscriptions sub JOIN subscription_tiers granted ON granted.id=sub.tier_id
  JOIN subscription_tiers required ON required.id=p.minimum_tier_id
  WHERE sub.subscriber_id=viewer AND sub.author_id=p.author_id
   AND granted.author_id=p.author_id AND required.author_id=p.author_id
   AND granted.position>=required.position AND sub.revoked_at IS NULL
   AND sub.starts_at<=now() AND sub.expires_at>now()
 ));
$$;
-- +goose StatementEnd

CREATE VIEW moderation_targets WITH (security_invoker = true) AS
SELECT 'post'::text AS target_type,p.id AS target_id,p.author_id AS owner_id,u.nickname,
 p.title AS label,NULL::bigint AS post_id,
 CASE WHEN p.hidden_at IS NOT NULL THEN 'hidden'
      WHEN u.blocked_at IS NOT NULL THEN 'blocked'
      WHEN p.published_at IS NULL OR NOT content_visible(p.hidden_at,p.author_id) THEN 'unavailable'
      ELSE 'visible' END AS state
FROM posts p JOIN users u ON u.id=p.author_id
UNION ALL
SELECT 'comment',c.id,c.user_id,u.nickname,left(c.body,120),c.post_id,
 CASE WHEN c.hidden_at IS NOT NULL OR p.hidden_at IS NOT NULL THEN 'hidden'
      WHEN u.blocked_at IS NOT NULL OR author.blocked_at IS NOT NULL THEN 'blocked'
      WHEN p.published_at IS NULL OR NOT content_visible(c.hidden_at,c.user_id)
           OR NOT content_visible(p.hidden_at,p.author_id) THEN 'unavailable'
      ELSE 'visible' END
FROM post_comments c JOIN users u ON u.id=c.user_id JOIN posts p ON p.id=c.post_id
JOIN users author ON author.id=p.author_id
UNION ALL
SELECT 'account',u.id,u.id,u.nickname,COALESCE(cp.display_name,u.nickname),NULL::bigint,
 CASE WHEN u.blocked_at IS NOT NULL THEN 'blocked'
      WHEN cp.user_id IS NULL OR NOT account_visible(u.blocked_at,u.email_verified) THEN 'unavailable'
      ELSE 'visible' END
FROM users u LEFT JOIN creator_profiles cp ON cp.user_id=u.id;

-- Existing agreements serialize the billing worker with a block. Checkouts also
-- lock both user rows before creating agreements, so none can escape this update.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.blocked_at IS NULL AND NEW.blocked_at IS NOT NULL THEN
  DELETE FROM sessions WHERE user_id=NEW.id;
  PERFORM id FROM billing_agreements
   WHERE subscriber_id=NEW.id OR author_id=NEW.id ORDER BY id FOR UPDATE;
  UPDATE billing_agreements SET auto_renew=false,
   stopped_reason=CASE WHEN author_id=NEW.id THEN 'author_blocked'
                       WHEN stopped_reason='author_blocked' THEN stopped_reason
                       ELSE 'account_blocked' END,
   next_tier_id=NULL,next_price_kopecks=NULL
   WHERE subscriber_id=NEW.id OR author_id=NEW.id;
  UPDATE payments p SET
   status=CASE WHEN p.status='queued' AND p.first_sent_at IS NULL AND p.provider_id='' THEN 'canceled' ELSE p.status END,
   failure_code=CASE WHEN p.status='queued' AND p.first_sent_at IS NULL AND p.provider_id='' THEN a.stopped_reason ELSE p.failure_code END,
   completed_at=CASE WHEN p.status='queued' AND p.first_sent_at IS NULL AND p.provider_id='' THEN now() ELSE p.completed_at END,
   lease_until=now(), moderation_hold=true
   FROM billing_agreements a WHERE p.agreement_id=a.id AND (a.subscriber_id=NEW.id OR a.author_id=NEW.id)
     AND p.status IN ('queued','pending','review') AND p.completed_at IS NULL;
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER stop_billing_for_user AFTER UPDATE OF blocked_at ON users
 FOR EACH ROW EXECUTE FUNCTION stop_billing_for_user();
-- Migrate the legacy flag. Its original timestamp, actor and reason are unknown.
UPDATE users SET blocked_at=now() WHERE blocked;
ALTER TABLE users DROP COLUMN blocked;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
  UPDATE billing_agreements SET auto_renew=false,
   stopped_reason=CASE WHEN stopped_reason IN ('author_blocked','account_blocked') THEN stopped_reason ELSE 'tier_archived' END,
   next_tier_id=NULL,next_price_kopecks=NULL
   WHERE tier_id=NEW.id OR next_tier_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE users ADD COLUMN blocked boolean NOT NULL DEFAULT false;
UPDATE users SET blocked=(blocked_at IS NOT NULL);
DROP TRIGGER stop_billing_for_user ON users;
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
        UPDATE billing_agreements SET auto_renew=false, stopped_reason='tier_archived',
            next_tier_id=NULL,next_price_kopecks=NULL
        WHERE tier_id=NEW.id OR next_tier_id=NEW.id;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT OLD.blocked AND NEW.blocked THEN
        UPDATE billing_agreements SET auto_renew=false,stopped_reason='account_blocked',
            next_tier_id=NULL,next_price_kopecks=NULL
        WHERE subscriber_id=NEW.id OR author_id=NEW.id;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER stop_billing_for_user AFTER UPDATE OF blocked ON users
FOR EACH ROW EXECUTE FUNCTION stop_billing_for_user();
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION post_readable(p posts, viewer bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM users author WHERE author.id=p.author_id AND NOT author.blocked AND author.email_verified)
 AND (p.published_at IS NOT NULL OR p.author_id=viewer)
 AND (viewer=0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=viewer AND NOT u.blocked AND u.email_verified))
 AND (p.author_id=viewer OR p.minimum_tier_id IS NULL OR EXISTS(
  SELECT 1 FROM subscriptions sub JOIN subscription_tiers granted ON granted.id=sub.tier_id
  JOIN subscription_tiers required ON required.id=p.minimum_tier_id
  WHERE sub.subscriber_id=viewer AND sub.author_id=p.author_id
   AND granted.author_id=p.author_id AND required.author_id=p.author_id
   AND granted.position>=required.position AND sub.revoked_at IS NULL
   AND sub.starts_at<=now() AND sub.expires_at>now()
 ));
$$;
-- +goose StatementEnd
DROP VIEW moderation_targets;
DROP FUNCTION content_visible(timestamptz,bigint);
DROP FUNCTION account_visible(timestamptz,boolean);
DROP TABLE moderation_audit,moderation_reports;
DROP FUNCTION protect_moderation_audit();
DROP INDEX billing_agreements_author_idx;
ALTER TABLE payments DROP COLUMN moderation_hold;
ALTER TABLE post_comments DROP COLUMN hidden_at,DROP COLUMN hidden_by,DROP COLUMN hidden_reason;
ALTER TABLE posts DROP COLUMN hidden_at,DROP COLUMN hidden_by,DROP COLUMN hidden_reason;
ALTER TABLE users DROP COLUMN blocked_at,DROP COLUMN blocked_by,DROP COLUMN block_reason;
