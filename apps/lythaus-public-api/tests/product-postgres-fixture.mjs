import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { privacyPostgresTarget } from './privacy-postgres-target.mjs';

// The shared Actions database and local control database never receive proposal
// DDL or synthetic rows. Only a newly created database may be bootstrapped.
export async function productPostgresFixture(t) {
  const target = privacyPostgresTarget(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.ok(target.pathname === '/lythaus_auth_test_discovery'
    || (process.env.GITHUB_ACTIONS === 'true' && target.pathname === '/postgres'),
  'product fixtures require the local Discovery control database or the disposable Actions service');
  const connect = url => new pg.Client({ connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 5000 });
  const control = connect(target);
  const name = 'lythaus_auth_test_product_' + randomUUID().replaceAll('-', '');
  const child = new URL(target);
  child.pathname = '/' + name;
  const db = connect(child);
  let created = false;
  t.after(async () => {
    try {
      try { await db.end(); }
      finally {
        if (created) {
          await control.query('DROP DATABASE ' + name + ' WITH (FORCE)');
          assert.equal((await control.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rowCount, 0);
        }
      }
    } finally { await control.end(); }
  });
  await control.connect();
  const version = Number((await control.query('SHOW server_version_num')).rows[0].server_version_num);
  assert.ok(version >= 170000 && version < 180000, 'product fixtures require PostgreSQL 17');
  assert.equal((await control.query('SELECT current_database() AS name')).rows[0].name, target.pathname.slice(1));
  await control.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
  created = true;
  const connectionString = child.toString();
  execFileSync(process.execPath, ['scripts/ci/validate-planetscale-postgres17.mjs'], {
    env: { ...process.env, PLANETSCALE_PG17_TEST_DATABASE_URL: connectionString },
  });
  await db.connect();
  assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name, name);
  return { db, connectionString };
}
