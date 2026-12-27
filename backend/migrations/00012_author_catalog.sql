-- +goose Up
ALTER TABLE creator_profiles ADD COLUMN category text NOT NULL DEFAULT ''
    CHECK (category IN ('', 'illustration', '3d', 'design', 'photo', 'music', 'writing', 'crafts', 'blogs'));
CREATE INDEX posts_author_catalog ON posts(author_id, published_at DESC, id DESC)
    WHERE published_at IS NOT NULL AND hidden_at IS NULL;

-- +goose Down
DROP INDEX posts_author_catalog;
ALTER TABLE creator_profiles DROP COLUMN category;
