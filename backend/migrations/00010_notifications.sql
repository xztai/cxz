-- +goose Up
CREATE TABLE notifications (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type text NOT NULL,
    category text NOT NULL CHECK (category IN ('content','interactions','audience','billing','moderation','security')),
    count bigint NOT NULL DEFAULT 1 CHECK (count > 0),
    params jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object' AND octet_length(params::text) <= 2048),
    group_key text CHECK (octet_length(group_key) BETWEEN 1 AND 128),
    dedupe_key text CHECK (octet_length(dedupe_key) BETWEEN 1 AND 128),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    read_at timestamptz,
    CHECK (group_key IS NULL OR dedupe_key IS NULL)
);
CREATE INDEX notifications_list ON notifications(user_id,updated_at DESC,id DESC);
CREATE INDEX notifications_unread ON notifications(user_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX notifications_unread_group ON notifications(user_id,group_key)
    WHERE read_at IS NULL AND group_key IS NOT NULL;
CREATE UNIQUE INDEX notifications_dedupe ON notifications(user_id,dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_dedupe_prefix ON notifications(dedupe_key text_pattern_ops) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_activity ON notifications(updated_at,id);
CREATE INDEX notifications_read_activity ON notifications(updated_at,id) WHERE read_at IS NOT NULL;

CREATE TABLE notification_preferences (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (category IN ('content','interactions','audience','billing','moderation','security')),
    enabled boolean NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (user_id,category),
    CHECK (enabled OR category IN ('content','interactions','audience'))
);

-- +goose Down
DROP TABLE notification_preferences, notifications;
