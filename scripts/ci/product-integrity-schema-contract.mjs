import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectedDelta } from './new-core-coordinator-view-projection.mjs';
import { APPROVED_MIGRATIONS, expectedMigrationPrefix, loadApprovedMigrations } from './planetscale-migration-manifest.mjs';

export const REQUIRED_RELEASE_SCHEMA_VERSION = APPROVED_MIGRATIONS.at(-1).name;

export function canonicalReleaseSchemaContract({ root = process.cwd(), committedOnly = false } = {}) {
  const manifest = loadApprovedMigrations({ root, committedOnly });
  const migrationPrefix = expectedMigrationPrefix(REQUIRED_RELEASE_SCHEMA_VERSION);
  const relations = relationInventory(manifest.migrations.slice(0, migrationPrefix.length));
  const migrations = migrationPrefix.map(({ name, appliedSha256 }) => ({ version: name, checksum: appliedSha256 }));
  return Object.freeze({
    schemaVersion: REQUIRED_RELEASE_SCHEMA_VERSION,
    fingerprint: runtimeSchemaFingerprint(relations, migrations), relationCount: relations.length,
    relations: Object.freeze(relations), migrations: Object.freeze(migrations),
  });
}

export function newCoreReleaseSchemaContract({
  root = process.cwd(), committedOnly = process.env.CI === 'true',
  read = path => readFileSync(join(root, path), 'utf8'),
} = {}) {
  const base = canonicalReleaseSchemaContract({ root, committedOnly });
  const packet = JSON.parse(read('database/planetscale/proposals/new-core-auth-acceptance-views.json'));
  expectedDelta(packet, 'lythaus_auth_acceptance');
  const views = packet.statements.flatMap(sql => {
    const name = /^CREATE VIEW system\.(acceptance_\w+) WITH /.exec(sql)?.[1];
    return name ? [{ table_type: 'VIEW', table_schema: 'system', table_name: name }] : [];
  });
  const relations = normalizedRelations([...base.relations, ...views]);
  if (views.length !== 6 || new Set(relations.map(r => r.table_schema + '.' + r.table_name)).size !== relations.length) {
    throw new Error('ambiguous_destination_schema');
  }
  return Object.freeze({
    ...base, relations: Object.freeze(relations), relationCount: relations.length,
    fingerprint: runtimeSchemaFingerprint(relations, base.migrations),
    coordinatorViewsSha256: packet.expectedViewsSha256,
  });
}

export function approvedReleaseExpectation(configuredFingerprint = '', configuredRelationCount = '') {
  const canonical = newCoreReleaseSchemaContract();
  const fingerprint = configuredFingerprint.trim() || canonical.fingerprint;
  const relationCount = String(configuredRelationCount ?? '').trim() ? Number(configuredRelationCount) : canonical.relationCount;
  if (fingerprint !== canonical.fingerprint || !Number.isInteger(relationCount) || relationCount !== canonical.relationCount) {
    throw new Error('release schema identity does not match the approved migration contract');
  }
  return { fingerprint, relationCount, canonical };
}

export const APPLICATION_SCHEMAS = Object.freeze([
  'identity',
  'content',
  'social',
  'feed',
  'moderation',
  'privacy',
  'trust',
  'media',
  'editorial',
  'marketing',
  'system',
]);

const applicationSchemaSet = new Set(APPLICATION_SCHEMAS);

function compare(left, right) {
  return left.localeCompare(right);
}

function normalizedRelations(relations) {
  return [...relations]
    .map(({ table_type, table_schema, table_name }) => ({ table_type, table_schema, table_name }))
    .sort((left, right) => compare(
      `${left.table_type}:${left.table_schema}.${left.table_name}`,
      `${right.table_type}:${right.table_schema}.${right.table_name}`,
    ));
}

function normalizedMigrations(migrations) {
  return [...migrations]
    .map(({ version, checksum }) => ({ version, checksum }))
    .sort((left, right) => compare(left.version, right.version));
}

export function runtimeSchemaFingerprintInput(relations, migrations) {
  const relationLines = normalizedRelations(relations)
    .map((row) => `${row.table_type}:${row.table_schema}.${row.table_name}`);
  const migrationLines = normalizedMigrations(migrations)
    .map((row) => `${row.version}=${row.checksum}`);
  return `${relationLines.join('\n')}\n--migrations--\n${migrationLines.join('\n')}`;
}

export function runtimeSchemaFingerprint(relations, migrations) {
  return createHash('sha256').update(runtimeSchemaFingerprintInput(relations, migrations)).digest('hex');
}

function relationInventory(migrations) {
  const relations = new Map();
  const patterns = [
    ['BASE TABLE', /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi],
    ['VIEW', /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi],
  ];
  for (const migration of migrations) {
    const source = migration.contents.toString('utf8');
    for (const [tableType, pattern] of patterns) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const tableSchema = match[1];
        const tableName = match[2];
        if (!applicationSchemaSet.has(tableSchema)) continue;
        relations.set(`${tableType}:${tableSchema}.${tableName}`, {
          table_type: tableType,
          table_schema: tableSchema,
          table_name: tableName,
        });
      }
    }
  }
  return normalizedRelations(relations.values());
}

export function canonicalPost0013SchemaContract({ root = process.cwd(), committedOnly = false } = {}) {
  const manifest = loadApprovedMigrations({ root, committedOnly });
  const migrationPrefix = expectedMigrationPrefix('0013_marketing_waitlist.sql');
  const relations = relationInventory(manifest.migrations.slice(0, migrationPrefix.length));
  const migrations = migrationPrefix
    .map(({ name, appliedSha256 }) => ({ version: name, checksum: appliedSha256 }));
  return Object.freeze({
    fingerprint: runtimeSchemaFingerprint(relations, migrations),
    relationCount: relations.length,
    relations: Object.freeze(relations),
    migrations: Object.freeze(migrations),
  });
}

export function canonicalPost0014SchemaContract({ root = process.cwd(), committedOnly = false } = {}) {
  const manifest = loadApprovedMigrations({ root, committedOnly });
  const migrationPrefix = expectedMigrationPrefix('0014_transactional_email_outbox.sql');
  const relations = relationInventory(manifest.migrations.slice(0, migrationPrefix.length));
  const migrations = migrationPrefix
    .map(({ name, appliedSha256 }) => ({ version: name, checksum: appliedSha256 }));
  return Object.freeze({
    fingerprint: runtimeSchemaFingerprint(relations, migrations),
    relationCount: relations.length,
    relations: Object.freeze(relations),
    migrations: Object.freeze(migrations),
  });
}

export function canonicalPost0016SchemaContract({ root = process.cwd(), committedOnly = false } = {}) {
  const manifest = loadApprovedMigrations({ root, committedOnly });
  const migrationPrefix = expectedMigrationPrefix('0016_transactional_email_envelope_boundary.sql');
  const relations = relationInventory(manifest.migrations.slice(0, migrationPrefix.length));
  const migrations = migrationPrefix
    .map(({ name, appliedSha256 }) => ({ version: name, checksum: appliedSha256 }));
  return Object.freeze({
    fingerprint: runtimeSchemaFingerprint(relations, migrations),
    relationCount: relations.length,
    relations: Object.freeze(relations),
    migrations: Object.freeze(migrations),
  });
}

export function approvedPost0016Expectation(configuredFingerprint = '', configuredRelationCount = '') {
  const canonical = canonicalPost0016SchemaContract({ committedOnly: process.env.CI === 'true' });
  const fingerprint = configuredFingerprint.trim() || canonical.fingerprint;
  const relationCountText = String(configuredRelationCount ?? '').trim();
  const relationCount = relationCountText ? Number(relationCountText) : canonical.relationCount;
  if (!/^[0-9a-f]{64}$/.test(fingerprint) || fingerprint !== canonical.fingerprint) {
    throw new Error('post-0016 schema fingerprint does not match the canonical migration contract');
  }
  if (!Number.isInteger(relationCount) || relationCount !== canonical.relationCount) {
    throw new Error(`post-0016 relation count must match the canonical migration contract (${canonical.relationCount})`);
  }
  return { fingerprint, relationCount, canonical };
}

export function canonicalPost0017SchemaContract({ root = process.cwd(), committedOnly = false } = {}) {
  const manifest = loadApprovedMigrations({ root, committedOnly });
  const migrationPrefix = expectedMigrationPrefix('0017_authenticity_beta.sql');
  const relations = relationInventory(manifest.migrations.slice(0, migrationPrefix.length));
  const migrations = migrationPrefix
    .map(({ name, appliedSha256 }) => ({ version: name, checksum: appliedSha256 }));
  return Object.freeze({
    fingerprint: runtimeSchemaFingerprint(relations, migrations),
    relationCount: relations.length,
    relations: Object.freeze(relations),
    migrations: Object.freeze(migrations),
  });
}

export function approvedPost0017Expectation(configuredFingerprint = '', configuredRelationCount = '') {
  const canonical = canonicalPost0017SchemaContract({ committedOnly: process.env.CI === 'true' });
  const fingerprint = configuredFingerprint.trim() || canonical.fingerprint;
  const relationCountText = String(configuredRelationCount ?? '').trim();
  const relationCount = relationCountText ? Number(relationCountText) : canonical.relationCount;
  if (!/^[0-9a-f]{64}$/.test(fingerprint) || fingerprint !== canonical.fingerprint) {
    throw new Error('post-0017 schema fingerprint does not match the canonical migration contract');
  }
  if (!Number.isInteger(relationCount) || relationCount !== canonical.relationCount) {
    throw new Error(`post-0017 relation count must match the canonical migration contract (${canonical.relationCount})`);
  }
  return { fingerprint, relationCount, canonical };
}

export function approvedPost0014Expectation(configuredFingerprint = '', configuredRelationCount = '') {
  const canonical = canonicalPost0014SchemaContract({ committedOnly: process.env.CI === 'true' });
  const fingerprint = configuredFingerprint.trim() || canonical.fingerprint;
  const relationCountText = String(configuredRelationCount ?? '').trim();
  const relationCount = relationCountText ? Number(relationCountText) : canonical.relationCount;
  if (!/^[0-9a-f]{64}$/.test(fingerprint) || fingerprint !== canonical.fingerprint) {
    throw new Error('post-0014 schema fingerprint does not match the canonical migration contract');
  }
  if (!Number.isInteger(relationCount) || relationCount !== canonical.relationCount) {
    throw new Error(`post-0014 relation count must match the canonical migration contract (${canonical.relationCount})`);
  }
  return { fingerprint, relationCount, canonical };
}

export function approvedPost0013Expectation(configuredFingerprint = '', configuredRelationCount = '') {
  const canonical = canonicalPost0013SchemaContract({ committedOnly: process.env.CI === 'true' });
  const fingerprint = configuredFingerprint.trim() || canonical.fingerprint;
  const relationCountText = String(configuredRelationCount ?? '').trim();
  const relationCount = relationCountText ? Number(relationCountText) : canonical.relationCount;
  if (!/^[0-9a-f]{64}$/.test(fingerprint) || fingerprint !== canonical.fingerprint) {
    throw new Error('post-0013 schema fingerprint does not match the canonical migration contract');
  }
  if (!Number.isInteger(relationCount) || relationCount !== canonical.relationCount) {
    throw new Error(`post-0013 relation count must match the canonical migration contract (${canonical.relationCount})`);
  }
  return { fingerprint, relationCount, canonical };
}
