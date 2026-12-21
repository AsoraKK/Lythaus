import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = 'scripts/ci/collect-auth-acceptance-evidence.mjs';
const releaseSha = 'a'.repeat(40);
const workerVersionId = '11111111-1111-4111-8111-111111111111';
const acceptanceRunId = '22222222-2222-4222-8222-222222222222';
const candidate = {
  workerName: 'lythaus-public-api-development',
  workerVersionId,
  sourceReleaseSha: releaseSha,
  uploadedAt: '2026-08-29T10:00:00.000Z',
  stagedAt: '2026-08-29T10:01:00.000Z',
};
const candidateDependencies = {
  public: { workerName: 'lythaus-public-api-development', versionId: workerVersionId, sourceSha: releaseSha, status: 'NEW_CANDIDATE', provenance: 'BUILT_FROM_RELEASE_SHA' },
  admin: { workerName: 'lythaus-admin-api-new-core-test', versionId: '33333333-3333-4333-8333-333333333333', sourceSha: releaseSha, status: 'NEW_CANDIDATE', provenance: 'BUILT_FROM_RELEASE_SHA' },
  jobs: { workerName: 'lythaus-jobs-development', versionId: '44444444-4444-4444-8444-444444444444', sourceSha: releaseSha, status: 'NEW_CANDIDATE', provenance: 'BUILT_FROM_RELEASE_SHA' },
  coordinator: { workerName: 'lythaus-auth-acceptance-coordinator-development', versionId: '55555555-5555-4555-8555-555555555555', sourceSha: releaseSha, status: 'NEW_CANDIDATE', provenance: 'BUILT_FROM_RELEASE_SHA' },
};

test('collector validates a protected read-only query artifact without network access', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-auth-observer-'));
  const queryOutputPath = join(directory, 'query-output.json');
  const evidencePath = join(directory, 'evidence.json');
  writeFileSync(queryOutputPath, JSON.stringify({
    formatVersion: 'lythaus-real-email-acceptance-v3',
    source: 'runtime_observation',
    status: 'HUMAN_ACCEPTANCE_REQUIRED',
    reason: 'mailbox_requires_human',
    releaseSha,
    acceptanceRunId,
    candidate,
  }));
  try {
    let result;
    try {
      execFileSync(process.execPath, [script], {
        env: {
          ...process.env,
          RELEASE_SHA: releaseSha,
          ADR003_WORKER_NAME: candidate.workerName,
          ADR003_WORKER_VERSION_ID: workerVersionId,
          ADR003_ACCEPTANCE_RUN_ID: acceptanceRunId,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_SOURCE: 'read_only_query_artifact',
          ADR003_AUTH_ACCEPTANCE_QUERY_OUTPUT_PATH: queryOutputPath,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_PATH: evidencePath,
        },
        encoding: 'utf8',
      });
    } catch (error) {
      result = error;
    }
    assert.equal(result?.status, 2);
    assert.equal(JSON.parse(readFileSync(evidencePath, 'utf8')).status, 'HUMAN_ACCEPTANCE_REQUIRED');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('collector preserves a blocked dependency observation instead of relabeling it as human work', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-auth-observer-'));
  const queryOutputPath = join(directory, 'query-output.json');
  const evidencePath = join(directory, 'evidence.json');
  writeFileSync(queryOutputPath, JSON.stringify({
    formatVersion: 'lythaus-real-email-acceptance-v3',
    source: 'runtime_observation',
    status: 'BLOCKED',
    reason: 'candidate_dependencies_missing',
    releaseSha,
    acceptanceRunId,
    candidate,
  }));
  try {
    let result;
    try {
      execFileSync(process.execPath, [script], {
        env: {
          ...process.env,
          RELEASE_SHA: releaseSha,
          ADR003_WORKER_NAME: candidate.workerName,
          ADR003_WORKER_VERSION_ID: workerVersionId,
          ADR003_ACCEPTANCE_RUN_ID: acceptanceRunId,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_SOURCE: 'read_only_query_artifact',
          ADR003_AUTH_ACCEPTANCE_QUERY_OUTPUT_PATH: queryOutputPath,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_PATH: evidencePath,
        },
        encoding: 'utf8',
      });
    } catch (error) {
      result = error;
    }
    assert.equal(result?.status, 1);
    const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
    assert.equal(evidence.status, 'BLOCKED');
    assert.equal(evidence.reason, 'candidate_dependencies_missing');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('collector fails closed when lifecycle queue configuration is not observed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-auth-observer-'));
  const queryOutputPath = join(directory, 'query-output.json');
  const evidencePath = join(directory, 'evidence.json');
  writeFileSync(queryOutputPath, JSON.stringify({
    formatVersion: 'lythaus-real-email-acceptance-v3',
    source: 'runtime_observation',
    status: 'PASSED',
    releaseSha,
    acceptanceRunId,
    candidate,
    candidateDependencies,
    acceptanceAccount: { class: 'production_acceptance', createdAt: candidate.stagedAt, metricIsolation: 'excluded' },
    turnstile: { status: 'verified', observedAt: candidate.stagedAt, hostname: 'api.lythaus.co', action: 'email_auth' },
  }));
  try {
    let result;
    try {
      execFileSync(process.execPath, [script], {
        env: {
          ...process.env,
          RELEASE_SHA: releaseSha,
          ADR003_WORKER_NAME: candidate.workerName,
          ADR003_WORKER_VERSION_ID: workerVersionId,
          ADR003_ACCEPTANCE_RUN_ID: acceptanceRunId,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_SOURCE: 'read_only_query_artifact',
          ADR003_AUTH_ACCEPTANCE_QUERY_OUTPUT_PATH: queryOutputPath,
          ADR003_AUTH_ACCEPTANCE_EVIDENCE_PATH: evidencePath,
          ADR003_CANDIDATE_UPLOADED_AT: candidate.uploadedAt,
          ADR003_CANDIDATE_STAGED_AT: candidate.stagedAt,
        },
        encoding: 'utf8',
      });
    } catch (error) {
      result = error;
    }
    assert.equal(result?.status, 1);
    const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
    assert.equal(evidence.status, 'BLOCKED');
    assert.equal(evidence.reason, 'provider_configuration_missing');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('collector rejects a partial Cloudflare Access service token', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-auth-observer-'));
  const queryOutputPath = join(directory, 'query-output.json');
  const evidencePath = join(directory, 'evidence.json');
  writeFileSync(queryOutputPath, JSON.stringify({
    formatVersion: 'lythaus-real-email-acceptance-v3',
    source: 'runtime_observation',
    status: 'HUMAN_ACCEPTANCE_REQUIRED',
    reason: 'keeper_flow_incomplete',
    releaseSha,
    acceptanceRunId,
    candidate,
  }));
  try {
    assert.throws(() => execFileSync(process.execPath, [script], {
      env: {
        ...process.env,
        RELEASE_SHA: releaseSha,
        ADR003_WORKER_NAME: candidate.workerName,
        ADR003_WORKER_VERSION_ID: workerVersionId,
        ADR003_ACCEPTANCE_RUN_ID: acceptanceRunId,
        ADR003_AUTH_ACCEPTANCE_EVIDENCE_SOURCE: 'read_only_query_artifact',
        ADR003_AUTH_ACCEPTANCE_QUERY_OUTPUT_PATH: queryOutputPath,
        ADR003_AUTH_ACCEPTANCE_EVIDENCE_PATH: evidencePath,
        CF_ACCESS_CLIENT_ID: 'access-client-only',
        CF_ACCESS_CLIENT_SECRET: '',
      },
      encoding: 'utf8',
    }), /auth_acceptance_observer_access_service_token_incomplete/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
