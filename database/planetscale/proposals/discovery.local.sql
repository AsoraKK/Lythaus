-- Local PG17 candidate only. No production grants or flag changes.
BEGIN;
CREATE TABLE feed.discovery_preferences (
  user_id uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object' AND octet_length(settings::text)<=32768),
  revision int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE feed.discovery_windows (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  revision int NOT NULL,
  remaining uuid[] NOT NULL CHECK (cardinality(remaining)<=200),
  boundary_id uuid NOT NULL,
  boundary_time timestamptz NOT NULL,
  more boolean NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour'
);
CREATE INDEX discovery_window_expiry ON feed.discovery_windows(expires_at);
CREATE INDEX discovery_window_owner ON feed.discovery_windows(user_id);
CREATE TABLE feed.discovery_receipts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES content.posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  bucket smallint NOT NULL CHECK(bucket BETWEEN 1 AND 5),
  position smallint NOT NULL CHECK(position BETWEEN 1 AND 50),
  issued_at timestamptz NOT NULL DEFAULT now(),
  visible_at timestamptz,
  UNIQUE(user_id,post_id)
);
CREATE INDEX discovery_receipt_expiry ON feed.discovery_receipts(issued_at);
CREATE INDEX discovery_visible_level ON feed.discovery_receipts(visible_at,bucket);
CREATE INDEX discovery_visible_author ON feed.discovery_receipts(author_id,visible_at);

-- No direct access for public roles. Searchable rows must also pass current
-- author, visibility, declaration, mute and block checks at every read.
CREATE TABLE feed.discovery_search (
  post_id uuid PRIMARY KEY REFERENCES content.posts(id) ON DELETE CASCADE,
  published_at timestamptz NOT NULL,
  document tsvector NOT NULL,
  format text NOT NULL DEFAULT 'text' CHECK(format IN ('text','image','video','article','artwork'))
);
CREATE INDEX discovery_terms ON feed.discovery_search USING gin(document);
CREATE INDEX discovery_order ON feed.discovery_search(published_at DESC,post_id DESC);
CREATE FUNCTION feed.sync_discovery_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.visibility='public' AND NEW.moderation_state='allowed' AND NEW.deleted_at IS NULL AND NEW.published_at IS NOT NULL THEN
    INSERT INTO feed.discovery_search(post_id,published_at,document)
    VALUES (NEW.id,NEW.published_at,to_tsvector('simple',NEW.body))
    ON CONFLICT (post_id) DO UPDATE SET published_at=EXCLUDED.published_at,document=EXCLUDED.document;
  ELSE
    DELETE FROM feed.discovery_search WHERE post_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER discovery_search_changes AFTER INSERT OR UPDATE OF body,visibility,moderation_state,deleted_at,published_at
ON content.posts FOR EACH ROW EXECUTE FUNCTION feed.sync_discovery_search();
INSERT INTO feed.discovery_search(post_id,published_at,document)
 SELECT id,published_at,to_tsvector('simple',body) FROM content.posts
 WHERE visibility='public' AND moderation_state='allowed' AND deleted_at IS NULL AND published_at IS NOT NULL;
CREATE FUNCTION feed.expire_discovery_data() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM feed.discovery_windows WHERE expires_at<=now();
  DELETE FROM feed.discovery_receipts WHERE issued_at<=now()-interval '24 hours';
END $$;
REVOKE ALL ON FUNCTION feed.expire_discovery_data() FROM PUBLIC;
GRANT USAGE ON SCHEMA feed TO lythaus_privacy, lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON feed.discovery_preferences, feed.discovery_receipts TO lythaus_runtime;
GRANT SELECT, INSERT, DELETE ON feed.discovery_windows TO lythaus_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE ON feed.discovery_search TO lythaus_runtime, lythaus_jobs, lythaus_admin, lythaus_privacy;
GRANT SELECT, DELETE ON feed.discovery_preferences, feed.discovery_receipts, feed.discovery_windows TO lythaus_jobs, lythaus_privacy;
GRANT EXECUTE ON FUNCTION feed.expire_discovery_data() TO lythaus_privacy;
COMMIT;
