-- Separate offline finance proposal. Never install as part of admission.
-- Read-only member statements. No processing keys, seed money, transfer trigger or live merchant.
BEGIN;
CREATE TABLE editorial.fellowship_funding (
  period text PRIMARY KEY CHECK (period ~ '^[1-9][0-9]{3}-Q[1-4]$'),
  previous_period text NOT NULL CHECK (previous_period ~ '^[1-9][0-9]{3}-Q[1-4]$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  prior_profit_minor bigint NOT NULL CHECK (prior_profit_minor > 0),
  current_profit_minor bigint NOT NULL CHECK (current_profit_minor > 0),
  funded_minor bigint NOT NULL CHECK (funded_minor BETWEEN 1 AND 9007199254740991),
  approved_at timestamptz NOT NULL,
  finance_reference text NOT NULL UNIQUE CHECK(length(finance_reference) BETWEEN 1 AND 120),
  targets jsonb NOT NULL CHECK(jsonb_typeof(targets)='object'),
  frozen_at timestamptz
);
CREATE TABLE editorial.fellowship_evidence (
  period text NOT NULL REFERENCES editorial.fellowship_funding(period),
  fellow_id uuid NOT NULL REFERENCES identity.users(id),
  specialty text NOT NULL,
  measures jsonb NOT NULL CHECK(jsonb_typeof(measures)='object'),
  verified_at timestamptz NOT NULL,
  review_reference text NOT NULL CHECK(length(review_reference) BETWEEN 1 AND 120),
  PRIMARY KEY(period,fellow_id)
);
CREATE TABLE editorial.fellowship_statements (
  id uuid PRIMARY KEY,
  period text NOT NULL,
  fellow_id uuid NOT NULL,
  policy_version text NOT NULL,
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 0 AND 9007199254740991),
  currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  private_rank integer NOT NULL CHECK(private_rank>0),
  score integer NOT NULL CHECK(score BETWEEN 1 AND 10000),
  UNIQUE(period,fellow_id),
  FOREIGN KEY(period,fellow_id) REFERENCES editorial.fellowship_evidence(period,fellow_id)
);
CREATE TABLE editorial.fellowship_settlements (
  statement_id uuid PRIMARY KEY REFERENCES editorial.fellowship_statements(id),
  transfer_reference text UNIQUE NOT NULL CHECK(length(transfer_reference) BETWEEN 1 AND 120),
  reconciled_at timestamptz NOT NULL DEFAULT now()
);
-- Statements can be read through the owner-only API. Funding, evidence,
-- receipt references, allocation and settlement writes remain restricted.
GRANT SELECT (id,period,fellow_id,private_rank,score,amount_minor,currency,policy_version)
  ON editorial.fellowship_statements TO lythaus_runtime;
GRANT SELECT (statement_id) ON editorial.fellowship_settlements TO lythaus_runtime;
COMMIT;
