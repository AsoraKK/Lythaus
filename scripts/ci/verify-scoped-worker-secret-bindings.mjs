import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

import { ACCEPTANCE_STATE_KEY, TRANSACTIONAL_EMAIL_KEY } from './prepare-scoped-worker-secrets.mjs';

const PUBLIC_REQUIRED = Object.freeze([
  'AUTH_PASSWORD_PEPPER_V1',
  'JWT_PRIVATE_KEY',
  'JWT_KEY_ID',
  'JWT_PUBLIC_JWKS',
  'PII_ENCRYPTION_KEY_V1',
  'PII_HMAC_KEY_V1',
  TRANSACTIONAL_EMAIL_KEY,
]);
const ADMIN_REQUIRED = Object.freeze(['ACCESS_SUBJECT_HMAC_KEY', 'PII_ENCRYPTION_KEY_V1']);
const JOBS_FORBIDDEN = Object.freeze(['PII_ENCRYPTION_KEY_V1', 'PII_HMAC_KEY_V1']);
const COORDINATOR_FORBIDDEN = Object.freeze(['PII_ENCRYPTION_KEY_V1', 'PII_HMAC_KEY_V1', 'ACCESS_SUBJECT_HMAC_KEY']);

const common = ['CLOUDFLARE_ACCOUNT_ID', 'DATABASE_READINESS_TOKEN'];
const requiredByWorker = new Map([
  ['lythaus-public-api-development', [...common, ...PUBLIC_REQUIRED, 'TURNSTILE_SECRET_KEY']],
  ['lythaus-admin-api-development', [...common, ...ADMIN_REQUIRED]],
  ['lythaus-jobs-development', [...common, TRANSACTIONAL_EMAIL_KEY]],
  ['lythaus-auth-acceptance-coordinator-development', [...common, ACCEPTANCE_STATE_KEY,
    'AUTH_ACCEPTANCE_EMAIL_BASE', 'AUTH_ACCEPTANCE_SECONDARY_EMAIL_BASE']],
]);
const managed = new Set([...Array.from(requiredByWorker.values()).flat(), 'CLOUDFLARE_API_TOKEN',
  'PLANETSCALE_API_TOKEN', 'CLOUDFLARE_EMAIL_LIFECYCLE_READ_TOKEN', 'GOOGLE_CLIENT_SECRET', 'OWNER_PIN', 'OPENAI_API_KEY']);

const ownerCredentials = new Map([
  ['lythaus-public-api-development', [...PUBLIC_REQUIRED, 'TURNSTILE_SECRET_KEY']],
  ['lythaus-admin-api-development', [...ADMIN_REQUIRED, 'OWNER_PIN']],
  ['lythaus-jobs-development', ['DATABASE_READINESS_TOKEN', TRANSACTIONAL_EMAIL_KEY]],
  ['lythaus-auth-acceptance-coordinator-development', ['DATABASE_READINESS_TOKEN', ACCEPTANCE_STATE_KEY]],
]);

export function restrictedSecrets(worker, keys) {
  const names = ownerCredentials.get(worker);
  if (!names) throw new Error('unknown_restricted_worker');
  return Object.fromEntries(Object.entries(keys).filter(([name]) => names.includes(name)));
}

export function verifyVersionCredentials(worker, bindings, {exactSecrets=false,ownerApplication=false,postSafety=false}={}) {
  const requiredNames = (ownerApplication ? ownerCredentials : requiredByWorker).get(worker);
  if (!requiredNames || !Array.isArray(bindings)) throw new Error('invalid_worker_credential_target');
  const remaining = new Set(requiredNames);
  if (postSafety) {
    if (!ownerApplication || !exactSecrets || worker !== 'lythaus-jobs-development') throw new Error('invalid_worker_credential_target');
    remaining.add('OPENAI_API_KEY');
  }
  for (const binding of bindings) {
    if (worker === 'lythaus-public-api-development' && binding.name === 'EMAIL_PROVIDER_TOKEN') {
      throw new Error('obsolete_public_mail_credential');
    }
    if (!managed.has(binding.name)) {
      if (exactSecrets && binding.type==='secret_text') throw new Error('unexpected_worker_credential');
      continue;
    }
    if (binding.type !== 'secret_text' || !remaining.delete(binding.name)) throw new Error('invalid_worker_credential_scope');
  }
  if (remaining.size) throw new Error('missing_worker_credentials ' + [...remaining].join(','));
}

function required(name) {
  const value = process.env[name] ?? '';
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function namesFromSecretList(input) {
  if (!Array.isArray(input)) throw new Error('Cloudflare secret inventory must be an array');
  return new Set(input
    .filter((binding) => binding && typeof binding === 'object' && binding.type === 'secret_text' && typeof binding.name === 'string')
    .map((binding) => binding.name));
}

function requirePresent(names, requiredNames, worker) {
  const missing = requiredNames.filter((name) => !names.has(name));
  if (missing.length) throw new Error(`${worker} is missing required secret bindings: ${missing.join(', ')}`);
}

function requireAbsent(names, forbiddenNames, worker) {
  const present = forbiddenNames.filter((name) => names.has(name));
  if (present.length) throw new Error(`${worker} must not have product cryptographic bindings: ${present.join(', ')}`);
}

export function verifyScopedWorkerSecretBindings({ publicNames, adminNames, jobsNames, coordinatorNames = new Set(), coordinatorManaged = true }) {
  requirePresent(publicNames, PUBLIC_REQUIRED, 'public API');
  requirePresent(adminNames, ADMIN_REQUIRED, 'admin API');
  requirePresent(jobsNames, [TRANSACTIONAL_EMAIL_KEY], 'Jobs');
  if (coordinatorManaged) requirePresent(coordinatorNames, [ACCEPTANCE_STATE_KEY], 'acceptance coordinator');
  requireAbsent(jobsNames, JOBS_FORBIDDEN, 'Jobs');
  requireAbsent(coordinatorNames, COORDINATOR_FORBIDDEN, 'acceptance coordinator');
  return Object.freeze({
    status: 'VERIFIED',
    source: 'cloudflare_secret_binding_names',
    publicApi: { requiredBindingsPresent: PUBLIC_REQUIRED },
    adminApi: { requiredBindingsPresent: ADMIN_REQUIRED },
    jobs: { requiredBindingsPresent: [TRANSACTIONAL_EMAIL_KEY], forbiddenProductBindingsAbsent: JOBS_FORBIDDEN },
    acceptanceCoordinator: { requiredBindingsPresent: coordinatorManaged ? [ACCEPTANCE_STATE_KEY] : [], forbiddenProductBindingsAbsent: COORDINATOR_FORBIDDEN, managed: coordinatorManaged },
    secretValuesIncluded: false,
  });
}

function readInventory(environmentName) {
  return namesFromSecretList(JSON.parse(fs.readFileSync(required(environmentName), 'utf8')));
}

function main() {
  const evidence = verifyScopedWorkerSecretBindings({
    publicNames: readInventory('PUBLIC_SECRET_INVENTORY_FILE'),
    adminNames: readInventory('ADMIN_SECRET_INVENTORY_FILE'),
    jobsNames: readInventory('JOBS_SECRET_INVENTORY_FILE'),
    coordinatorNames: process.env.SKIP_ACCEPTANCE_COORDINATOR === 'true' ? new Set() : readInventory('COORDINATOR_SECRET_INVENTORY_FILE'),
    coordinatorManaged: process.env.SKIP_ACCEPTANCE_COORDINATOR !== 'true',
  });
  fs.writeFileSync(required('SCOPED_WORKER_SECRET_BINDING_EVIDENCE_PATH'), `${JSON.stringify(evidence)}\n`, { encoding: 'utf8', mode: 0o600 });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
