-- +goose Up
-- Existing duplicate active prices must be resolved by the authors before migrating.
CREATE UNIQUE INDEX subscription_tiers_active_price_unique
    ON subscription_tiers(author_id, price_kopecks) WHERE archived_at IS NULL;
CREATE INDEX subscriptions_active_author_idx ON subscriptions(author_id, expires_at) WHERE revoked_at IS NULL;

DROP TRIGGER protect_tier_order ON subscription_tiers;
DROP FUNCTION protect_tier_order();
DROP INDEX subscription_tiers_author_idx;
ALTER TABLE subscription_tiers DROP COLUMN position;
CREATE INDEX subscription_tiers_author_price_idx ON subscription_tiers(author_id, price_kopecks DESC, id DESC);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION protect_used_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.used_at IS NOT NULL THEN
            RAISE EXCEPTION 'used tier must be archived' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.author_id <> OLD.author_id OR
       (OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at) OR
       (OLD.archived_at IS NOT NULL AND NEW.archived_at IS NOT NULL AND NEW.archived_at <> OLD.archived_at) THEN
        RAISE EXCEPTION 'tier history is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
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
   AND (granted.id=required.id OR granted.price_kopecks>=required.price_kopecks) AND sub.revoked_at IS NULL
   AND sub.starts_at<=now() AND sub.expires_at>now()
 ));
$$;
-- +goose StatementEnd

-- +goose Down
DROP INDEX subscriptions_active_author_idx;
DROP INDEX subscription_tiers_active_price_unique;
DROP INDEX subscription_tiers_author_price_idx;

-- The former manual order is unavailable. Rebuild the legacy column in price order.
ALTER TABLE subscription_tiers ADD COLUMN position integer;
WITH ranked AS (
    SELECT id, row_number() OVER (PARTITION BY author_id ORDER BY price_kopecks, id)::integer AS rank
    FROM subscription_tiers
)
UPDATE subscription_tiers t SET position=ranked.rank FROM ranked WHERE t.id=ranked.id;
ALTER TABLE subscription_tiers
    ALTER COLUMN position SET NOT NULL,
    ADD CHECK (position > 0),
    ADD UNIQUE (author_id, position) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX subscription_tiers_author_idx ON subscription_tiers(author_id, position);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION protect_used_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.used_at IS NOT NULL THEN
            RAISE EXCEPTION 'used tier must be archived' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.author_id <> OLD.author_id OR
       (OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at) OR
       (OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at) THEN
        RAISE EXCEPTION 'tier history is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION protect_tier_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM subscription_tiers t
        LEFT JOIN previous_tiers previous ON previous.id = t.id
        WHERE t.author_id IN (
            SELECT before.author_id FROM previous_tiers before
            JOIN updated_tiers after ON after.id = before.id
            WHERE before.position <> after.position
              AND (before.used_at IS NOT NULL OR before.archived_at IS NOT NULL)
        )
        AND CASE WHEN previous.id IS NOT NULL THEN previous.used_at IS NOT NULL OR previous.archived_at IS NOT NULL
                 ELSE t.used_at IS NOT NULL OR t.archived_at IS NOT NULL END
        GROUP BY t.author_id
        HAVING array_agg(t.id ORDER BY t.position, t.id) IS DISTINCT FROM
               array_agg(t.id ORDER BY COALESCE(previous.position, t.position), t.id)
    ) THEN
        RAISE EXCEPTION 'protected tier order is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER protect_tier_order AFTER UPDATE ON subscription_tiers
    REFERENCING OLD TABLE AS previous_tiers NEW TABLE AS updated_tiers
    FOR EACH STATEMENT EXECUTE FUNCTION protect_tier_order();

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
