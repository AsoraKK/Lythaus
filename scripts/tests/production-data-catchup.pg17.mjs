// Offline fixture. It creates its own loopback cluster and accepts no database URL.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const bin = process.env.PG_BINDIR;
if (!bin || !path.isAbsolute(bin)) throw new Error('Supply an absolute PG_BINDIR for PostgreSQL 17');
const migrations = fileURLToPath(new URL('../../database/planetscale/migrations/', import.meta.url));
const files = (await readdir(migrations)).filter(name => /^\d{4}_.*\.sql$/.test(name)).sort();
assert.equal(files.length, 22, 'review the migration baseline if it changes');
const keys = {
  'identity.users': ['id'],
  'privacy.legal_holds': ['id'],
  'system.outbox_events': ['id'],
  'system.consumer_inbox': ['consumer_name', 'event_id'],
};
const tables = Object.keys(keys);
const fixtureId = n => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const oldAdmin = fixtureId(1), newAdmin = fixtureId(2), subject = fixtureId(3);
const latch = 'identity.first_admin_bootstrap_consumed';
const completion = 'identity.first_admin_bootstrapped';
const tmp = await mkdtemp(path.join(os.tmpdir(), 'lythaus-pg17-fixture-'));
const data = path.join(tmp, 'data');
const password = randomBytes(32).toString('hex');

function command(program, args) {
  const executable = program + (process.platform === 'win32' ? '.exe' : '');
  const stdio = args.includes('start') ? 'ignore' : 'pipe';
  const result = spawnSync(path.join(bin, executable), args, { encoding: 'utf8', windowsHide: true, stdio });
  if (result.error || result.status !== 0) throw new Error(`${program} failed (${result.status}): ${result.error?.code ?? result.stderr?.trim() ?? ''}`);
}

async function loopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function install(client) {
  for (const file of files) {
    const sql = await readFile(path.join(migrations, file), 'utf8');
    await client.query(sql);
  }
  for (const file of files) {
    const checksum = createHash('sha256').update(await readFile(path.join(migrations, file))).digest('hex');
    await client.query('insert into system.schema_migrations (version, checksum) values ($1,$2)', [file.slice(0, 4), checksum]);
  }
  const { rows: [schema] } = await client.query(`select count(*)::int as tables,
    count(*) filter (where c.relkind='S')::int as sequences from pg_class c join pg_namespace n on c.relnamespace=n.oid
    where n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and c.relkind in ('r','p','S')`);
  assert.deepEqual(schema, { tables: 102, sequences: 0 });
}

async function seedControl(client, id, byte) {
  await client.query("insert into identity.users(id,status) values ($1,'locked')", [id]);
  await client.query("insert into identity.admin_memberships(user_id,access_subject_hmac,role) values ($1,$2,'administrator')", [id,Buffer.alloc(32,byte)]);
  await client.query("insert into system.feature_flags(flag_key,enabled,policy_version) values ($1,true,'fixture') on conflict(flag_key) do update set enabled=true", [latch]);
  await client.query("insert into system.audit_events(id,actor_id,action,correlation_id) values ($1,$2,$3,'fixture')", [fixtureId(100+byte),id,completion]);
}

async function controlState(client, adminId) {
  const { rows: [row] } = await client.query(`select
    (select jsonb_agg(to_jsonb(a)) from identity.admin_memberships a) as members,
    (select to_jsonb(u) from identity.users u where id=$1) as principal,
    (select to_jsonb(f) from system.feature_flags f where flag_key=$2) as latch,
    (select jsonb_agg(to_jsonb(e)) from system.audit_events e where action=$3) as audit,
    (select jsonb_agg(to_jsonb(m) order by version) from system.schema_migrations m) as ledger,
    (select count(*)::int from identity.email_credentials where user_id=$1) as credentials`, [adminId,latch,completion]);
  assert.equal(row.members.length,1);
  assert.equal(row.members[0].user_id,adminId);
  assert.equal(row.members[0].active,true);
  assert.equal(row.members[0].role,'administrator');
  assert.equal(row.principal.status,'locked');
  assert.equal(row.latch.enabled,true);
  assert.equal(row.audit.length,1);
  assert.equal(row.credentials,0);
  return row;
}

async function snapshot(client, excludedPrincipal) {
  const result = {};
  for (const table of tables) {
    const omitTargetPrincipal = table === 'identity.users' && excludedPrincipal !== undefined;
    const where = omitTargetPrincipal ? 'where id <> $1' : '';
    const values = omitTargetPrincipal ? [excludedPrincipal] : [];
    const { rows } = await client.query(`select to_jsonb(t)::text as document from ${table} t ${where} order by ${keys[table].join(',')}`, values);
    result[table] = new Map(rows.map(({ document }) => {
      const fields = JSON.parse(document);
      return [JSON.stringify(keys[table].map(name => fields[name])), document];
    }));
  }
  return result;
}

function emptySnapshot() {
  return Object.fromEntries(tables.map(name => [name, new Map()]));
}

async function reconcile(destination, previous, next, protectedState) {
  await destination.query('begin');
  try {
    const actual = await snapshot(destination,newAdmin);
    if (tables.some(name => actual[name].size !== previous[name].size || [...actual[name]].some(([k,v]) => previous[name].get(k) !== v))) {
      throw new Error('destination diverged from the previous verified snapshot');
    }
    // Remove dependent rows first. Only previously imported, now-absent fixture keys qualify.
    for (const table of tables.toReversed()) {
      for (const key of previous[table].keys()) {
        if (!next[table].has(key)) {
          const match = keys[table].map((name, i) => `${name}=$${i+1}`).join(' and ');
          await destination.query(`delete from ${table} where ${match}`, JSON.parse(key));
        }
      }
    }
    for (const table of tables) {
      for (const [key, document] of next[table]) {
        if (previous[table].get(key) === document) continue;
        if (!previous[table].has(key)) {
          await destination.query(`insert into ${table} select * from jsonb_populate_record(null::${table},$1::jsonb)`,[document]);
        } else {
          const fields = Object.keys(JSON.parse(document)).filter(name => !keys[table].includes(name));
          const matches = keys[table].map(name => `t.${name}=s.${name}`).join(' and ');
          await destination.query(`update ${table} t set ${fields.map(name => `${name}=s.${name}`).join(',')} from jsonb_populate_record(null::${table},$1::jsonb) s where ${matches}`,[document]);
        }
      }
    }
    assert.deepEqual(await snapshot(destination,newAdmin),next);
    assert.deepEqual(await controlState(destination,newAdmin),protectedState);
    await destination.query('commit');
  } catch (error) {
    await destination.query('rollback');
    throw error;
  }
}

let started = false;
const clients = [];
try {
  const port = await loopbackPort();
  const fixturePasswordFile = path.join(tmp,'init');
  await writeFile(fixturePasswordFile,password+'\n',{flag:'wx',mode:0o600});
  try {
    command('initdb',['-D',data,'-U','fixture','-A','scram-sha-256',`--pwfile=${fixturePasswordFile}`,'--locale=C','--encoding=UTF8']);
  } finally {
    await rm(fixturePasswordFile,{force:true});
  }
  command('pg_ctl',['-D',data,'-l',path.join(tmp,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start']);
  started = true;
  async function connect(database) {
    const client = new pg.Client({ host:'127.0.0.1', port, user:'fixture', password, database, ssl:false });
    await client.connect(); clients.push(client); return client;
  }
  const coordinator = await connect('postgres');
  const version = (await coordinator.query('show server_version_num')).rows[0].server_version_num;
  assert.equal(version.slice(0,2),'17');
  await coordinator.query('create database fixture_source');
  await coordinator.query('create database fixture_destination');
  const source = await connect('fixture_source');
  const destination = await connect('fixture_destination');
  const writer = await connect('fixture_source');
  await install(source); await install(destination);
  await seedControl(source,oldAdmin,1); await seedControl(destination,newAdmin,2);
  const protectedState = await controlState(destination,newAdmin);
  await source.query('insert into identity.users(id) values ($1),($2)',[subject,fixtureId(4)]);
  await source.query("insert into privacy.legal_holds(id,subject_id,reason) values ($1,$2,'synthetic')",[fixtureId(10),subject]);
  await source.query("insert into system.outbox_events(id,event_type,aggregate_type,aggregate_id,actor_id,payload,dispatched_at) values ($1,'synthetic','user',$2,$4,'{}',now()), ($3,'synthetic','user',$2,$2,'{}',null)",[fixtureId(11),subject,fixtureId(12),oldAdmin]);
  await source.query("insert into system.consumer_inbox(consumer_name,event_id,event_type,payload,state) values ('fixture',$1,'synthetic','{}','completed')",[fixtureId(11)]);
  await source.query('begin isolation level repeatable read read only');
  const baseline = await snapshot(source);
  await source.query('commit');
  await reconcile(destination,emptySnapshot(),baseline,protectedState);
  // Between baseline and freeze, change a row without advancing its timestamp, delete one, and insert another.
  await source.query("update identity.users set display_name='changed' where id=$1",[subject]);
  await source.query('delete from identity.users where id=$1',[fixtureId(4)]);
  await source.query('insert into identity.users(id) values ($1)',[fixtureId(5)]);
  await source.query('begin isolation level repeatable read');
  await source.query(`lock table ${tables.join(',')} in share mode`);
  await writer.query("set lock_timeout='200ms'");
  await assert.rejects(writer.query('insert into identity.users(id) values ($1)',[fixtureId(6)]),{code:'55P03'});
  const final = await snapshot(source);
  await destination.query("update identity.users set display_name='unexpected' where id=$1",[subject]);
  await assert.rejects(reconcile(destination,baseline,final,protectedState),/destination diverged/);
  await destination.query("update identity.users set display_name='' where id=$1",[subject]);
  await reconcile(destination,baseline,final,protectedState);
  await reconcile(destination,final,final,protectedState);
  const counts = (await destination.query(`select (select count(*)::int from privacy.legal_holds where active) as holds,
    (select count(*)::int from system.consumer_inbox where state='completed') as completed,
    (select count(*)::int from system.outbox_events where dispatched_at is null) as queued,
    (select count(*)::int from system.outbox_events where dispatched_at is not null) as dispatched`)).rows[0];
  assert.deepEqual(counts,{holds:1,completed:1,queued:1,dispatched:1});
  const { rows: [history] } = await destination.query(`select u.status='locked' as locked,
    exists (select from system.outbox_events where actor_id=u.id) as attributed,
    not exists (select from identity.admin_memberships where user_id=u.id) as unprivileged
    from identity.users u where u.id=$1`,[oldAdmin]);
  assert.deepEqual(history,{locked:true,attributed:true,unprivileged:true});
  await source.query('rollback');
  console.log(JSON.stringify({postgres:version,databases:2,migrationsPerDatabase:22,tablesPerDatabase:102,userSequences:0,transferredRelations:tables.length,counts,history,concurrentWriteBlocked:true,driftRejected:true,retryIdentical:true,targetControlStatePreserved:true}));
} finally {
  for (const client of clients.reverse()) await client.end();
  if (started) command('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  if (path.dirname(tmp) !== path.resolve(os.tmpdir()) || !path.basename(tmp).startsWith('lythaus-pg17-fixture-')) throw new Error('temporary directory mismatch');
  await rm(tmp,{recursive:true,force:true});
}
