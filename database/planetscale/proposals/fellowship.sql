-- Offline proposal only. No enrolment, moderation clearance or publication.
-- Apply once to a disposable PostgreSQL 17 baseline. Historical Editorial rows
-- are not promoted to this programme by the presence of a matching identifier.
BEGIN;

ALTER TABLE editorial.applications
  ADD COLUMN specialty text,
  ADD COLUMN appeal_of uuid REFERENCES editorial.applications(id) ON DELETE CASCADE,
  ADD COLUMN appeal_statement text,
  ADD CONSTRAINT fellowship_appeal_has_statement CHECK ((appeal_of IS NULL) = (appeal_statement IS NULL));
CREATE UNIQUE INDEX fellowship_one_open ON editorial.applications (user_id)
  WHERE specialty IS NOT NULL AND state = 'submitted';
CREATE UNIQUE INDEX fellowship_one_appeal ON editorial.applications (appeal_of)
  WHERE appeal_of IS NOT NULL;
CREATE INDEX fellowship_by_member ON editorial.applications(user_id, created_at DESC)
  WHERE specialty IS NOT NULL;

-- Explicit commissioning of specialist reviewers. Neither payment nor a member
-- role adds a person to the pool. Coordinates the initial independent panel.
CREATE TABLE editorial.fellowship_reviewers (
  reviewer_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  specialty text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  PRIMARY KEY (reviewer_id, specialty)
);
CREATE TABLE editorial.fellowship_assignments (
  application_id uuid NOT NULL REFERENCES editorial.applications(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('assigned', 'recused', 'reviewed')),
  PRIMARY KEY (application_id, reviewer_id)
);
CREATE INDEX fellowship_assignee ON editorial.fellowship_assignments (reviewer_id, state);
ALTER TABLE editorial.memberships ADD COLUMN specialty text;

-- Drafts never become visible merely because they exist. A separate,
-- restricted clearance transaction binds each exact revision to a distinct
-- already released, human-authored public post after the publishing pipeline.
CREATE TABLE editorial.fellowship_reports (
  id uuid PRIMARY KEY,
  author_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  specialty text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fellowship_reports_author ON editorial.fellowship_reports(author_id, created_at DESC);
CREATE TABLE editorial.fellowship_revisions (
  id uuid PRIMARY KEY,
  report_id uuid NOT NULL REFERENCES editorial.fellowship_reports(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  title text NOT NULL,
  article text NOT NULL,
  method text NOT NULL,
  sources jsonb NOT NULL CHECK (jsonb_typeof(sources) = 'array'),
  disclosures text NOT NULL,
  correction text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_id, version),
  CHECK ((version = 1) = (correction IS NULL))
);
CREATE TABLE editorial.fellowship_releases (
  revision_id uuid PRIMARY KEY REFERENCES editorial.fellowship_revisions(id) ON DELETE CASCADE,
  post_id uuid NOT NULL UNIQUE REFERENCES content.posts(id),
  published_at timestamptz NOT NULL DEFAULT now()
);

-- Erasure proceeds through the existing legal-hold-aware deletion workflow.
-- Keep historic Editorial cases outside the Fellowship deletion predicate.
CREATE FUNCTION editorial.erase_fellowship_records() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM editorial.fellowship_reports WHERE author_id=NEW.id;
  DELETE FROM editorial.fellowship_reviewers WHERE reviewer_id=NEW.id;
  DELETE FROM editorial.fellowship_assignments WHERE reviewer_id=NEW.id;
  DELETE FROM editorial.peer_reviews v USING editorial.applications a
    WHERE v.application_id=a.id AND a.specialty IS NOT NULL AND v.reviewer_id=NEW.id;
  DELETE FROM editorial.applications WHERE user_id=NEW.id AND specialty IS NOT NULL;
  DELETE FROM editorial.membership_events WHERE user_id=NEW.id AND event_type LIKE 'fellowship.%';
  DELETE FROM editorial.memberships WHERE user_id=NEW.id AND policy_version='fellowship-v1';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION editorial.erase_fellowship_records() FROM PUBLIC;
CREATE TRIGGER fellowship_subject_erasure BEFORE UPDATE OF status,deleted_at ON identity.users
  FOR EACH ROW WHEN (NEW.status='deleted' OR NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION editorial.erase_fellowship_records();
-- Public Worker access is limited to Fellowship rows. No direct writes to
-- historical applications, the professional register, reviewer roster or releases.
CREATE VIEW editorial.fellowship_applications WITH (security_barrier=true) AS
  SELECT id,user_id,specialty,appeal_of,appeal_statement,state,resolved_at,created_at
  FROM editorial.applications WHERE specialty IS NOT NULL WITH LOCAL CHECK OPTION;
CREATE VIEW editorial.fellowship_samples WITH (security_barrier=true) AS
  SELECT id,application_id,title,url FROM editorial.portfolio_items p
  WHERE EXISTS (SELECT 1 FROM editorial.fellowship_applications a WHERE a.id=p.application_id)
  WITH LOCAL CHECK OPTION;
CREATE VIEW editorial.fellowship_votes WITH (security_barrier=true) AS
  SELECT id,application_id,reviewer_id,outcome,reason FROM editorial.peer_reviews v
  WHERE EXISTS (SELECT 1 FROM editorial.fellowship_applications a WHERE a.id=v.application_id)
  WITH LOCAL CHECK OPTION;

-- FOR SHARE needs update privileges in PostgreSQL. Lock the selected rows
-- through narrow functions so the Worker cannot change accreditation.
CREATE FUNCTION editorial.lock_fellowship_reviewer(person uuid, field text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM editorial.fellowship_reviewers r
    WHERE r.reviewer_id=person AND r.specialty=field AND r.active FOR SHARE)
$$;
CREATE FUNCTION editorial.lock_fellowship_member(person uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.specialty FROM editorial.memberships m WHERE m.user_id=person
    AND m.state='active' AND m.policy_version='fellowship-v1' FOR SHARE
$$;

-- Derive the member and field from a locked, accepted application. The
-- caller supplies only the case and event identifiers. Existing memberships
-- cannot be replaced or reinstated by this operation.
CREATE FUNCTION editorial.record_fellowship_admission(application uuid, event_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  member uuid;
  field text;
BEGIN
  SELECT user_id,specialty INTO STRICT member,field FROM editorial.applications
   WHERE id=application AND state='accepted' AND specialty IS NOT NULL FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM editorial.peer_reviews v
    JOIN editorial.fellowship_assignments x ON (x.application_id,x.reviewer_id)=(v.application_id,v.reviewer_id)
    WHERE v.application_id=application AND x.state='reviewed' AND v.reviewer_id<>member
    HAVING count(DISTINCT v.reviewer_id)=3 AND count(DISTINCT v.reviewer_id) FILTER (WHERE v.outcome='accept')>=2
  ) THEN RAISE EXCEPTION 'fellowship_panel_incomplete'; END IF;
  INSERT INTO editorial.memberships(user_id,state,policy_version,specialty)
    VALUES(member,'active','fellowship-v1',field);
  INSERT INTO editorial.membership_events(id,user_id,event_type,reason_code)
    VALUES(event_id,member,'fellowship.admitted','specialist_majority');
END $$;

REVOKE ALL ON FUNCTION editorial.lock_fellowship_reviewer(uuid,text),
  editorial.lock_fellowship_member(uuid),editorial.record_fellowship_admission(uuid,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA editorial TO lythaus_runtime;
GRANT EXECUTE ON FUNCTION editorial.lock_fellowship_reviewer(uuid,text),
  editorial.lock_fellowship_member(uuid),editorial.record_fellowship_admission(uuid,uuid) TO lythaus_runtime;
GRANT SELECT(user_id,state,policy_version,specialty) ON editorial.memberships TO lythaus_runtime;
GRANT SELECT ON editorial.fellowship_reviewers,editorial.fellowship_releases TO lythaus_runtime;
GRANT SELECT,INSERT(id,user_id,specialty,appeal_of,appeal_statement),UPDATE(state,resolved_at)
  ON editorial.fellowship_applications TO lythaus_runtime;
GRANT SELECT,INSERT,UPDATE(state) ON editorial.fellowship_assignments TO lythaus_runtime;
GRANT SELECT,INSERT ON editorial.fellowship_samples,editorial.fellowship_votes,
  editorial.fellowship_reports,editorial.fellowship_revisions TO lythaus_runtime;
COMMIT;
