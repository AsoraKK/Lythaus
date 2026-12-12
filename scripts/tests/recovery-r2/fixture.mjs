import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { decryptField, encryptField, hmacLookup } from '../../../packages/security/src/index.ts';

export const sha = (value) => createHash('sha256').update(value).digest('hex');
const uuid = (n) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const old = uuid(1),
  member = uuid(2),
  subject = uuid(3);

const authTables = [
  'identity.email_credentials',
  'identity.auth_sessions',
  'identity.refresh_token_families',
  'identity.contact_emails',
  'identity.provider_links',
  'identity.email_verification_tokens',
  'identity.password_reset_tokens',
  'identity.handles',
  'social.profiles',
];
async function principalAuthority(client, actor) {
  const state = {};
  for (const tab of [...authTables, 'identity.admin_memberships'])
    state[tab] = (
      await client.query(`select count(*)::int n from ${tab} where user_id=$1`, [actor])
    ).rows[0].n;
  return state;
}
async function control(client) {
  return (
    await client.query(
      `select (select jsonb_agg(to_jsonb(x) order by user_id) from identity.admin_memberships x) memberships,
    (select to_jsonb(u) from identity.users u where id=$1) principal,
    (select to_jsonb(f) from system.feature_flags f where flag_key='identity.first_admin_bootstrap_consumed') latch,
    (select jsonb_agg(to_jsonb(a) order by id) from system.audit_events a where action='identity.first_admin_bootstrapped') events`,
      [member],
    )
  ).rows[0];
}
const attributionTables = {
  'moderation.decisions': 'decided_by',
  'moderation.enforcement_events': 'actor_id',
  'system.outbox_events': 'actor_id',
  'trust.user_activity_events': 'actor_user_id',
};
async function historicalActors(client) {
  const rows = {};
  for (const [tab, field] of Object.entries(attributionTables)) {
    rows[tab] = (
      await client.query(`select id,${field} actor from ${tab} where ${field}=$1 order by id`, [old])
    ).rows;
  }
  return rows;
}
async function inventory(c) {
  assert.equal(
    (
      await c.query(
        "select count(*)::int n from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where c.relkind='S' and ns.nspname !~ '^pg_' and ns.nspname <> 'information_schema'",
      )
    ).rows[0].n,
    0,
    'review sequences before rehearsing a different schema',
  );
  const tables = (
    await c.query(
      `select quote_ident(n.nspname)||'.'||quote_ident(r.relname) as t from pg_class r join pg_namespace n on n.oid=r.relnamespace where r.relkind in ('r','p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema' order by 1`,
    )
  ).rows;
  assert.equal(tables.length, 102);
  const metrics = [];
  for (const { t } of tables) {
    const { rows } = await c.query(
      `select to_jsonb(v)::text data from ${t} v order by (to_jsonb(v)::text) collate "C"`,
    );
    metrics.push([t, rows.length, sha(JSON.stringify(rows.map((r) => r.data)))]);
  }
  const count = (
    await c.query(
      "select count(*)::int total,count(*) filter (where convalidated)::int validated from pg_constraint where contype='f'",
    )
  ).rows[0];
  assert.equal(count.total, 135);
  assert.equal(count.validated, 135);
  const ledger = (await c.query('select version,checksum from system.schema_migrations order by version'))
    .rows;
  assert.equal(ledger.length, 22);
  return { tables: metrics, foreignKeys: count.total, ledger: sha(JSON.stringify(ledger)) };
}

const appKey = randomBytes(32).toString('base64'),
  lookup = randomBytes(32).toString('base64');
const sensitive = randomBytes(16).toString('hex') + '@example.invalid';

async function verifyProtectedField(c) {
  const {
    rows: [r],
  } = await c.query(
    `select convert_from(email_ciphertext,'utf8') as ciphertext,encryption_key_version as version,encode(email_lookup_hmac,'base64') as lookup from identity.contact_emails where user_id=$1`,
    [subject],
  );
  assert.equal(r.version, 'fixture-v1');
  assert.equal(r.lookup, hmacLookup(sensitive, lookup));
  assert.equal(
    await decryptField({ ciphertext: r.ciphertext, encryptionKeyVersion: r.version }, appKey),
    sensitive,
  );
  await assert.rejects(
    decryptField(
      { ciphertext: r.ciphertext, encryptionKeyVersion: r.version },
      randomBytes(32).toString('base64'),
    ),
  );
}

export async function seedSources(src, dst, heldObjectKey) {
  const mig = new URL('../../../database/planetscale/migrations/', import.meta.url);
  const files = (await readdir(mig)).filter((n) => /^\d{4}_.+\.sql$/.test(n)).sort();
  assert.equal(files.length, 22);
  async function install(c, actor, discr) {
    for (const file of files) await c.query(await readFile(new URL(file, mig), 'utf8'));
    for (const file of files)
      await c.query('insert into system.schema_migrations (version,checksum) values($1,$2)', [
        file.slice(0, 4),
        sha(await readFile(new URL(file, mig))),
      ]);
    await c.query("insert into identity.users(id,status) values ($1,'locked')", [actor]);
    await c.query(
      "insert into identity.admin_memberships(user_id,access_subject_hmac,role) values ($1,$2,'administrator')",
      [actor, Buffer.alloc(32, discr)],
    );
    await c.query(
      "insert into system.feature_flags(flag_key,enabled,policy_version) values ('identity.first_admin_bootstrap_consumed',true,'fixture') on conflict (flag_key) do update set enabled=true",
    );
    await c.query(
      "insert into system.audit_events(id,actor_id,action,correlation_id) values ($1,$2,'identity.first_admin_bootstrapped','fixture')",
      [uuid(300 + discr), actor],
    );
    const schemas = (
      await c.query(
        `select distinct quote_ident(schemaname) n from pg_tables where schemaname not in ('pg_catalog','information_schema')`,
      )
    ).rows;
    for (const { n } of schemas) {
      await c.query(`grant usage on schema ${n} to fixture_reader`);
      await c.query(`grant select on all tables in schema ${n} to fixture_reader`);
    }
  }
  await install(src, old, 1);
  await install(dst, member, 2);
  await src.query(
    "insert into identity.email_credentials(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,hmac_key_version,password_hash) values ($1,$2,$3,'fixture-v1','fixture-v1','{}')",
    [old, randomBytes(36), randomBytes(32)],
  );
  await src.query('insert into identity.refresh_token_families(id,user_id) values($1,$2)', [uuid(21), old]);
  await src.query(
    "insert into identity.auth_sessions(id,user_id,refresh_family_id,refresh_token_hash,expires_at) values($1,$2,$3,$4,now()+interval '1 day')",
    [uuid(22), old, uuid(21), randomBytes(32)],
  );
  await src.query(
    "insert into identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider) values ($1,$2,$3,'fixture-v1','email')",
    [old, randomBytes(36), randomBytes(32)],
  );
  await src.query(
    "insert into identity.provider_links(id,user_id,provider,provider_subject_hmac) values ($1,$2,'email',$3)",
    [uuid(23), old, randomBytes(32)],
  );
  await src.query(
    "insert into identity.handles(user_id,handle,handle_normalized) values ($1,'legacy','legacy')",
    [old],
  );
  await src.query('insert into social.profiles(user_id) values ($1)', [old]);
  for (const [i, table] of [
    'identity.email_verification_tokens',
    'identity.password_reset_tokens',
  ].entries()) {
    await src.query(
      `insert into ${table}(id,user_id,token_hash,expires_at) values ($1,$2,$3,now()+interval '1 day')`,
      [uuid(24 + i), old, randomBytes(32)],
    );
  }
  assert.ok(Object.values(await principalAuthority(src, old)).every((n) => n === 1));
  await src.query('insert into identity.users(id) values($1)', [subject]);
  const field = await encryptField(sensitive, appKey, 'fixture-v1');
  await src.query(
    `insert into identity.contact_emails(user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,source_provider) values ($1,convert_to($2,'utf8'),decode($3,'base64'),$4,'migration')`,
    [subject, field.ciphertext, hmacLookup(sensitive, lookup), field.encryptionKeyVersion],
  );
  await src.query(
    "insert into moderation.cases(id,content_type,content_id,policy_version,source_event_id) values ($1,'post',$2,'fixture',$3)",
    [uuid(10), uuid(11), uuid(12)],
  );
  await src.query(
    "insert into moderation.decisions(id,case_id,outcome,policy_version,decided_by) values ($1,$2,'queue','fixture',$3)",
    [uuid(13), uuid(10), old],
  );
  await src.query(
    "insert into moderation.enforcement_events(id,case_id,subject_id,action,reason_code,policy_version,actor_id) values ($1,$2,$3,'review','fixture','fixture',$4)",
    [uuid(14), uuid(10), subject, old],
  );
  await src.query(
    "insert into system.outbox_events(id,event_type,aggregate_type,aggregate_id,actor_id,payload,dispatched_at) values ($1,'fixture','user',$2,$3,'{}',now()),($4,'fixture','user',$2,null,'{}',null)",
    [uuid(15), subject, old, uuid(16)],
  );
  for (const i of [17, 18])
    await src.query(
      `insert into trust.user_activity_events(id,user_id,actor_user_id,event_type,category,source,source_event_id,correlation_id,title,explanation,result,policy_version,reputation_effect,retention_class,retention_until,created_at)
      values ($1,$2,$3,'fixture','moderation','admin_api',$1,'fixture','fixture','fixture','succeeded','fixture','none','moderation',now()+interval '30 days',now())`,
      [uuid(i), subject, old],
    );
  await src.query(`insert into privacy.legal_holds(id,subject_id,reason) values ($1,$2,'fixture')`, [
    uuid(19),
    subject,
  ]);
  await src.query(
    `insert into privacy.subject_data_locations(subject_id,store_type,resource_reference,entity_type,entity_id,authoritative_or_derived,retention_class,legal_hold_state) values ($1,'r2',$2,'fixture',$3,'authoritative','fixture','held')`,
    [subject, heldObjectKey, uuid(20)],
  );
  const historicalReferences = await historicalActors(src),
    newAdminState = await control(dst);
  assert.deepEqual(
    Object.values(historicalReferences).map((r) => r.length),
    [1, 1, 1, 2],
  );
  assert.equal(newAdminState.memberships.length, 1);
  assert.equal(newAdminState.memberships[0].role, 'administrator');
  assert.equal(newAdminState.memberships[0].active, true);
  assert.equal(newAdminState.latch.enabled, true);
  assert.equal(newAdminState.events.length, 1);

  return { historicalReferences, newAdminState };
}
export {
  old,
  member,
  subject,
  principalAuthority,
  control,
  historicalActors,
  inventory,
  verifyProtectedField,
  sensitive,
};
