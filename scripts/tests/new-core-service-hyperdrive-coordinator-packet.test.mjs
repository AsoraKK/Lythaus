import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import proposal from '../../database/planetscale/proposals/new-core-auth-acceptance-views.json' with {type:'json'};
import { transition } from '../ci/production-database-cutover.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const source = proposal.statements.join('\n')+'\n';
const fixture = readFileSync(new URL('./fixtures/new-core-coordinator-observations.sql',import.meta.url),'utf8').replaceAll('\r\n','\n');
const inspector = readFileSync(new URL('../ci/new-core-service-session-coordinator.mjs',import.meta.url),'utf8');

test('the coordinator proposal contains only the reviewed migration-owner statements from the PG17 rehearsal',()=>{
  const {destination} = transition;
  for (const key of ['database','databaseId','branchId']) assert.equal(proposal[key],destination[key]);
  assert.equal(proposal.branch,transition.branch);
  assert.equal(proposal.sqlDatabase,transition.logicalDatabase);
  assert.equal(proposal.requiredOwner,'lythaus_migrations');
  assert.equal(proposal.recipientGroup,'lythaus_auth_acceptance');
  assert.equal(proposal.providerRole,'lythaus-production-auth-acceptance');
  assert.equal(proposal.requiredBinding,'DB_ADMIN_FRESH');
  assert.equal(digest(source),'215c9bb41689ad8d441027e15170f90d1c5278abddbde426eb54efc4838d9959');
  assert.equal(proposal.statementsSha256,digest(source));
  const start=fixture.indexOf('GRANT USAGE ON SCHEMA system');
  assert.ok(start>0);
  assert.equal(fixture.slice(start),source+'COMMIT;\n');
  assert.doesNotMatch(source,/CREATE ROLE|ALTER |COMMIT|REVOKE|GRANT OPTION|lythaus_admin|token_hash|password_hash/i);
  const views=[...source.matchAll(/^CREATE VIEW (system\.acceptance_\w+) WITH \(security_barrier=true\) AS$/gm)];
  assert.equal(new Set(views.map(v=>v[1])).size,6);
  assert.equal(proposal.expectedViews,6);
  assert.ok(inspector.includes(proposal.expectedViewsSha256));
});

test('the five grant statements expand to the pinned 76 distinct privileges for the coordinator alone',()=>{
  const grants = source.trim().split(';').map(s=>s.trim()).filter(s=>s.startsWith('GRANT '));
  assert.equal(grants.length,5);
  const rows=[];
  for (const grant of grants) {
    const [,operations,target]=grant.match(/^GRANT ([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO lythaus_auth_acceptance$/);
    if (target==='SCHEMA system') rows.push('schema system '+operations);
    else if (operations==='SELECT') {
      for (const view of target.split(',')) rows.push('table '+view.trim()+' SELECT');
    } else {
      for (const [,op,columns] of operations.matchAll(/(SELECT|INSERT|UPDATE) \(([^)]+)\)/g)) {
        for (const col of columns.split(',')) rows.push('column '+target+'.'+col.trim()+' '+op);
      }
    }
  }
  assert.equal(rows.length,76);
  assert.equal(new Set(rows).size,76);
  assert.equal(proposal.expectedPrivileges,76);
  const hash=digest(JSON.stringify(rows.sort()));
  assert.equal(hash,'84657177336db173917d6d980c6081c1d3bcb6c0536f3474c5d98fecf42c587d');
  assert.equal(hash,proposal.expectedGrantsSha256);
  assert.ok(inspector.includes(hash));
});
