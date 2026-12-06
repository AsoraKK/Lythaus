import test from 'node:test';
import assert from 'node:assert/strict';
import { rootCertificates } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TARGET } from '../ci/lythaus-new-core-isolation-review.mjs';
import { checkTokenPermission } from '../ci/isolated-credential-provider.mjs';
import { attachments, caId, cloudflare, expectedOrigin, login, name, verifyInventory, verifyReadback } from '../ci/new-core-admin-hyperdrive-inventory.mjs';
import { checkCapacity, checkOtherRuns, connection, control, createOnce } from '../ci/new-core-admin-hyperdrive.mjs';

const id = 'd'.repeat(32);
const user = login+'.'+TARGET.branch;
const config = {id,name,origin:{...expectedOrigin,user},caching:{disabled:true},origin_connection_limit:5,
  mtls:{sslmode:'verify-full',ca_certificate_id:caId}};
const isolated = {...config,id:TARGET.hyperdrive,name:'isolated',origin_connection_limit:10,
  origin:{...expectedOrigin,user:'pscale_api_1rggg2c6gwtc.'+TARGET.branch}};
const before = [TARGET.hyperdrive];
const page = rows => ({result:rows,result_info:{page:1,count:rows.length,total_count:rows.length}});

test('one fixed POST has the exact reviewed account, explicit origin, TLS, CA, cache and pool', async () => {
  const calls = [];
  const api = cloudflare('fixture',async (url,options) => {
    calls.push([url,options]); return Response.json({success:true,result:{id}});
  });
  await api.create('fake-only');
  assert.throws(() => api.create('fake-only'),/not_permitted/);
  assert.equal(calls.length,1);
  const [[url,options]] = calls;
  assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+TARGET.account+'/hyperdrive/configs');
  assert.equal(options.method,'POST'); assert.equal(options.redirect,'error');
  const {id:unused,...expected} = config;
  assert.deepEqual(JSON.parse(options.body),{...expected,origin:{...expected.origin,password:'fake-only'}});
});

test('unavailable dispatch product is distinguished from generic permission denial',async () => {
  for (const [code,allowed] of [[10121,true],[10000,false]]) {
    const api = cloudflare('fixture',async () => Response.json({success:false,errors:[{code,
      message:'You do not have access to dispatch namespaces.'}]},{status:403}));
    const get = () => api.get('/workers/dispatch/namespaces');
    if (allowed) assert.equal((await get()).disabled,true);
    else await assert.rejects(get,/403/);
  }
});

test('protected token identity, policy group and scope must match together',async () => {
  const pin = {id:'a'.repeat(32),permission:'b'.repeat(32)};
  const get = (id,permission,account) => async url => Response.json({success:true,result:{id,status:'active',
    ...(url.endsWith('/verify') ? {} : {policies:[{effect:'allow',permission_groups:[{id:permission,name:'Hyperdrive Write'}],
      resources:{['com.cloudflare.api.account.'+account]:'*'}}]})}});
  assert.equal(await checkTokenPermission('fixture',get(pin.id,pin.permission,TARGET.account),pin),'token_metadata');
  for (const args of [[id,pin.permission,TARGET.account],[pin.id,id,TARGET.account],[pin.id,pin.permission,id]]) {
    await assert.rejects(() => checkTokenPermission('fixture',get(...args),pin));
  }
});

test('rejects duplicates, changed commitments, and mismatched post-create settings',() => {
  assert.deepEqual(verifyInventory([isolated]),before);
  for (const duplicate of [{...config,name:'different'}, {...config,name:name.toUpperCase(),origin:{...config.origin,user:'other'}},
    {...config,name:'other',origin:{...config.origin,user:'other.'+TARGET.branch}}]) {
    assert.throws(() => verifyInventory([isolated,duplicate]));
  }
  assert.throws(() => verifyInventory([{...isolated,origin_connection_limit:15}]));
  for (const drift of [{mtls:{...config.mtls,sslmode:'require'}},{caching:{disabled:false}},
    {origin:{...config.origin,port:6432}},{origin_connection_limit:6},{name:'different'}]) {
    assert.throws(() => verifyReadback(id,{...config,...drift},[isolated,config],before));
    assert.throws(() => verifyReadback(id,config,[isolated,{...config,...drift}],before));
  }
  assert.throws(() => verifyReadback(id,config,[isolated,config],[]));
  assert.throws(() => verifyReadback('e'.repeat(32),config,[isolated,config],before));
});

test('read-only client uses only the approved CA and qualified login, decoding the password once',() => {
  const pem = rootCertificates.find(p => new X509Certificate(p).fingerprint256.startsWith('96:BC:EC:06'));
  const cert = {id:caId,ca:true,certificates:pem};
  const raw = 'postgres://'+user+':fake%2525%40example@'+expectedOrigin.host+'/postgres?sslmode=verify-full';
  const c = connection(raw,cert);
  assert.equal(c.password,'fake%25@example'); assert.equal(c.user,user); assert.equal(c.connectionString,undefined);
  assert.deepEqual(c.ssl,{ca:pem,servername:expectedOrigin.host,rejectUnauthorized:true});
  assert.match(c.options,/default_transaction_read_only=on/);
  for (const bad of [raw.replace('verify-full','require'),raw.replace(user,login),raw.replace(expectedOrigin.host,'localhost')]) {
    assert.throws(() => connection(bad,cert));
  }
  assert.throws(() => connection(raw,{...cert,certificates:pem+pem}));
  assert.throws(() => connection(raw,{...cert,certificates:rootCertificates.find(p => p !== pem)}));
});

test('session budget includes the observer, excludes server reserves and checks both soft commitments',() => {
  const row = {sampled:new Date(),identity:true,maximum:25,super_reserved:3,reserved:0,total:19,isolated:10,production:5};
  assert.equal(checkCapacity(row).other,4);
  for (const diff of [{identity:false},{reserved:1},{total:20},{isolated:11},{production:6},{total:0},
    {total:5,isolated:0,production:0}]) assert.throws(() => checkCapacity({...row,...diff}));
});

function writeFixture(failure) {
  const writes = [], reports = [],getPaths = [];
  const api = {create:async () => {
    writes.push(id);
    if (failure === 'lost') throw Error('private fixture transport message');
    return {result:{id}};
  },get:async path => {
    getPaths.push(path);
    if (path === '/hyperdrive/configs/'+id) return {result:config};
    assert.match(path,/^\/hyperdrive\/configs\?/); return page([isolated,config]);
  }};
  const run = () => createOnce({api,password:'fixture',before,baseline:{hash:'before'},
    recheck:async () => { if (failure === 'stale') throw Error('stale'); },report:s => reports.push(s),
    scan:async (_,candidate) => { assert.equal(candidate,id); return {hash:failure === 'drift' ? 'changed' : 'before'}; }});
  return {run,writes,reports,getPaths};
}
test('acknowledged create requires independent GET and list twice plus attachment comparison',async () => {
  const f = writeFixture();
  const receipt = await f.run();
  assert.equal(receipt.attachments,0); assert.equal(receipt.id,id); assert.equal(f.getPaths.length,4);
  assert.deepEqual(f.writes,[id]);
});
test('expired preflight sends nothing, drift withholds success, lost acknowledgement reconciles without retry', async () => {
  for (const outcome of ['stale','drift','lost']) {
    const f = writeFixture(outcome); await assert.rejects(f.run);
    assert.equal(f.writes.length,outcome === 'stale' ? 0 : 1);
    if (outcome === 'lost') {
      assert.equal(f.getPaths.length,2); assert.match(f.reports.join(' '),/Unacknowledged matching candidate/);
      assert.doesNotMatch(f.reports.join(' '),/private fixture/);
    }
  }
});

function surfaces(change = {}) {
  const pins = [
    ['lythaus-admin-api-new-core-test','260d15e3-dd61-47db-bbf4-5dd3839141a5',TARGET.hyperdrive],
    ['lythaus-admin-api-development','14f1b832-5f0e-45a3-a031-7fe775d53109','6bfbb0eab42642e8ad294dbf59294ed3'],
    ['lythaus-auth-acceptance-coordinator-development','53692f33-6de6-45cc-8b72-08e14c6998a6','6bfbb0eab42642e8ad294dbf59294ed3'],
  ];
  return {get:async path => {
    if (path.startsWith('/workers/workers?')) return page(pins.map(([name,id]) => ({name,id})));
    if (path.includes('/previews?')) return page([]);
    if (path === '/workers/dispatch/namespaces') return page(change.dispatch ? [{id:'ns'}] : []);
    if (path.startsWith('/pages/projects?')) return page([{id:'page',name:'page',deployment_configs:{preview:{},production:change.pages ?? {}}}]);
    if (path.startsWith('/pages/projects/page/deployments?')) return page([{id:change.pagesHead ?? 'immutable',project_id:'page'}]);
    const [,version,binding] = pins.find(([name]) => path.startsWith('/workers/scripts/'+name+'/'));
    if (path.endsWith('/deployments')) return {result:{deployments:[{id:'release',versions:[{version_id:version,percentage:100}]}]}};
    if (path.includes('deployable=true')) {
      const items = [{id:version},{id:change.staged ?? 'staged'}]; return {result:{items},result_info:{total_count:items.length}};
    }
    assert.ok(path.endsWith('/versions/'+version));
    return {result:{id:version,resources:{bindings:[{type:'hyperdrive',name:'DB_ADMIN_FRESH',id:binding},
      ...(change.binding ? [{type:'hyperdrive',name:'OTHER',id:change.binding}] : [])]}}};
  }};
}
test('covers serving, staged and preview surfaces, Pages and dispatch entitlement',async () => {
  const a = await attachments(surfaces());
  assert.deepEqual(await attachments(surfaces(),id),a); assert.equal(a.deployableVersions,6);
  for (const diff of [{staged:'fresh'},{pagesHead:'fresh'}]) assert.notEqual((await attachments(surfaces(diff),id)).hash,a.hash);
  for (const diff of [{binding:id},{pages:{hyperdrive_bindings:{DB:{id}}}},{dispatch:true}]) {
    await assert.rejects(() => attachments(surfaces(diff),id));
  }
});

test('prior admitted write step and competing cutover queue each stop a new operation',async () => {
  for (const mode of ['previous','competing','quiet']) {
    const read = async path => {
      if (path.includes('/jobs?')) return {total_count:1,jobs:[{steps:[{name:'Create once and independently verify the unbound connector',started_at:'time'}]}]};
      const runs = path.includes('/workflows/') && mode === 'previous' ? [{id:7}]
        : path.includes('status=waiting') && mode === 'competing' ? [{id:8,path:'.github/workflows/production-release.yml'}] : [];
      return {total_count:runs.length,workflow_runs:runs};
    };
    if (mode === 'quiet') await checkOtherRuns('6',read);
    else await assert.rejects(() => checkOtherRuns('6',read));
  }
});

function changingRunList(scope, pages) {
  const requests = [], waits = [];
  const read = async path => {
    if (path.includes('/jobs?')) return {total_count:0,jobs:[]};
    const selected = scope === 'history' ? path.includes('/workflows/') : path.includes('status='+scope+'&');
    if (!selected) return {total_count:0,workflow_runs:[]};
    requests.push(Number(new URLSearchParams(path.split('?')[1]).get('page')));
    assert.ok(pages.length,'unexpected inventory read');
    return pages.shift();
  };
  return {requests,waits,run:() => checkOtherRuns('6',read,async ms => { waits.push(ms); })};
}

test('an inconsistent active list restarts from page one and still detects a competing release',async () => {
  const empty = {total_count:1,workflow_runs:[]};
  const competing = {id:8,path:'.github/workflows/production-release.yml'};
  for (const rows of [[],[competing]]) {
    const f = changingRunList('waiting',[empty,{total_count:rows.length,workflow_runs:rows}]);
    if (rows.length) await assert.rejects(f.run,/competing_operation/);
    else await f.run();
    assert.deepEqual(f.requests,[1,1]); assert.equal(f.waits.length,1);
  }
});

test('partial history, duplicate IDs and changing totals cannot certify a complete inventory',async () => {
  const runs = [{id:6},{id:7}];
  const first = {total_count:3,workflow_runs:runs};
  for (const last of [{total_count:3,workflow_runs:[]},{total_count:3,workflow_runs:[runs[0]]},
    {total_count:2,workflow_runs:[]},{total_count:3,workflow_runs:[{id:8},{id:9}]}]) {
    const f = changingRunList('history',[first,last,first,last,first,last]);
    await assert.rejects(f.run,/github_inventory_incomplete.*history.*page=2.*total=.*received=/);
    assert.deepEqual(f.requests,[1,2,1,2,1,2]); assert.equal(f.waits.length,2);
  }
  const ok = changingRunList('history',[first,{total_count:3,workflow_runs:[{id:8}]}]);
  await ok.run(); assert.deepEqual(ok.requests,[1,2]); assert.deepEqual(ok.waits,[]);
});

test('malformed inventory and transport failures stop immediately',async () => {
  const malformed = changingRunList('queued',[{total_count:'1',workflow_runs:[]}]);
  await assert.rejects(malformed.run,/github_inventory_invalid.*queued/);
  assert.deepEqual(malformed.requests,[1]); assert.deepEqual(malformed.waits,[]);
  let calls = 0;
  await assert.rejects(() => checkOtherRuns('6',async () => { calls++; throw Error('fixture transport failure'); }),
    /fixture transport failure/);
  assert.equal(calls,1);
});

test('dispatch gate ties approvals to its run, current source, receipt and 30-minute window',async () => {
  const sha = 'c'.repeat(40), path = '.github/workflows/new-core-production-admin-hyperdrive.yml';
  const repo = 'AsoraKK/Lythaus';
  const owner = repo.split('/')[0];
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'1010752912',
    GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:owner,GITHUB_ACTOR_ID:'211295889',
    GITHUB_TRIGGERING_ACTOR:owner,GITHUB_SHA:sha,REQUESTED_CONTROL_SHA:sha,REQUESTED_SCHEMA_SHA:'050b1d1a3e973b367c28eae9617840e5d4816573',
    REQUESTED_TARGET:'lythaus/lythaus-new-core/main',CONFIRM_CREATE:'true',GITHUB_RUN_ID:'5',GITHUB_WORKFLOW_SHA:sha,
    GITHUB_WORKFLOW_REF:repo+'/'+path+'@refs/heads/main',GITHUB_JOB:'create'};
  const time = Date.now(), prior = '2d638ac289a0521abc25aedf5c0ae671fcc4d19e';
  const run = {id:5,path,repository:{id:1010752912},head_sha:sha,head_branch:'main',event:'workflow_dispatch',run_attempt:1,
    actor:{id:211295889},triggering_actor:{id:211295889},status:'in_progress',created_at:new Date(time).toISOString()};
  const read = async suffix => {
    if (suffix.startsWith('/git/')) return {ref:'refs/heads/main',object:{sha}};
    if (suffix.endsWith('/5')) return run;
    if (suffix.includes('/jobs/')) return {id:145061542492,run_id:47338939759,run_attempt:1,head_sha:prior,
      name:'Inspect initial production Admin (post-stage-3-direct-admin)',conclusion:'success',
      steps:[{name:'Verify only the reviewed initial Admin credential and ACL receipts',conclusion:'success'}]};
    return {...run,id:47338939759,path:'.github/workflows/lythaus-new-core-secret-preflight.yml',head_sha:prior,conclusion:'success'};
  };
  const gate = async args => {
    assert.equal(args.approvalComment,'Approve one unbound Lythaus production Admin Hyperdrive at '+sha+' run 5');
    assert.equal(args.requireApproval,true); assert.equal(args.environmentId,18972418184);
    return {existing_owner_review_gate_verified:true,owner_approval_recorded:true};
  };
  await control(env,'create',read,gate,() => time);
  await assert.rejects(() => control(env,'create',read,gate,() => time+1800000));
  await assert.rejects(() => control({...env,GITHUB_RUN_ATTEMPT:'2'},'create',read,gate));
  await assert.rejects(() => control({...env,REQUESTED_CONTROL_SHA:prior},'create',read,gate));
  await assert.rejects(() => control(env,'create',read,async () => ({existing_owner_review_gate_verified:true})));
  const planEnv = {...env,GITHUB_JOB:'plan'};
  const planGate = async args => {
    assert.equal(args.requireApproval,false);
    return {existing_owner_review_gate_verified:true};
  };
  for (const competing of [false,true]) {
    const scopes = [];
    const planRead = async suffix => {
      if (!suffix.includes('per_page=25')) return read(suffix);
      const scope = new URLSearchParams(suffix.split('?')[1]).get('status') ?? 'history';
      scopes.push(scope);
      const rows = scope === 'waiting' && competing ? [{id:9,path:'.github/workflows/production-release.yml'}] : [];
      return {total_count:rows.length,workflow_runs:rows};
    };
    const plan = () => control(planEnv,'plan',planRead,planGate,() => time);
    if (competing) await assert.rejects(plan,/competing_operation/);
    else assert.match((await plan()).comment,/ run 5$/);
    assert.deepEqual(scopes.sort(),['history','in_progress','pending','queued','requested','waiting']);
  }
  const workflow = readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  assert.equal((workflow.match(/secrets\.CLOUDFLARE_API_TOKEN/g) ?? []).length,1);
  assert.ok(workflow.includes('environment: production') && workflow.includes('needs: plan'));
});
