import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from 'pg';
import { encodeCursor } from '@lythaus/contracts';
import { ownerSession } from '../../packages/db/src/restricted-session.ts';
import { capacityLogins } from '../ci/new-core-physical-capacity-budget.mjs';
import { betaReader } from '../private-beta/reader.mjs';

const origin='https://app.lythaus.co';
const session='/api/beta/session';
const feed='/api/feed/discover?limit=25';
const request=(path,headers={},init={})=>new Request(origin+path,{headers:{'sec-fetch-site':'same-origin',...headers},...init});
const env={DB_APP_FRESH:{host:'fake.hyperdrive.local',port:5432,connect(){},user:'fixture',password:'synthetic',database:'postgres'}};
const record={timestamp:'2026-12-09T15:30:00.000Z',id:'018fb123-0123-7234-abcd-000000000001'};
const cursor=encodeCursor(record);
let key=0;
const permit=()=>({cutoff:Date.now()+60000,current:async()=>true,subjectKey:(++key).toString(16).padStart(64,'0')});
const check=(response,status)=>{
  assert.equal(response.status,status);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
  for(const header of ['access-control-allow-origin','set-cookie','location']) assert.equal(response.headers.has(header),false);
  if(status!==200) assert.equal(response.body,null);
};

test('session is explicit, short-lived and independent of cookies, identity claims and database access',async()=>{
  const auth=permit();
  for(const r of [request(session,{cookie:'session=ignored'}),new Request(origin+session,{headers:{origin}})]) {
    const response=await betaReader(r,{},auth);
    check(response,200);
    assert.deepEqual(await response.json(),{active:true,expiresAt:new Date(auth.cutoff).toISOString()});
  }
  const fake=request(session,{cookie:'CF_Authorization=fixture','cf-access-jwt-assertion':'fixture'});
  for(const invalid of [undefined,{}, {...auth,cutoff:Date.now()+5000},{...auth,cutoff:Infinity},
    {...auth,subjectKey:'plaintext'}, {...auth,current:null}, {...auth,current:async()=>1}])
    check(await betaReader(fake,{},invalid),403);
});

test('only same-origin browser GETs on the two exact routes can reach the reader',async()=>{
  let touched=false;
  const auth={...permit(),current:async()=>{touched=true;return true;}};
  for(const r of [request('/api/auth/email',{},{method:'POST'}),request('/api/posts'),request('/api/feed'),
    request(session+'/' ),request(feed,{},{method:'OPTIONS'}),request(feed,{},{method:'HEAD'}),request(feed,{},{method:'POST'})])
    check(await betaReader(r,env,auth),404);
  for(const r of [request(feed,{origin:'https://foreign.test'}),request(session,{'sec-fetch-site':'same-site',origin}),
    request(session,{'sec-fetch-site':'cross-site'}),request(feed,{authorization:'Bearer synthetic'}),
    request(feed,{'x-http-method-override':'POST'}),new Request(origin+feed),
    new Request('http://app.lythaus.co'+feed,{headers:{origin}}),new Request('https://other.test'+feed,{headers:{origin}})])
    check(await betaReader(r,env,auth),403);
  assert.equal(touched,false);
});

test('search, unexpected parameters, ambiguous limits and noncanonical cursors never reach SQL',async()=>{
  const paths=[session+'?limit=1','/api/feed/discover',...['0','26','1.5','05','1e1','1&limit=1']
    .map(limit=>'/api/feed/discover?limit='+limit),feed+'&tag=example',feed+'&q=news',feed+'&viewer=someone',
    ...['','!','a'.repeat(257),cursor+'&cursor='+cursor,encodeCursor({...record,id:'wrong'}),
      encodeCursor({...record,timestamp:'2026-02-31T15:30:00.000Z'}),encodeCursor({...record,extra:true})]
      .map(value=>feed+'&cursor='+value)];
  let reads=0;
  const discoveryFeed=()=>{reads++;};
  for(const path of paths) check(await betaReader(request(path),env,permit(),{discoveryFeed}),400);
  assert.equal(reads,0);
});

test('only the restricted runtime binding reaches the guest query, with the original abort signal',async()=>{
  const auth=permit();
  const r=request(feed+'&cursor='+cursor,{cookie:'private=ignored','cf-access-jwt-assertion':'private'});
  let captured;
  const response=await betaReader(r,{...env,secret:'private'},auth,{discoveryFeed:async(...args)=>{
    captured=args;
    return Response.json({items:[],nextCursor:null},{headers:{'set-cookie':'private=value','cache-control':'public'}});
  }});
  check(response,200);
  assert.equal(captured.length,2);
  const [read,bindings]=captured;
  assert.equal(read.url,r.url);
  assert.deepEqual([...read.headers],[]);
  assert.deepEqual(Object.keys(bindings),['DB_APP_FRESH']);
  const {source,window}=ownerSession(bindings.DB_APP_FRESH);
  assert.equal(source,env.DB_APP_FRESH);
  assert.equal(window.role,capacityLogins().runtime);
  assert.equal(window.readOnly,true);
  assert.equal(window.signal,r.signal);
  assert.equal(window.cutoff,auth.cutoff);
});

test('actual guest feed selects public reviewed posts only, paginates and fails closed on a private row',async t=>{
  // Run the production query and transaction wrapper without opening a socket.
  const calls=[];
  const item={id:record.id,publishedAt:new Date(record.timestamp),publicLabel:'Human-authored',
    visibility:'public',moderationState:'allowed',feedItemDeleted:false,feedBlocked:false,body:'First'};
  t.mock.method(Client.prototype,'connect',async()=>{});
  t.mock.method(Client.prototype,'end',async()=>{});
  t.mock.method(Client.prototype,'query',async (statement,args)=>{
    const text=typeof statement==='string'?statement:statement.text;
    const values=args??statement.values;
    calls.push({text,values});
    if(text.includes('current_database()')) return {rowCount:1,rows:[{permitted:true}]};
    if(text.includes('pg_try_advisory_xact_lock')) return {rows:[{admitted:true}]};
    if(text.includes('FROM content.posts')) return {rows:[item,{...item,body:'Second'}]};
    return {command:text};
  });
  const r=request('/api/feed/discover?limit=1&cursor='+cursor);
  const response=await betaReader(r,env,permit());
  check(response,200);
  const body=await response.json();
  assert.equal(body.items.length,1);
  assert.equal(body.items[0].body,'First');
  assert.equal('feedBlocked' in body.items[0],false);
  assert.equal(body.nextCursor,cursor);
  assert.equal(calls[1].text,'SET TRANSACTION READ ONLY');
  assert.equal(calls.at(-1).text,'COMMIT');
  assert.ok(calls.every(call=>!/\b(?:insert|update|delete|rate_limit_windows)\b/i.test(call.text)));
  const selects=calls.filter(call=>call.text.includes('FROM content.posts'));
  assert.equal(selects.length,1);
  assert.deepEqual(selects[0].values,[null,record.timestamp,record.id,2]);
  assert.match(selects[0].text,/p.visibility = 'public' AND p.moderation_state = 'allowed' AND p.deleted_at IS NULL/);
  assert.match(selects[0].text,/declaration.review_required=false/);
  item.visibility='followers';
  check(await betaReader(r,env,permit()),503);
});

test('revocation, aborted requests, uncertain reads and provider failure withhold all returned data',async()=>{
  let reads=0;
  const auth=permit();
  const read=async()=>{reads++;return Response.json({items:['withhold']});};
  const controller=new AbortController();
  const r=request(feed,{},{signal:controller.signal});
  check(await betaReader(r,env,{...auth,current:async()=>false},{discoveryFeed:read}),403);
  check(await betaReader(r,env,{...auth,current:async()=>{throw Error('private');}},{discoveryFeed:read}),503);
  check(await betaReader(r,{},auth,{discoveryFeed:read}),503);
  assert.equal(reads,0);
  let allowed=true;
  check(await betaReader(r,env,{...auth,current:async()=>allowed},{discoveryFeed:async()=>{
    allowed=false;return read();
  }}),403);
  check(await betaReader(r,env,auth,{discoveryFeed:async(_,bindings)=>{
    ownerSession(bindings.DB_APP_FRESH).window.uncertain();return read();
  }}),403);
  check(await betaReader(r,env,auth,{discoveryFeed:async()=>{throw Error('private');}}),503);
  check(await betaReader(r,env,auth,{discoveryFeed:async()=>{controller.abort();return read();}}),403);
  check(await betaReader(r,env,auth,{discoveryFeed:read}),403);
  assert.equal(reads,3);
});

test('per-subject abuse limits bound simultaneous reads and short bursts without persistent writes',async()=>{
  const auth=permit();
  const pending=Promise.withResolvers();
  const hold=()=>betaReader(request(feed),env,auth,{discoveryFeed:async()=>{await pending.promise;return Response.json({items:[]});}});
  const first=hold(),second=hold();
  check(await betaReader(request(session),env,auth),429);
  pending.resolve();
  for(const response of await Promise.all([first,second])) check(response,200);
  for(let i=2;i<30;i++) check(await betaReader(request(session),env,auth),200);
  check(await betaReader(request(session),env,auth),429);
  check(await betaReader(request(session),env,permit()),200);
});
