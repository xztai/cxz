-- +goose Up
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

-- +goose Down
DROP TRIGGER protect_tier_order ON subscription_tiers;
DROP FUNCTION protect_tier_order();

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION protect_used_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.used_at IS NOT NULL THEN
            RAISE EXCEPTION 'used tier must be archived' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.author_id <> OLD.author_id OR (OLD.used_at IS NOT NULL AND
       (NEW.position <> OLD.position OR NEW.used_at IS DISTINCT FROM OLD.used_at)) OR
       (OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at) THEN
        RAISE EXCEPTION 'tier history is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
