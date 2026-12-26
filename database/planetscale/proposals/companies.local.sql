-- Local PG17 proposal, separate from billing, Fellowship and monthly award authority.
BEGIN;
CREATE TABLE social.companies (
  representative uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  domain text NOT NULL CHECK (length(domain) BETWEEN 3 AND 180),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','declined','suspended')),
  reviewed_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CHECK (reviewed_by IS DISTINCT FROM representative)
);
CREATE UNIQUE INDEX company_domain_verified ON social.companies(domain) WHERE status='verified';
CREATE TABLE social.company_promotions (
  post_id uuid PRIMARY KEY REFERENCES content.posts(id) ON DELETE CASCADE,
  representative uuid NOT NULL REFERENCES social.companies(representative) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_promotions_author ON social.company_promotions(representative,created_at DESC);
-- Promotional text cannot be changed to ordinary public work after clearance.
CREATE FUNCTION social.keep_offer_private() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The existing privacy workflows redact and withdraw the post before erasing the account.
  IF NEW.visibility='private' AND NEW.moderation_state='blocked' AND NEW.published_at IS NULL
      AND NEW.body IN ('[deleted]', '[retention policy]') AND NEW.author_id=OLD.author_id THEN
    RETURN NEW;
  END IF;
  IF NEW.deleted_at IS NULL AND EXISTS (SELECT 1 FROM social.company_promotions o WHERE o.post_id=NEW.id)
     AND (NEW.visibility<>'followers' OR NEW.body IS DISTINCT FROM OLD.body OR NEW.author_id<>OLD.author_id)
  THEN RAISE EXCEPTION 'new_promotion_required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_promotion BEFORE UPDATE OF body, author_id, visibility ON content.posts
  FOR EACH ROW EXECUTE FUNCTION social.keep_offer_private();
GRANT USAGE ON SCHEMA social TO lythaus_admin;
GRANT SELECT, INSERT, UPDATE ON social.companies TO lythaus_runtime;
GRANT SELECT, INSERT ON social.company_promotions TO lythaus_runtime;
GRANT SELECT, UPDATE ON social.companies TO lythaus_admin;
GRANT SELECT ON social.company_promotions TO lythaus_admin, lythaus_jobs, lythaus_privacy;
GRANT SELECT, DELETE ON social.companies TO lythaus_jobs, lythaus_privacy;
COMMIT;
