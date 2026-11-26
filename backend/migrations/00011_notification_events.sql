-- +goose Up
CREATE TABLE notification_jobs (
    kind text NOT NULL CHECK (kind IN ('new_posts','author_blocked','author_deleted','subscription_expiring')),
    subject_id bigint NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','attention')),
    cursor bigint NOT NULL DEFAULT 0,
    cursor_time timestamptz,
    published_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    last_error text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (kind,subject_id)
);
CREATE INDEX notification_jobs_pending ON notification_jobs(available_at,created_at,kind,subject_id) WHERE status='pending';

-- Published posts predating the worker have already had their first publication.
-- Keep their markers alongside new jobs, including when a post is unpublished.
INSERT INTO notification_jobs(kind,subject_id,status)
SELECT 'new_posts',id,'done' FROM posts WHERE published_at IS NOT NULL;

CREATE TABLE notification_stopped_subscriptions (
    kind text NOT NULL CHECK (kind IN ('author_blocked','author_deleted')),
    author_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscriber_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscription_id bigint NOT NULL REFERENCES billing_agreements(id) ON DELETE CASCADE,
    PRIMARY KEY (kind,author_id,subscriber_id),
    FOREIGN KEY (kind,author_id) REFERENCES notification_jobs(kind,subject_id) ON DELETE CASCADE
);

CREATE TABLE notified_post_likes (
    post_id bigint NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (post_id,user_id)
);
CREATE INDEX notified_post_likes_user ON notified_post_likes(user_id);
INSERT INTO notified_post_likes(post_id,user_id)
SELECT l.post_id,l.user_id FROM post_likes l JOIN posts p ON p.id=l.post_id WHERE l.user_id<>p.author_id;

CREATE INDEX subscriptions_fanout ON subscriptions(author_id,subscriber_id)
    INCLUDE (starts_at,expires_at) WHERE revoked_at IS NULL;
CREATE INDEX billing_agreements_notification_expiring ON billing_agreements(paid_until,id)
    WHERE NOT auto_renew AND paid_until IS NOT NULL;

-- Keep the worker's post access limited to publication metadata and boolean access checks.
-- +goose StatementBegin
CREATE FUNCTION notification_publication_recipients(post_id bigint, after_user bigint, batch_size integer)
RETURNS TABLE(subscriber_id bigint, can_read boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
SELECT page.subscriber_id,post_readable(p,page.subscriber_id)::boolean AS can_read
FROM posts p CROSS JOIN LATERAL (
    SELECT sub.subscriber_id FROM subscriptions sub
    WHERE sub.author_id=p.author_id AND sub.subscriber_id>$2::bigint
     AND sub.subscriber_id<>p.author_id AND sub.revoked_at IS NULL AND sub.starts_at<=now() AND sub.expires_at>now()
    ORDER BY sub.subscriber_id LIMIT $3::integer
) page
WHERE p.id=$1
ORDER BY page.subscriber_id;
$$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION notification_publication_recipients(bigint,bigint,integer) FROM PUBLIC;

-- +goose Down
DROP FUNCTION notification_publication_recipients(bigint,bigint,integer);
DROP INDEX billing_agreements_notification_expiring, subscriptions_fanout;
DROP TABLE notified_post_likes, notification_stopped_subscriptions, notification_jobs;
