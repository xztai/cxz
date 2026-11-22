-- +goose Up
ALTER TABLE users
 ADD COLUMN deleted_at timestamptz,
 ADD CONSTRAINT users_deleted_credentials CHECK (
  deleted_at IS NULL OR (NOT email_verified AND password_hash='' AND email='deleted:' || id::text)
 );

ALTER TABLE sessions
 ADD COLUMN public_id text NOT NULL DEFAULT gen_random_uuid()::text UNIQUE,
 ADD COLUMN last_used_at timestamptz,
 ADD COLUMN user_agent text NOT NULL DEFAULT '' CHECK (char_length(user_agent) <= 512);
UPDATE sessions SET last_used_at=created_at;
ALTER TABLE sessions ALTER COLUMN last_used_at SET DEFAULT now(), ALTER COLUMN last_used_at SET NOT NULL;

ALTER TABLE action_tokens DROP CONSTRAINT action_tokens_purpose_check,
 ADD CONSTRAINT action_tokens_purpose_check CHECK (purpose IN ('verify','reset','email_change'));
CREATE TABLE pending_email_changes (
 user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE REFERENCES action_tokens(token_hash) ON DELETE CASCADE,
 new_email text NOT NULL CHECK (new_email=lower(new_email) AND octet_length(new_email)<=254)
);

CREATE TABLE current_password_failures (
 user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 failed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX current_password_failures_user ON current_password_failures(user_id,failed_at);
CREATE INDEX current_password_failures_expiry ON current_password_failures(failed_at);

ALTER TABLE mail_outbox DROP CONSTRAINT mail_outbox_kind_check,
 ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN ('action','billing','security'));
CREATE INDEX mail_outbox_recipient_user ON mail_outbox(recipient_user_id) WHERE recipient_user_id IS NOT NULL;

CREATE TABLE account_media_deletions (
 object_key text PRIMARY KEY,
 available_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_media_deletions_due ON account_media_deletions(available_at,object_key);

CREATE INDEX post_comments_user_idx ON post_comments(user_id);
CREATE INDEX post_likes_user_idx ON post_likes(user_id);
CREATE INDEX post_media_author_idx ON post_media(author_id);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
  UPDATE billing_agreements SET auto_renew=false,
   stopped_reason=CASE WHEN stopped_reason IN ('author_blocked','account_blocked','author_deleted','account_deleted')
                       THEN stopped_reason ELSE 'tier_archived' END,
   next_tier_id=NULL,next_price_kopecks=NULL
   WHERE tier_id=NEW.id OR next_tier_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION stop_billing_for_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
  UPDATE billing_agreements SET auto_renew=false,
   stopped_reason=CASE WHEN stopped_reason IN ('author_blocked','account_blocked')
                       THEN stopped_reason ELSE 'tier_archived' END,
   next_tier_id=NULL,next_price_kopecks=NULL
   WHERE tier_id=NEW.id OR next_tier_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd

DROP INDEX post_comments_user_idx, post_likes_user_idx, post_media_author_idx;
DROP TABLE account_media_deletions, current_password_failures, pending_email_changes;
DROP INDEX mail_outbox_recipient_user;
DELETE FROM mail_outbox WHERE kind='security' OR token_hash IN (
 SELECT token_hash FROM action_tokens WHERE purpose='email_change'
);
ALTER TABLE mail_outbox DROP CONSTRAINT mail_outbox_kind_check,
 ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN ('action','billing'));
DELETE FROM action_tokens WHERE purpose='email_change';
ALTER TABLE action_tokens DROP CONSTRAINT action_tokens_purpose_check,
 ADD CONSTRAINT action_tokens_purpose_check CHECK (purpose IN ('verify','reset'));
ALTER TABLE sessions DROP COLUMN public_id, DROP COLUMN last_used_at, DROP COLUMN user_agent;
ALTER TABLE users DROP CONSTRAINT users_deleted_credentials, DROP COLUMN deleted_at;
