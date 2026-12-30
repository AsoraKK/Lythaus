import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import pg from 'pg';
import {exportJWK,exportPKCS8,generateKeyPair,SignJWT} from 'jose';
import {uuidv7,hmacLookup} from '@lythaus/security';
import {initialAdditions} from '../ci/new-core-initial-admin-overlay.mjs';
import {waitlistDelta} from '../ci/new-core-admin-waitlist-sql.mjs';
import {additions,decisionReads,ledgerReads} from '../ci/new-core-admin-actions-sql.mjs';
import {PRODUCT_PRIVILEGE_REQUIREMENTS} from '../ci/product-privilege-preflight.mjs';
import {verifyAdminWaitlist} from '../ci/new-core-release-catalog.mjs';
import {bundle} from '../member-release/placement.mjs';
import {ownerEmailDigest} from '../member-release/identity.mjs';
import {smoke} from '../member-release/edge.mjs';
import {releaseProbe} from '../member-release/release.mjs';
import {textSafetyFixture} from './member-text-safety.mjs';

const require=createRequire(new URL('../../node_modules/wrangler/package.json',import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const random=()=>randomBytes(32).toString('base64');
const adminRole='pscale_api_llz7lfnin3rf',appRole='pscale_api_ewk14m4mlqyx',
  jobsRole='pscale_api_hmrt4jathnoj',privacyRole='pscale_api_vh7k6gc2ep8n';
const name='member-owner@example.test';
const ownerDigest=createHash('sha256').update(name).digest('hex');
const owner=uuidv7(),subject=uuidv7(),subjectKey=random();
const publicUrl='https://app.lythaus.co',adminUrl='https://admin.lythaus.co',site='https://lythaus.co';
const sha='d'.repeat(40);

async function fixtures(t) {
  // Only the empty container created by test.sh has this marker. Keep
  // production's primary, database, and per-login checks in the bundles.
  const url=new URL(process.env.PLANETSCALE_PG17_TEST_DATABASE_URL);
  assert.ok(url.hostname==='127.0.0.1' && url.pathname==='/lythaus_auth_test_member' && url.username==='postgres');
  const client=async database=>{
    const target=new URL(url);
    target.pathname='/'+database;
    const connection=new pg.Client({connectionString:target.href,ssl:false});
    await connection.connect();
    return connection;
  };
  const control=await client('template1');
  try {
    const {rows}=await control.query('SHOW cluster_name');
    assert.equal(rows[0].cluster_name,'local-member-xwkb9quljkzd');
    assert.match((await control.query('SHOW server_version_num')).rows[0].server_version_num,/^17/);
    await control.query('ALTER DATABASE postgres RENAME TO empty_disposable_database');
    await control.query('CREATE DATABASE postgres TEMPLATE lythaus_auth_test_member');
  } finally { await control.end(); }
  const db=await client('postgres');
  t.after(()=>db.end());
  const connections={};
  for(const [login,role] of [[adminRole,null],[appRole,'lythaus_runtime'],[jobsRole,'lythaus_jobs'],[privacyRole,'lythaus_privacy']]) {
    const local=new URL(url);
    local.username=login;
    local.password=randomBytes(24).toString('hex');
    local.pathname='/postgres';
    local.search='';
    await db.query(`CREATE ROLE ${login} LOGIN PASSWORD '${local.password}'`);
    if(role) await db.query(`GRANT ${role} TO ${login}`);
    connections[login]=local.href;
  }
  // Match the reviewed, column-limited production Admin rights.
  const baseRights=initialAdditions({databaseGrantor:'postgres',schemaGrantor:'lythaus_migrations',columnGrantor:'lythaus_migrations'});
  const rights=[...baseRights,...waitlistDelta,...additions,
    ...decisionReads.map(col=>['column','moderation.decisions.'+col,null,null,'SELECT'])];
  await db.query(rights.map(([kind,target,,,action])=>{
    assert.match(target,/^[a-z0-9_.]+$/);
    assert.match(action,/^(CONNECT|USAGE|SELECT|INSERT|UPDATE)$/);
    if(kind==='database') return 'GRANT CONNECT ON DATABASE postgres TO '+adminRole;
    if(kind==='schema') return 'GRANT USAGE ON SCHEMA '+target+' TO '+adminRole;
    assert.equal(kind,'column');
    const [schema,table,column]=target.split('.');
    return 'GRANT '+action+' ('+column+') ON '+schema+'.'+table+' TO '+adminRole;
  }).join(';'));
  // New-Core also has the reviewed reward, News Board and ledger grants.
  const product=PRODUCT_PRIVILEGE_REQUIREMENTS.filter(item=>item.scope==='proposed_additional');
  await db.query('GRANT USAGE ON SCHEMA editorial TO '+appRole);
  for (const {schema,relation,columns} of product) {
    for (const [operation,fields] of Object.entries(columns)) {
      assert.ok(['SELECT','INSERT'].includes(operation));
      assert.ok([schema,relation,...fields].every(value=>/^[a-z_]+$/.test(value)));
      await db.query('GRANT '+operation+' ('+fields.join(',')+') ON '+schema+'.'+relation+' TO '+appRole);
    }
  }
  await db.query('GRANT SELECT ('+ledgerReads.join(',')+') ON trust.reputation_events TO '+appRole);
  await verifyAdminWaitlist(db,adminRole);
  await db.query("INSERT INTO identity.users(id,status) VALUES($1,'locked')",[owner]);
  await db.query("INSERT INTO identity.admin_memberships(user_id,access_subject_hmac,role) VALUES($1,decode($2,'base64'),'administrator')",
    [owner,hmacLookup(subject,subjectKey)]);
  await db.query(`INSERT INTO system.audit_events(id,actor_id,action,target_type,target_id,reason_code,correlation_id)
    VALUES($1,$2,'identity.first_admin_bootstrapped','admin_membership',$2,'TEST',$3)`,[uuidv7(),owner,uuidv7()]);
  return {connections,db};
}

test('real main Worker bundles, Hyperdrive, private RPC, queue and single-use code',async t=>{
  const {connections,db}=await fixtures(t);
  const privateKeys=await generateKeyPair('ES256',{extractable:true});
  const access=await generateKeyPair('RS256',{extractable:true});
  const aud=randomBytes(32).toString('hex'),team='local.cloudflareaccess.com';
  const keyId='main-worker-test';
  const assertion=email=>new SignJWT({email,type:'app'}).setProtectedHeader({alg:'RS256',kid:'access-test'})
    .setAudience(aud).setIssuer('https://'+team).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(access.privateKey);
  const signed=await assertion(name);
  const moderationKey=random(), screened=[], analysed=[];
  const outboundService=async request=>{
    const url=new URL(request.url);
    if(url.href==='https://api.openai.com/v1/moderations') return textSafetyFixture(request,moderationKey,screened);
    if (url.href==='https://'+team+'/cdn-cgi/access/certs')
      return Response.json({keys:[{...await exportJWK(access.publicKey),kid:'access-test',alg:'RS256'}]});
    if(url.href==='https://challenges.cloudflare.com/turnstile/v0/siteverify')
      return Response.json({success:true,hostname:'lythaus.co',action:(await request.clone().text()).includes('password_reset_request')?'password_reset_request':'waitlist_signup'});
    if(url.origin==='https://api.pwnedpasswords.com' && url.pathname.startsWith('/range/')) return new Response('0'.repeat(35)+':0');
    throw Error('No outbound connections allowed');
  };
  const encrypted=random(),mailKey=random(),mail=[];
  const base={modules:true,compatibilityDate:'2026-07-27',compatibilityFlags:['nodejs_compat'],outboundService};
  const metadata={WORKER_VERSION:{id:uuidv7(),tag:sha},ENVIRONMENT:'production'};
  const authority={name:'control',entrypoint:'OwnerAuthority'};
  const source=i=>Buffer.from(bundle(i),'base64').toString();
  const adminSource=source(1);
  assert.equal(adminSource.split(ownerEmailDigest).length,2);
  const probe=releaseProbe();
  const runtime=new Miniflare(convertV4MiniflareOptions({workers:[
    {...base,name:'application',routes:['app.lythaus.co/*'],script:source(0),
      bindings:{...metadata,RELEASE_TEXT_CHECK:probe.binding,MEDIA_UPLOADS_ENABLED:'true',
        JWT_PRIVATE_KEY:await exportPKCS8(privateKeys.privateKey),JWT_KEY_ID:keyId,
        JWT_PUBLIC_JWKS:JSON.stringify({keys:[{...await exportJWK(privateKeys.publicKey),kid:keyId,use:'sig',alg:'ES256'}]}),
        PII_ENCRYPTION_KEY_V1:encrypted,PII_HMAC_KEY_V1:random(),AUTH_PASSWORD_PEPPER_V1:random(),
        TURNSTILE_SECRET_KEY:random(),TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:mailKey,
        EMAIL_PASSWORD_RESET_BASE_URL:site+'/reset-password?token=',EMAIL_VERIFICATION_BASE_URL:site+'/verify-email?token='},
      serviceBindings:{OWNER_AUTHORITY:authority,JOBS_COMPATIBILITY:{name:'background',entrypoint:'OwnerJobs'}},
      queueProducers:{TRANSACTIONAL_EMAIL_DISPATCH_QUEUE:'lythaus-email-lifecycle-dev'},
      hyperdrives:{DB_APP_FRESH:connections[appRole]}},
    {...base,name:'control',routes:['admin.lythaus.co/*'],script:adminSource.replace(ownerEmailDigest,ownerDigest),
      bindings:{...metadata,ACCESS_TEAM_DOMAIN:team,ACCESS_AUDIENCES:aud,ACCESS_SUBJECT_HMAC_KEY:subjectKey,PII_ENCRYPTION_KEY_V1:encrypted},
      serviceBindings:{OWNER_REPORTS:{name:'application',entrypoint:'OwnerReports'}},
      hyperdrives:{DB_ADMIN_FRESH:connections[adminRole],DB_PRIVACY_FRESH:connections[privacyRole]}},
    {...base,name:'background',script:source(2),
      bindings:{...metadata,TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:mailKey,OPENAI_API_KEY:moderationKey,
        AI_GATEWAY_ID:'lythaus-ai',AUTHENTICITY_AI_ENABLED:'true',AUTHENTICITY_TEXT_MODEL:'@cf/openai/gpt-oss-20b',
        COST_BUDGET_ENABLED:'true',COST_BUDGET_LIMIT_USD:'10',COST_BUDGET_WARNING_USD:'5',
        COST_BUDGET_OPTIONAL_ANALYSIS_USD:'7',COST_BUDGET_ESSENTIAL_ONLY_USD:'8',COST_BUDGET_DEEP_SCAN_STOP_USD:'9'},
      queueConsumers:{'lythaus-email-lifecycle-dev':{maxBatchSize:1,maxBatchTimeout:1,maxRetries:0},
        'local-publication':{maxBatchSize:1,maxBatchTimeout:1,maxRetries:0}},
      serviceBindings:{OWNER_AUTHORITY:authority,EMAIL:{name:'sink',entrypoint:'Mailbox'},AI:{name:'sink',entrypoint:'TextScreen'}},
      hyperdrives:{DB_JOBS_FRESH:connections[jobsRole],DB_PRIVACY_FRESH:connections[privacyRole]}},
    {...base,name:'sink',routes:['fixture.invalid/*'],queueProducers:{AUDIT:'local-publication'},
      script:`import {WorkerEntrypoint} from 'cloudflare:workers';
      export default { async fetch(request,env) {
        await env.AUDIT.send(await request.json());
        return new Response(null,{status:202});
      }};
      export class TextScreen extends WorkerEntrypoint {
        async run(model,input,options) {
          const {text}=JSON.parse(input.messages[1].content);
          const response=await this.env.ANALYSIS.fetch('https://capture.invalid/',{method:'POST',
            body:JSON.stringify({model,text,gateway:options.gateway})});
          return response.json();
        }
      }
      export class Mailbox extends WorkerEntrypoint {
        async send(message) {
          const response=await this.env.CAPTURE.fetch('https://capture.invalid/',{method:'POST',body:JSON.stringify(message)});
          return response.json();
        }
      }`, serviceBindings:{
        ANALYSIS:async request=>{
          const {model,text,gateway}=await request.json();
          assert.equal(model,'@cf/openai/gpt-oss-20b');
          assert.equal(screened.at(-1),text);
          assert.equal(gateway.collectLog,false);
          assert.equal(gateway.skipCache,true);
          assert.equal(gateway.id,'lythaus-ai');
          analysed.push(text);
          if(text.startsWith('uncertain')) return Response.json({response:'{}'});
          if(text.startsWith('This post was entirely written by ChatGPT.'))
            return Response.json({response:{finding:'generation_trace',excerpt:'entirely written by ChatGPT'}});
          return Response.json({response:text.startsWith('generated')
            ?{finding:'generation_trace',excerpt:'generated text'}:{finding:'no_trace',excerpt:''}});
        },
        CAPTURE:async request=>{mail.push(await request.json());return Response.json({messageId:uuidv7()});}}},
  ]}));
  t.after(()=>runtime.dispose());
  await runtime.ready;
  const call=async(path,body,headers={},expected=200,method=body?'POST':'GET')=>{
    const internal=path.startsWith('/api/admin/');
    const host=internal?adminUrl:publicUrl;
    const response=await runtime.dispatchFetch(host+path,{method,
      headers:{origin:host,'content-type':'application/json','cf-connecting-ip':'192.0.2.10',
        'idempotency-key':uuidv7(),...(internal?{'cf-access-jwt-assertion':signed}:{}),...headers},
      body:body?JSON.stringify(body):undefined});
    const data=await response.json().catch(()=>({}));
    assert.ok([expected].flat().includes(response.status),JSON.stringify({path,expected,status:response.status,error:data.error}));
    return data;
  };
  const bootstrap='flutter_bootstrap.aedff0aedff0abcd.js';
  await smoke(sha,(url,options)=>new URL(url).pathname.startsWith('/api/')
    ? runtime.dispatchFetch(url,{...options,headers:{'cf-connecting-ip':'192.0.2.10',...options.headers}})
    : new Response('<script src="'+bootstrap+'"></script>'),
    {team,bootstrap,wait:async()=>{}});
  await call('/api/beta/session',null,{},404);
  for (const path of ['/api/authenticity/cases','/api/authenticity/alpha/cases',
    '/api/admin/authenticity/cases','/api/admin/authenticity/alpha/cases','/api/admin/production-auth-acceptance']) {
    await call(path,null,{},404);
  }
  await call('/api/internal/readiness/database-identity',null,{},404);
  const roundTrip=async(url,options)=>{
    const result=await runtime.dispatchFetch(url,options);
    assert.ok([204,503].includes(result.status),'unexpected publication probe status '+result.status);
    return result;
  };
  await call('/api/health',{}, {},404);
  assert.equal(screened.length,0);
  await probe.confirm(sha,roundTrip);
  assert.deepEqual(screened,analysed);
  assert.equal(analysed.length,2);
  assert.equal((await db.query('SELECT count(*) FROM content.posts')).rows[0].count,'0');
  // Replaying the authenticated probe cannot repeat a budgeted inference.
  await assert.rejects(probe.confirm(sha,roundTrip),/text_probe_sample-0-unavailable/);
  assert.equal(analysed.length,2);
  analysed.length=screened.length=0;
  const email='worker-'+uuidv7()+'@example.test';
  await call('/api/waitlist',{email,turnstileToken:'waitlist_signup',source:'lythaus.co',consentVersion:'waitlist-v1'},{origin:site});
  const waitlist='/api/admin/waitlist';
  await call(waitlist,null,{'cf-access-jwt-assertion':''},401);
  await call(waitlist,null,{'cf-access-jwt-assertion':await assertion('different@example.test')},403);
  const list=await call(waitlist);
  const row=list.items.find(item=>item.email===email);
  assert.equal(row.status,'waiting');
  assert.equal(mail.length,0);
  await call(waitlist+'/'+row.id+'/invite',{reasonCode:'OWNER_INVITATION',confirmation:'SEND WAITLIST INVITE '+row.id},{},202);
  for(let i=0;i<100;i++) {
    if((await db.query("SELECT status FROM marketing.waitlist_signups WHERE id=$1",[row.id])).rows[0].status==='invited') break;
    await delay(100);
  }
  assert.equal(mail.length,1);
  assert.equal(mail[0].to,email);
  const token=mail[0].text.match(/Invitation code: ([a-zA-Z0-9_-]{32,128})/)[1];
  const password=random()+'!a';
  await call('/api/auth/email/verify',{email,token,password});
  await call('/api/auth/email/verify',{email,token,password},{},[400,401]);
  const login=await call('/api/auth/email',{mode:'login',email,password});
  const member={authorization:'Bearer '+(login.accessToken??login.access_token)};
  await call('/api/auth/userinfo',null,member);
  await call('/api/feed/discover?limit=20',null,member);
  assert.equal((await call(waitlist)).items.find(r=>r.id===row.id).status,'converted');
  for(const path of ['/api/users/me','/api/users/me/posts','/api/users/me/comments','/api/activity','/api/reputation/me','/api/reputation/me/ledger',
      '/api/feed/following','/api/bookmarks','/api/notifications','/api/notifications/preferences',
      '/api/notifications/unread-count','/api/rewards/me','/api/admin/health','/api/admin/users','/api/admin/audit',
      '/api/admin/appeals/pending-adjudication','/api/admin/auth/summary','/api/admin/email-health','/api/admin/moderation/cases']) {
    await call(path,null,path.startsWith('/api/admin/')?{}:member);
  }
  await call('/api/feed/news',null,member,403);
  await call('/api/admin/overview?period=today',null,{},403);
  const exact={...member,'idempotency-key':uuidv7()};
  // A single grapheme still goes through the production moderation adapter.
  const input={body:'🌱',declaredCreationMode:'human',geoScope:'none'};
  const post=await call('/api/posts',input,exact,201);
  assert.ok(post.id);
  assert.equal(post.published,true);
  assert.equal(post.authorship.authorshipLabel,'Human-authored');
  assert.equal(post.authorship.reviewState,'not_required');
  assert.deepEqual(await call('/api/posts',input,exact,201),post);
  assert.deepEqual(screened,[input.body]);
  assert.deepEqual(analysed,[]);
  const queued=await db.query("SELECT moderation_state, published_at, visibility FROM content.posts WHERE id=$1",[post.id]);
  assert.equal(queued.rows[0]?.moderation_state,'allowed');
  assert.ok(queued.rows[0].published_at);
  assert.equal(queued.rows[0].visibility,'public');
  const events=await db.query(`SELECT a.event_type, a.result, a.appealable
    FROM trust.user_activity_events a
    JOIN content.posts p ON p.id=a.object_id AND p.author_id=a.user_id AND p.moderation_source_event_id=a.source_event_id
    WHERE p.id=$1 AND a.event_type IN ('content.post_submitted','content.post_published')`,[post.id]);
  assert.deepEqual(events.rows,[{event_type:'content.post_published',result:'succeeded',appealable:false}]);
  const feed=await call('/api/feed/discover',null,member);
  assert.ok(feed.items.some(row=>row.id===post.id));
  const refused=await call('/api/posts',{...input,body:'unsafe fixture'.padEnd(250,'x')},member,422);
  assert.equal(refused.code,'content_blocked');
  const unknown=await call('/api/posts',{...input,body:'offline fixture'},member,422);
  assert.equal(unknown.code,'publication_checks_unavailable');
  assert.equal((await db.query("SELECT count(*) FROM content.posts WHERE author_id=$1",[post.authorId])).rows[0].count,'1');
  const disclosed=await call('/api/posts',{...input,body:'e\u0301'.repeat(249),declaredCreationMode:'ai_assisted'},member,201);
  assert.equal(disclosed.authorship.authorshipLabel,'AI-assisted');
  assert.equal(screened.at(-1),'é'.repeat(249));
  assert.deepEqual(analysed,[]);
  const long=await call('/api/posts',{...input,body:' '+ 'e\u0301'.repeat(250)+' '},member,201);
  assert.deepEqual(analysed,['é'.repeat(250)]);
  assert.equal(long.published,true);
  const item='/api/posts/'+post.id;
  const edit=body=>call(item,{body,declaredCreationMode:'human'},member,422,'PUT');
  assert.equal((await edit('unsafe edit')).code,'content_blocked');
  assert.equal((await edit('uncertain'.padEnd(260,'?'))).code,'publication_checks_inconclusive');
  const flagged=await edit('generated text'.padEnd(250,'!'));
  assert.equal(flagged.code,'AI_CONTENT_BLOCKED');
  assert.equal(flagged.details.appealEligible,true);
  const original=await call(item,null,member);
  assert.ok(JSON.stringify(original).includes(input.body));
  const updated=await call(item,{body:'Updated locally.',declaredCreationMode:'human'},member,200,'PUT');
  assert.equal(updated.post.moderationState,'allowed');
  assert.equal(updated.post.body,'Updated locally.');
  const live=JSON.stringify(await call('/api/feed/discover',null,member));
  assert.ok(live.includes('Updated locally.') && !live.includes('generated text') && !live.includes(input.body));
  const comments=item+'/comments';
  const reply=async(body,parentId,status=201)=>call(comments,{body,declaredCreationMode:'human',parentId},member,status);
  const comment=await reply('Thank you for the report.');
  assert.equal(comment.moderationState,'allowed');
  const nested=await reply('An extra detail.'.padEnd(250,'.'),comment.id);
  assert.equal(nested.moderationState,'allowed');
  assert.equal(nested.parentId,comment.id);
  assert.equal((await reply('unsafe reply',comment.id,422)).code,'content_blocked');
  const thread=JSON.stringify(await call(comments,null,member));
  assert.ok(thread.includes(comment.id) && thread.includes(nested.id) && !thread.includes('unsafe reply'));
  const revised=await call('/api/comments/'+nested.id,{body:'Correction.',declaredCreationMode:'human'},member,200,'PUT');
  assert.equal(revised.moderationState,'allowed');
  assert.equal(revised.body,'Correction.');
  assert.equal(analysed.length,4);
  const flags=(await call('/api/appeals/mine',null,member)).items;
  assert.equal(flags.length,1);
  const flag=flags[0];
  assert.equal(flag.caseId,flagged.details.caseId);
  assert.equal(flag.state,'eligible');
  const challenge={caseId:flag.caseId,expectedDecisionId:flag.decisionId,statement:'I wrote this myself.'};
  await call('/api/appeals',{caseId:flag.caseId,statement:challenge.statement},member,400);
  await call('/api/appeals',{...challenge,expectedDecisionId:uuidv7()},member,400);
  const appeal=await call('/api/appeals',challenge,member,201);
  assert.equal(appeal.state,'submitted');
  assert.equal(flag.restoration,null);
  assert.equal((await call('/api/appeals',challenge,member)).appealId,appeal.appealId);
  assert.equal((await call('/api/appeals/mine',null,member)).items[0].state,'submitted');
  // Use a second genuine invitation in this disposable fixture. No credentials,
  // JWTs, admin roles or production records are copied between members.
  const other='second-'+uuidv7()+'@example.test';
  const entry={email:other.toUpperCase(),reasonCode:'OWNER_WAITLIST_ADD',confirmation:'ADD WAITLIST'};
  const beforeAdd=mail.length;
  await call(waitlist,entry,{'cf-access-jwt-assertion':''},401);
  await call(waitlist,entry,{'cf-access-jwt-assertion':await assertion('different@example.test')},403);
  await call(waitlist,entry,{origin:site},403);
  await call(waitlist,{...entry,source:'lythaus.co'},{},400);
  const added=await call(waitlist,entry,{},201);
  assert.equal(added.status,'waiting');
  assert.equal(added.source,'owner');
  assert.equal((await call(waitlist,entry,{},409)).error,'waitlist_duplicate');
  assert.equal(mail.length,beforeAdd);
  const selected=(await call(waitlist)).items.find(item=>item.email===other);
  assert.equal(selected.id,added.id);
  assert.equal(selected.inviteDeliveryState,'not_invited');
  await call(waitlist+'/'+selected.id+'/invite',{reasonCode:'OWNER_INVITATION',confirmation:'SEND WAITLIST INVITE '+selected.id},{},202);
  for(let i=0;i<100;i++) {
    if((await db.query('SELECT status FROM marketing.waitlist_signups WHERE id=$1',[selected.id])).rows[0].status==='invited') break;
    await delay(100);
  }
  const otherCode=mail.find(m=>m.to===other).text.match(/Invitation code: ([a-f0-9]{64})/)[1];
  const otherPassword=random()+'!a';
  await call('/api/auth/email/verify',{email:other,token:otherCode,password:otherPassword});
  const readerLogin=await call('/api/auth/email',{mode:'login',email:other,password:otherPassword});
  const reader={authorization:'Bearer '+(readerLogin.accessToken??readerLogin.access_token)};
  // A caption of one character cannot clear an attachment. The approved
  // schema is text-only, so reject every attachment before sending any text.
  const steps=screened.length;
  const caption={body:'x',declaredCreationMode:'human'};
  for(const payload of [{mediaIds:[uuidv7()]},{image:'x'},{video:'x'},{publication:{verdict:'short'}}]) {
    const rejected=await call('/api/posts',{...caption,...payload},reader,415);
    assert.equal(rejected.error,'unsupported_content_type');
  }
  await call(item,{...caption,media:[uuidv7()]},member,415,'PUT');
  await call(comments,{...caption,attachments:[uuidv7()]},reader,415);
  await call('/api/comments/'+nested.id,{...caption,imageUrl:'x'},member,415,'PUT');
  await call('/api/media/uploads',{type:'image'},reader,404);
  await call('/api/media/uploads/'+uuidv7()+'/bytes',{type:'video'},reader,404,'PUT');
  assert.equal(screened.length,steps);
  assert.equal((await call('/api/posts',{...input,body:'unsafe'},reader,422)).code,'content_blocked');
  assert.equal(screened.at(-1),'unsafe');
  assert.equal(analysed.length,4);
  const discovered=await call('/api/feed/discover',null,reader);
  assert.deepEqual(new Set(discovered.items.map(i=>i.id)),new Set([long.id,disclosed.id,post.id]));
  assert.equal(JSON.stringify(discovered).includes('generated text'),false);
  assert.deepEqual((await call('/api/appeals/mine',null,reader)).items,[]);
  await call('/api/appeals',challenge,reader,400);
  const elsewhere=await call('/api/posts',{...input,body:'A reply to the neighbourhood news.'},reader,201);
  assert.ok((await call('/api/feed/discover',null,member)).items.some(i=>i.id===elsewhere.id));
  const notice=await call(comments,{body:'I will be there on Saturday.',declaredCreationMode:'human'},reader,201);
  const deliver=async source=>{
    const sent=await runtime.dispatchFetch('https://fixture.invalid/send',{method:'POST',body:JSON.stringify(source)});
    assert.equal(sent.status,202);
    for(let n=0;n<100;n++) {
      const processed=await db.query('SELECT state FROM system.consumer_inbox WHERE event_id=$1',[source.eventId]);
      if(processed.rows[0]?.state==='completed') return;
      await delay(100);
    }
    assert.fail('No durable completion for '+source.eventType);
  };
  const eventFor=async (id,name)=> (await db.query(`SELECT id AS "eventId",event_type AS "eventType",payload
      FROM system.outbox_events WHERE aggregate_id=$1 AND event_type=$2`,[id,name])).rows[0];
  const originalEvent=await eventFor(post.id,'content.post.created');
  await deliver(originalEvent);
  assert.equal(await eventFor(post.id,'content.post.published'),undefined);
  const flaggedEvent=(await db.query(`SELECT id AS "eventId",event_type AS "eventType",payload FROM system.outbox_events
    WHERE payload->'publication'->>'caseId'=$1`,[flag.caseId])).rows[0];
  await deliver(flaggedEvent);
  assert.equal((await db.query('SELECT outcome FROM moderation.decisions WHERE id=$1',[flag.decisionId])).rows[0].outcome,'block');
  // Simulate a later staff review of the same private text. The role is
  // authorised, but a manual allow can never manufacture a missing pass.
  await db.query("UPDATE moderation.cases SET state='open',resolved_at=NULL WHERE id=$1",[flag.caseId]);
  const override=await call('/api/admin/moderation/cases/'+flag.caseId+'/decision',
    {outcome:'allow',reasonCode:'REREVIEW.CLEARED'},{},409);
  assert.equal(override.error,'moderation_case_state_conflict');
  assert.equal((await db.query('SELECT moderation_state FROM content.posts WHERE moderation_source_event_id=$1',
    [flaggedEvent.eventId])).rows[0].moderation_state,'blocked');
  await db.query("UPDATE moderation.cases SET state='resolved',resolved_at=now() WHERE id=$1",[flag.caseId]);
  const submitted=await eventFor(notice.id,'content.comment.created');
  // The queue cannot override the policy or verdict chosen by the server.
  await deliver({...submitted,payload:{publication:{policy:'unknown',verdict:'flag'}}});
  await deliver(submitted);
  const released=await eventFor(notice.id,'content.comment.published');
  assert.equal(released.payload.decisionId,submitted.payload.publication.decisionId);
  await deliver(released);
  assert.equal((await db.query('SELECT count(*) FROM feed.notifications WHERE entity_id=$1 AND recipient_id=$2',
    [notice.id,post.authorId])).rows[0].count,'1');
  assert.equal((await db.query('SELECT count(*) FROM trust.provenance_events WHERE content_id=$1',[notice.id])).rows[0].count,'1');
  assert.equal((await db.query('SELECT count(*) FROM trust.reputation_events WHERE source_event_id=$1',[released.eventId])).rows[0].count,'0');
  assert.equal(analysed.length,4);
  await call('/api/blocks',{userId:post.authorId},reader,200);
  assert.deepEqual((await call('/api/feed/discover',null,reader)).items.map(row=>row.id),[elsewhere.id]);
  await call('/api/users/me/posts',null,member);
  // Password recovery is only for members. Retiring the old sessions must
  // not require the recipient to request a second invitation.
  const resets=()=>mail.filter(item=>item.text.includes('/reset-password#token='));
  await call('/api/auth/password/reset/request',{email,turnstileToken:'password_reset_request'},{origin:site},202);
  for(let i=0;i<150 && !resets().length;i++) await delay(100);
  assert.equal(resets().length,1);
  assert.equal(resets()[0].to,email);
  const resetToken=resets()[0].text.match(/\/reset-password#token=([a-zA-Z0-9_-]{32,128})/)[1];
  const replacement=random()+'x!';
  await call('/api/auth/password/reset/complete',{token:resetToken,password:replacement},{origin:site});
  await call('/api/auth/userinfo',null,member,401);
  await call('/api/auth/email',{mode:'login',email,password},{},401);
  await call('/api/auth/email',{mode:'login',email,password:replacement});
  await call('/api/auth/password/reset/complete',{token:resetToken,password:replacement},{origin:site},[400,401]);
  const changed=()=>mail.filter(item=>item.subject==='Your Lythaus password changed');
  const accountMail=async()=> (await db.query(`SELECT purpose,template_version,state FROM system.transactional_email_outbox
    WHERE user_id=$1 AND purpose IN ('password_changed','password_reset') ORDER BY purpose`,[post.authorId])).rows;
  for(let i=0;i<150;i++) {
    const rows=await accountMail();
    if(rows.length===2 && rows.every(row=>row.state==='provider_accepted')) break;
    await delay(100);
  }
  assert.equal(changed().length,1);
  assert.equal(changed()[0].to,email);
  assert.deepEqual(await accountMail(),['password_changed','password_reset'].map(purpose=>({
    purpose,template_version:'member-account-v1',state:'provider_accepted'
  })));
  await db.query("UPDATE identity.admin_memberships SET active=false,revoked_at=now() WHERE user_id=$1",[owner]);
  await call(waitlist,null,{},403);
});
