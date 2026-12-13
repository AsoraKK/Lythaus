import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import ts from 'typescript';
import { exactInitialCatalog, forecastHistoricalRaw, globalInventorySql, initialAdditions, projectHistoricalRaw } from '../ci/new-core-cutover-acl-projection.mjs';
import { loadVerifiedSchemaReaders } from '../ci/lythaus-new-core-admin-inputs.mjs';

const root = new URL('../../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const manifest = JSON.parse(read('database/planetscale/verification/production-admin-reviewed-columns.json'));
const group = 'lythaus_production_admin';
const login = 'fixture_production_admin';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ident = name => { assert.match(name, /^[a-z][a-z0-9_]*$/); return '"' + name + '"'; };
const relationName = name => name.split('.').map(ident).join('.');
assert.equal(manifest.group,group);
assert.equal(manifest.status,'BLOCKED_FOR_FULL_PRODUCTION');

function sourceStatements(file, include) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const result = [];
  function visit(node, name = '') {
    if (ts.isFunctionDeclaration(node)) name = node.name?.text;
    if (ts.isVariableDeclaration(node) && include('constant', node.name.getText(source))) {
      assert.ok(ts.isNoSubstitutionTemplateLiteral(node.initializer));
      result.push(node.initializer.text);
    }
    if (ts.isCallExpression(node) && ['query','transaction'].includes(node.expression.getText(source))
        && include('query', name, node.arguments[0]?.getText(source))) {
      assert.equal(node.expression.getText(source),'query', 'review new transaction call');
      const sql = node.arguments[1];
      if (ts.isTemplateExpression(sql)) {
        assert.equal(name,'setChallenge');
        assert.equal(sql.templateSpans.length,1);
        assert.equal(sql.templateSpans[0].expression.getText(source),'column');
        const approved = ['initial_verification_challenge_id','resend_verification_challenge_id','password_reset_challenge_id'];
        const sourceColumn = source.text.match(/const column = kind === 'initial'[^;]+;/g);
        assert.deepEqual(sourceColumn, ["const column = kind === 'initial' ? 'initial_verification_challenge_id' : kind === 'resend' ? 'resend_verification_challenge_id' : 'password_reset_challenge_id';"]);
        for (const column of approved) result.push(sql.head.text + column + sql.templateSpans[0].literal.text);
      } else {
        assert.ok(ts.isNoSubstitutionTemplateLiteral(sql) || ts.isStringLiteral(sql));
        result.push(sql.text);
      }
    }
    ts.forEachChild(node, child => visit(child, name));
  }
  visit(source);
  return result;
}

const coordinator = sourceStatements('apps/lythaus-auth-acceptance-coordinator/src/index.ts', kind => kind === 'query');
const admin = sourceStatements('apps/lythaus-admin-api/src/index.ts', (kind,name) =>
  kind === 'query' && ['lookupAdmin','enforceAdminRateLimit','listModerationCases'].includes(name));
const diagnostic = sourceStatements('apps/lythaus-admin-api/src/solo-recovery/subject-diagnostic.ts',
  (kind,name) => kind === 'constant' && ['SUBJECT_DIAGNOSTIC_SQL','SUBJECT_DIAGNOSTIC_SESSION_SQL'].includes(name));
const health = 'SELECT current_timestamp AS database_time';
assert.ok(read('apps/lythaus-admin-api/src/index.ts').includes('query(env.DB_ADMIN_FRESH, `' + health + '`)'));
assert.equal(admin.length,3);
assert.equal(diagnostic.length,2);
assert.ok(coordinator.length >= 20);
const statements = [...new Set([...admin, ...diagnostic, health, ...coordinator])];
const initialStatements = [...admin,...diagnostic,health];

const allAcls = `WITH objects(kind,name,acl) AS (
  SELECT 'schema', nspname::text, nspacl FROM pg_namespace
  UNION ALL SELECT 'relation', format('%I.%I',n.nspname,c.relname),c.relacl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  UNION ALL SELECT 'column', format('%I.%I.%I',n.nspname,c.relname,a.attname),a.attacl FROM pg_attribute a
    JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE a.attnum>0 AND NOT a.attisdropped
  UNION ALL SELECT 'function',p.oid::regprocedure::text,p.proacl FROM pg_proc p
  UNION ALL SELECT 'database',datname::text,datacl FROM pg_database
  UNION ALL SELECT 'default',d.oid::text,d.defaclacl FROM pg_default_acl d)
  SELECT kind,name,acl.grantor::regrole::text AS grantor,CASE WHEN acl.grantee=0 THEN 'PUBLIC' ELSE acl.grantee::regrole::text END AS grantee,
         acl.privilege_type AS priv,acl.is_grantable FROM objects CROSS JOIN LATERAL aclexplode(objects.acl) acl
  ORDER BY kind,name,grantor,grantee,priv`;
const url = new URL(process.env.SYNTHETIC_PG_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.pathname,'/postgres');
const db = new pg.Client({connectionString:url.href});
await db.connect();

async function explain(sql) {
  const n = Math.max(0, ...[...sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1])));
  await db.query('EXPLAIN (COSTS OFF) ' + sql, Array(n).fill(null));
}

async function proveMinimum(columns, sourceSql) {
  for (const {table,column,priv,grant} of columns) {
    await db.query('SAVEPOINT missing_column');
    await db.query('REVOKE '+grant+' FROM '+group);
    await db.query('SET LOCAL ROLE '+login);
    let denied = false;
    for (const sql of sourceSql) {
      try { await explain(sql); } catch (error) { assert.equal(error.code,'42501'); denied=true; break; }
    }
    await db.query('ROLLBACK TO SAVEPOINT missing_column');
    await db.query('RELEASE SAVEPOINT missing_column');
    assert.ok(denied, 'unnecessary permission '+table+'.'+column+' '+priv);
  }
}

try {
  await db.query('BEGIN');
  const server = (await db.query(`SELECT current_setting('cluster_name') AS cluster, current_user AS executor,
    current_setting('server_version_num')::int AS version, inet_server_addr()='127.0.0.1'::inet AS loopback,
    (SELECT count(*)::int FROM system.schema_migrations) AS migrations`)).rows[0];
  assert.equal(server.cluster,'lythaus-admin-manifest-fixture');
  assert.equal(server.executor,'postgres');
  assert.equal(server.loopback,true);
  assert.equal(server.version,170012);
  assert.equal(server.migrations,22);
  const readers = await loadVerifiedSchemaReaders();
  async function historicRaw() {
    let rows;
    const result = await readers.schemaGrantFingerprint({query:async (...args)=>{
      const query = await db.query(...args);
      rows = query.rows;
      return query;
    }});
    return {rows,sha256:result.sha256};
  }
  // Model the real isolated inheritance topology independently of the production group.
  await db.query('CREATE ROLE fixture_isolated_admin LOGIN');
  await db.query('GRANT lythaus_admin TO fixture_isolated_admin WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
  const graph = () => db.query(`SELECT roleid::regrole::text AS role, member::regrole::text AS member, grantor::regrole::text AS grantor,
    inherit_option,set_option,admin_option FROM pg_auth_members ORDER BY role,member,grantor`).then(r => r.rows);
  const before = (await db.query(allAcls)).rows;
  const rawBefore = await historicRaw();
  const grantors={databaseGrantor:'postgres',schemaGrantor:'postgres',columnGrantor:'postgres'};
  const globalBefore = (await db.query(globalInventorySql,[JSON.stringify(initialAdditions(grantors))])).rows[0];
  const forecastRaw=forecastHistoricalRaw(rawBefore.rows,grantors);
  assert.deepEqual(globalBefore.additions,[]);
  assert.equal(globalBefore.full_sha256,globalBefore.projected_sha256);
  const oldEdges = await graph();
  const columnRights = role => db.query(`SELECT format('%I.%I.%I',n.nspname,c.relname,a.attname) AS name,
    ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p
      WHERE has_column_privilege($1,c.oid,a.attnum,p) ORDER BY p) AS allowed
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' AND c.relkind IN ('r','v','m','p','f')
      AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1`, [role]).then(r=>r.rows);
  const isolatedBefore = await columnRights('fixture_isolated_admin');
  await db.query('CREATE ROLE '+group+' NOLOGIN NOINHERIT');
  await db.query('CREATE ROLE '+login+' LOGIN');
  await db.query('GRANT '+group+' TO '+login+' WITH INHERIT TRUE, SET FALSE, ADMIN FALSE');
  const privileges = [];
  const add = async (statement,kind,name,priv) => {
    await db.query('GRANT '+statement+' TO '+group);
    privileges.push({kind,name,grantor:'postgres',grantee:group,priv,is_grantable:false});
  };
  await add('CONNECT ON DATABASE postgres','database','postgres','CONNECT');
  for (const schema of manifest.schemas) await add('USAGE ON SCHEMA '+ident(schema),'schema',schema,'USAGE');
  const columns = [];
  async function verifyColumnRights() {
    const expected = columns.map(({table,column,priv}) => table+'.'+column+' '+priv).sort();
    for (const role of [group,login]) {
      const actual = (await columnRights(role)).flatMap(row => row.allowed.map(priv => row.name+' '+priv)).sort();
      assert.deepEqual(actual,expected,'unexpected effective column rights for '+role);
    }
  }
  async function addColumns(relations) {
    for (const [table, rights] of Object.entries(relations)) {
      for (const [priv,names] of Object.entries(rights)) {
        assert.ok(['SELECT','INSERT','UPDATE'].includes(priv));
        for (const column of names) {
          const key = table+'.'+column, grant = priv+' ('+ident(column)+') ON '+relationName(table);
          if (columns.some(row=>row.grant===grant)) continue;
          assert.ok(manifest.relations[table]?.[priv]?.includes(column),key+' exceeds combined manifest');
          const previous = await db.query(`SELECT has_column_privilege('lythaus_admin',$1,$2,$3) AS canonical,
             has_column_privilege('fixture_isolated_admin',$1,$2,$3) AS isolated`,[table,column,priv]);
          assert.deepEqual(previous.rows,[{canonical:true,isolated:true}],key+' '+priv);
          await add(grant,'column',key,priv);
          columns.push({table,column,priv,grant});
        }
      }
    }
  }
  await addColumns(manifest.initialAdminOnly);
  await verifyColumnRights();
  await db.query('SET LOCAL ROLE '+login);
  const rawInitial = await historicRaw();
  const globalInitial = (await db.query(globalInventorySql,['[]'])).rows[0];
  assert.equal(globalBefore.forecast_sha256,globalInitial.full_sha256);
  assert.equal(forecastRaw,rawInitial.sha256);
  const fixtureReceipt = {databaseGrantor:'postgres',schemaGrantor:'postgres',columnGrantor:'postgres',
    before:{globalAclSha256:globalBefore.full_sha256},after:{globalAclSha256:globalInitial.full_sha256}};
  assert.notEqual(rawBefore.sha256,rawInitial.sha256);
  assert.equal(globalInitial.additions.length,42);
  assert.equal(exactInitialCatalog(globalInitial,fixtureReceipt),true);
  assert.equal(await projectHistoricalRaw(db,rawInitial.rows,initialAdditions(fixtureReceipt)),rawBefore.sha256);
  for (const sql of initialStatements) await explain(sql);
  assert.equal((await db.query("SELECT has_any_column_privilege('system.production_auth_acceptance_runs','SELECT') AS ledger")).rows[0].ledger,false);
  await db.query('RESET ROLE');
  await db.query('SAVEPOINT drift');
  await db.query('GRANT SELECT (password_hash) ON identity.email_credentials TO '+group+' WITH GRANT OPTION');
  let changed = (await db.query(globalInventorySql,['[]'])).rows[0];
  assert.equal(exactInitialCatalog(changed,{...fixtureReceipt,after:{globalAclSha256:changed.full_sha256}}),false);
  await db.query('ROLLBACK TO SAVEPOINT drift');
  await db.query('GRANT SELECT (password_hash) ON identity.email_credentials TO fixture_isolated_admin');
  changed = (await db.query(globalInventorySql,['[]'])).rows[0];
  assert.notEqual(changed.projected_sha256,globalBefore.full_sha256);
  assert.equal(exactInitialCatalog(changed,{...fixtureReceipt,after:{globalAclSha256:changed.full_sha256}}),false);
  await db.query('ROLLBACK TO SAVEPOINT drift');
  await db.query('RELEASE SAVEPOINT drift');
  const initialColumns = columns.length;
  await proveMinimum(columns,initialStatements);
  await addColumns(manifest.relations);
  await verifyColumnRights();
  const after = (await db.query(allAcls)).rows;
  assert.deepEqual(after.filter(row => row.grantee !== group),before);
  const stable = rows => rows.map(r => JSON.stringify(r)).sort();
  assert.deepEqual(stable(after.filter(row => row.grantee===group)),stable(privileges));
  assert.deepEqual((await graph()).filter(edge => edge.role!==group && edge.member!==group && edge.member!==login),oldEdges);
  assert.deepEqual(await columnRights('fixture_isolated_admin'),isolatedBefore);
  const boot = 'identity.bootstrap_first_administrator(uuid,bytea,uuid,text)';
  const boundary = (await db.query(`SELECT has_function_privilege('fixture_isolated_admin',$1,'EXECUTE') AS isolated,
    has_function_privilege($2,$1,'EXECUTE') AS production,pg_has_role($2,'lythaus_admin','MEMBER') AS legacy_member,
    pg_has_role($2,$3,'SET') AS assumable, has_any_column_privilege($2,'identity.admin_memberships','UPDATE') AS member_write,
    has_column_privilege($2,'identity.email_credentials','password_hash','SELECT') AS password,
    has_table_privilege($2,'system.audit_events','DELETE') AS audit_delete`,[boot,login,group])).rows[0];
  assert.deepEqual(boundary,{isolated:true,production:false,legacy_member:false,assumable:false,member_write:false,password:false,audit_delete:false});
  const callable = await db.query(`SELECT p.oid::regprocedure::text AS routine FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('public','information_schema')
    AND n.nspname !~ '^pg_' AND has_schema_privilege($1,n.oid,'USAGE') AND has_function_privilege($1,p.oid,'EXECUTE')`,[login]);
  assert.deepEqual(callable.rows,[],'unexpected executable application routines');
  await db.query('SET LOCAL ROLE '+login);
  for (const sql of statements) {
    try { await explain(sql); } catch (error) { throw Error('SQL permission/shape '+error.code+' on '+sql.slice(0,90), {cause:error}); }
  }
  const rateLimit = admin.find(sql => sql.startsWith('INSERT INTO system.rate_limit_windows'));
  for (const count of [1,2]) {
    const upsert = await db.query(rateLimit,['fixture-admin','2026-12-02T12:00:00Z']);
    assert.equal(upsert.rows[0].request_count,count);
  }
  await db.query('RESET ROLE');
  // A column stays in the minimum only if removing it makes an actual reviewed statement fail.
  await proveMinimum(columns,statements);
  console.log(JSON.stringify({status:'SYNTHETIC_SCOPED_MANIFEST_VERIFIED',postgres:server.version,statementCount:statements.length,
    expandedCoordinatorCalls:coordinator.length,initialAdminOnlyColumns:initialColumns,individuallyRequiredColumns:columns.length,
    existingAclEntries:before.length,unchangedIsolatedApplicationColumns:isolatedBefore.length,
    exactNewAclEntries:privileges.length,syntheticAclBefore:digest(before),syntheticAclAfter:digest(after)}));
} finally {
  try { await db.query('ROLLBACK'); } finally { await db.end(); }
}
