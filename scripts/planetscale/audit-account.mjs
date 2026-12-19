import fs from 'node:fs';
import path from 'node:path';
import { planetScaleServiceTokenAuthorizationHeader } from './service-token-auth.mjs';

const organization = process.env.PLANETSCALE_ORGANIZATION ?? 'lythaus';
const database = process.env.PLANETSCALE_DATABASE ?? 'lythaus-new-core';
const authorization = planetScaleServiceTokenAuthorizationHeader(process.env.PLANETSCALE_API_TOKEN ?? '');
const outputPath = process.env.PLANETSCALE_AUDIT_OUTPUT ?? '.artifacts/provider-inventory/planetscale.json';

if (organization !== 'lythaus' || database !== 'lythaus-new-core') throw new Error('PlanetScale audit target refused');

const headers = { Authorization: authorization, Accept: 'application/json' };

async function request(url) {
  const response = await fetch(url, { headers, redirect:'error', signal:AbortSignal.timeout(15000) });
  let payload;
  try { payload = await response.json(); } catch { payload = {}; }
  return {
    status: response.status,
    ok: response.ok,
    payload,
  };
}

const base = `https://api.planetscale.com/v1/organizations/${encodeURIComponent(organization)}/databases/${encodeURIComponent(database)}`;
const [databaseResponse, branchesResponse] = await Promise.all([
  request(base),
  request(`${base}/branches`),
]);

if (!databaseResponse.ok) throw new Error(`PlanetScale database inventory failed: ${databaseResponse.status}`);
if (!branchesResponse.ok) throw new Error(`PlanetScale branch inventory failed: ${branchesResponse.status}`);

const db = databaseResponse.payload ?? {};
const branchPayload = branchesResponse.payload;
const rawBranches = Array.isArray(branchPayload?.data) ? branchPayload.data : Array.isArray(branchPayload) ? branchPayload : [];
const primary = rawBranches.filter(row => row.name === 'main' || row.production || row.id === 'xwkb9quljkzd');
if (db.id !== '87dbkhprjh30' || db.name !== database || db.kind !== 'postgresql'
  || db.branches_count !== rawBranches.length || primary.length !== 1 || primary[0].id !== 'xwkb9quljkzd'
  || primary[0].name !== 'main' || primary[0].production !== true || primary[0].ready !== true) {
  throw new Error('PlanetScale destination inventory mismatch');
}

const branches = rawBranches.map((branch) => ({
  id: branch.id ?? null,
  name: branch.name ?? null,
  production: branch.production ?? false,
  ready: branch.ready ?? null,
  schemaReady: branch.schema_ready ?? null,
  createdAt: branch.created_at ?? null,
  updatedAt: branch.updated_at ?? null,
  schemaLastUpdatedAt: branch.schema_last_updated_at ?? null,
  parentBranch: typeof branch.parent_branch === 'string' ? branch.parent_branch : branch.parent_branch?.name ?? null,
  region: branch.region ? {
    slug: branch.region.slug ?? null,
    provider: branch.region.provider ?? null,
    postgresqlSupported: branch.region.postgresql_supported ?? null,
  } : null,
}));

const productionBranches = branches.filter((branch) => branch.production).map((branch) => branch.name);
const unexpectedBranches = branches.filter((branch) => branch.name !== 'main').map((branch) => branch.name);

const report = {
  schemaVersion: 1,
  capturedAt: new Date().toISOString(),
  organization,
  database: {
    name: db.name ?? database,
    id: db.id ?? null,
    kind: db.kind ?? null,
    region: db.region?.slug ?? db.region ?? null,
    branchesCount: db.branches_count ?? branches.length,
    openSchemaRecommendationsCount: db.open_schema_recommendations_count ?? null,
    schemaLastUpdatedAt: db.schema_last_updated_at ?? null,
  },
  branches,
  assertions: {
    mainExists: branches.some((branch) => branch.name === 'main'),
    productionBranches,
    exactlyOneProductionMain: productionBranches.length === 1 && productionBranches[0] === 'main',
    unexpectedBranches,
  },
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`Wrote sanitized PlanetScale inventory to ${outputPath}; branches=${branches.length}; unexpected=${unexpectedBranches.length}.`);
if (!report.assertions.mainExists || !report.assertions.exactlyOneProductionMain) process.exitCode = 1;
