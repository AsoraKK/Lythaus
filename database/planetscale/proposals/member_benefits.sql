-- Standalone proposal after monthly_reward_selections and monthly_reward_claims.
-- No policy cutover, checkout or existing entitlement changes.
BEGIN;
CREATE TABLE trust.benefit_offer_descriptions (
  offer_version_id uuid PRIMARY KEY REFERENCES trust.monthly_reward_offer_versions(id),
  partner_name text NOT NULL CHECK (length(partner_name) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 180),
  public_terms text NOT NULL CHECK (length(public_terms) BETWEEN 1 AND 2000),
  regions text NOT NULL CHECK (length(regions) BETWEEN 1 AND 240),
  affiliate_disclosure text NOT NULL CHECK (length(affiliate_disclosure) BETWEEN 1 AND 500),
  consent_disclosure text NOT NULL CHECK (length(consent_disclosure) BETWEEN 1 AND 500),
  discount_basis_points integer CHECK (discount_basis_points BETWEEN 1 AND 10000),
  approved_at timestamptz NOT NULL,
  approved_by uuid NOT NULL REFERENCES identity.users(id)
);
CREATE TRIGGER benefit_descriptions_immutable BEFORE UPDATE ON trust.benefit_offer_descriptions
  FOR EACH ROW EXECUTE FUNCTION trust.reject_monthly_reputation_update();
-- Fulfilment savings are supplied by reconciliation, never by the member.
CREATE TABLE trust.verified_reward_savings (
  fulfilment_id uuid PRIMARY KEY REFERENCES trust.monthly_reward_fulfilments(id) ON DELETE CASCADE,
  currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  saving_minor integer NOT NULL CHECK(saving_minor >= 0),
  verified_at timestamptz NOT NULL,
  reversed_at timestamptz
);
GRANT SELECT ON trust.benefit_offer_descriptions,trust.verified_reward_savings TO lythaus_runtime;
COMMIT;
