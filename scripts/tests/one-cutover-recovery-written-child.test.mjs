import test from 'node:test';
import assert from 'node:assert/strict';
import { pins } from '../ci/one-cutover-recovery-native.mjs';
import { APPLICATION_SCHEMAS } from '../ci/product-integrity-schema-contract.mjs';
import { writtenFacts } from '../recovery/native-integrity.mjs';
import { captureWrittenChild } from '../recovery/written-child.mjs';
import { qualifyTemporaryReader } from '../recovery/new-core-snapshot.mjs';

const minute=60_000,start=Date.parse('2026-12-20T12:00:00.000Z');
const iso=minutes=>new Date(start+minutes*minute).toISOString();
const main='xwkb9quljkzd',volume=26*2**30,roleId='abc456abc456',role='pscale_api_'+roleId;
const host='aws-eu-central-1-2.pg.psdb.cloud';
const plan=pins({BEGIN:iso(0),GITHUB_RUN_ID:'12',GITHUB_SHA:'a'.repeat(40),PACKET:'d'.repeat(64),BACKUP:'abc123abc123'},start);
const child={id:'abcdef012345',name:plan.name,region:{slug:'eu-central'},cluster_name:'PS_5_AWS_ARM',
  cluster_architecture:'aarch64',ready:true,state:'ready',created_at:iso(1),deleted_at:null,default:false,
  deletion_protected:false,kind:'postgresql',minimum_storage_bytes:volume,maximum_storage_bytes:volume,
  storage_type:'gp3',storage_iops:3000,storage_throughput_mibs:125,replicas:0,has_replicas:false};
const backup={id:plan.backup,database_branch:{id:main},state:'success',protected:true,pvc_size:volume,
  deleted_at:null,started_at:iso(-350),completed_at:iso(-1),expires_at:iso(121),restored_branches:[child]};
const row={type:'BranchRole',id:roleId,name:'lythaus-recovery-reader-'+plan.run,branch:child,
  database_name:'postgres',base_username:role,username:role+'.'+child.id,ready:true,default:false,access_host_url:host,
  expired:false,with_replication:false,dropped_at:null,disabled_at:null,deleted_at:null,
  inherited_roles:['pg_read_all_data'],created_at:iso(2),expires_at:iso(32)};
const connectionString='postgresql://'+row.username+':synthetic@'+host+'/postgres?sslmode=verify-full';
const path='/organizations/lythaus/databases/lythaus-new-core/branches/'+plan.name+'/roles/'+roleId;
const snapshot={snapshotAt:iso(6),tables:102,sequences:2,facts:{matrix:'c'.repeat(64)}};

function fixture() {
  const events=[],options=[],queries=[];
  const input={plan,child,backup,roleId,connectionString,readRole:async route=>{events.push(route);return row;}};
  const client={on(name,fn){this[name]=fn;},async connect(){events.push('connect');},
    async query(sql,params){queries.push({sql,params});events.push('rights');return {rows:[{qualified:true}]};},
    async end(){events.push('close');}};
  let at=5;
  const deps={now:()=>start+at*minute,createClient:config=>{options.push(config);return client;},
    async inspectSnapshot(db,scope,facts,authorize){
      assert.deepEqual(scope,{branch:child.id,role});
      assert.equal(facts,writtenFacts);
      await authorize(db);
      events.push('measure');
      at=7;
      return snapshot;
    }};
  return {events,options,queries,input,client,deps,run:()=>captureWrittenChild(input,deps)};
}

test('child observer binds both role GETs to one child and verifies effective grants before measuring',async()=>{
  const f=fixture();
  assert.deepEqual(await f.run(),{marker:{...snapshot,branch:child.id},observedAt:iso(7),roleId});
  assert.deepEqual(f.events,[path,'connect','rights','measure','close',path]);
  assert.deepEqual(f.options,[{user:row.username,password:'synthetic',database:'postgres',host,port:5432,
    ssl:{rejectUnauthorized:true,servername:host,minVersion:'TLSv1.2'},
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog -c row_security=off -c lock_timeout=3000 -c transaction_timeout=120000',
    connectionTimeoutMillis:10000,statement_timeout:15000,query_timeout:20000}]);
  assert.deepEqual(f.queries[0].params,[role,APPLICATION_SCHEMAS]);
  for (const check of ['transaction_read_only','rolbypassrls','pg_write_all_data','admin_option',
    'has_database_privilege','has_schema_privilege','has_sequence_privilege','has_any_column_privilege','has_table_privilege']) {
    assert.ok(f.queries[0].sql.includes(check));
  }
  assert.throws(()=>qualifyTemporaryReader(row,roleId,plan.run,start+5*minute),/temporary_reader_policy/);
});

test('invalid targets, unsafe URL options, unverified lineage and closed windows never invoke either provider',async()=>{
  const changes=[{roleId:'../main'},{backup:{...backup,protected:false}},{child:{...child,id:main}},
    {child:{...child,name:'main'}},{backup:{...backup,restored_branches:[child,child]}},
    {plan:{...plan,run:'other'}},{plan:{...plan,end:plan.end+1}},
    ...[[host,'localhost'],[child.id,main],[role,'lythaus_migrations'],['synthetic',''],
      ['verify-full','require'],['verify-full','verify-full&options=-c'],['postgres?','other?']]
      .map(pair=>({connectionString:connectionString.replace(...pair)}))];
  for (const change of [...changes,{at:60},{at:0}]) {
    const f=fixture();
    if ('at' in change) f.deps.now=()=>start+change.at*minute;
    else Object.assign(f.input,change);
    await assert.rejects(f.run(),{message:'native_child_scope'});
    assert.deepEqual(f.events,[]);
    assert.deepEqual(f.options,[]);
  }
});

test('temporary role must belong to this child and run with only read access and a bounded lifetime',async()=>{
  for (const delta of [{name:'lythaus-recovery-reader-99'},{id:'ffffffffffff'},{branch:{id:main,name:'main'}},
    {branch:{...child,deleted_at:iso(3)}},{access_host_url:'localhost'},{drop_failed:true},
    {base_username:'lythaus_migrations'},{username:role+'.'+main},{default:true},{ready:false},{disabled_at:iso(3)},
    {inherited_roles:['pg_read_all_data','pg_write_all_data']},{inherited_roles:['pg_write_all_data']},
    {with_replication:true},{created_at:iso(0),expires_at:iso(30)},{expires_at:iso(33)},{expires_at:iso(6)}]) {
    const f=fixture();
    f.input.readRole=async()=>({...row,...delta});
    await assert.rejects(f.run(),{message:'native_child_reader'});
    assert.deepEqual(f.options,[]);
  }
});

test('unverified TLS, failed authority, disconnects and partial inventories close the client and return no evidence',async()=>{
  for (const change of [
    f=>{delete f.deps.inspectSnapshot;f.client.connection={stream:{encrypted:true,authorized:false}};},
    f=>{f.client.query=async()=>({rows:[{qualified:false}]});},
    f=>{f.client.connect=async()=>{throw Error(connectionString);};},
    f=>{f.client.query=async()=>{throw Error('private row');};},
    f=>{f.deps.inspectSnapshot=async()=>snapshot;},
    f=>{f.client.connect=async()=>f.client.error(Error(connectionString));},
    f=>{const inspect=f.deps.inspectSnapshot;f.deps.inspectSnapshot=async(...args)=>({...await inspect(...args),tables:101});},
  ]) {
    const f=fixture();
    change(f);
    await assert.rejects(f.run(),{message:'native_child_snapshot'});
    assert.equal(f.events.at(-1),'close');
    if (f.events.includes('measure')) assert.ok(f.events.includes('rights'));
  }
});

test('role replacement, revocation, provider errors and stale or future snapshots invalidate the observation',async()=>{
  for (const delta of [{expires_at:iso(31)},{deleted_at:iso(7)},null,{snapshotAt:iso(5)},{snapshotAt:iso(8)}]) {
    const f=fixture();
    const inspect=f.deps.inspectSnapshot;
    let read=0;
    f.input.readRole=async()=>{
      if (++read===1) return row;
      if (!delta) throw Error(connectionString);
      return {...row,...delta};
    };
    f.deps.inspectSnapshot=async(...args)=>{
      const result=await inspect(...args);
      return {...result,snapshotAt:delta?.snapshotAt??result.snapshotAt};
    };
    await assert.rejects(f.run(),{message:'native_child_recheck'});
  }
});
