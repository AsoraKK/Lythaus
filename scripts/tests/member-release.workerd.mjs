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
  const outboundService=async request=>{
    const url=new URL(request.url);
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
  const runtime=new Miniflare(convertV4MiniflareOptions({workers:[
    {...base,name:'application',routes:['app.lythaus.co/*'],script:source(0),
      bindings:{...metadata,JWT_PRIVATE_KEY:await exportPKCS8(privateKeys.privateKey),JWT_KEY_ID:keyId,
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
      bindings:{...metadata,TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:mailKey},
      queueConsumers:{'lythaus-email-lifecycle-dev':{maxBatchSize:1,maxBatchTimeout:1,maxRetries:0}},
      serviceBindings:{OWNER_AUTHORITY:authority,EMAIL:{name:'sink',entrypoint:'Mailbox'}},
      hyperdrives:{DB_JOBS_FRESH:connections[jobsRole],DB_PRIVACY_FRESH:connections[privacyRole]}},
    {...base,name:'sink',script:`import {WorkerEntrypoint} from 'cloudflare:workers';
      export class Mailbox extends WorkerEntrypoint {
        async send(message) {
          const response=await this.env.CAPTURE.fetch('https://capture.invalid/',{method:'POST',body:JSON.stringify(message)});
          return response.json();
        }
      }`, serviceBindings:{CAPTURE:async request=>{mail.push(await request.json());return Response.json({messageId:uuidv7()});}}},
  ]}));
  t.after(()=>runtime.dispose());
  await runtime.ready;
  const call=async(path,body,headers={},expected=200)=>{
    const internal=path.startsWith('/api/admin/');
    const host=internal?adminUrl:publicUrl;
    const response=await runtime.dispatchFetch(host+path,{method:body?'POST':'GET',
      headers:{origin:host,'content-type':'application/json','cf-connecting-ip':'192.0.2.10',
        'idempotency-key':uuidv7(),...(internal?{'cf-access-jwt-assertion':signed}:{}),...headers},
      body:body?JSON.stringify(body):undefined});
    const data=await response.json().catch(()=>({}));
    assert.ok([expected].flat().includes(response.status),JSON.stringify({path,expected,status:response.status,error:data.error}));
    return data;
  };
  await smoke(sha,(url,options)=>new URL(url).pathname.startsWith('/api/')
    ? runtime.dispatchFetch(url,{...options,headers:{'cf-connecting-ip':'192.0.2.10',...options.headers}})
    : new Response('<script src="flutter_bootstrap.aedff0.js"></script>'));
  await call('/api/beta/session',null,{},404);
  for (const path of ['/api/authenticity/cases','/api/authenticity/alpha/cases',
    '/api/admin/authenticity/cases','/api/admin/authenticity/alpha/cases','/api/admin/production-auth-acceptance']) {
    await call(path,null,{},404);
  }
  await call('/api/internal/readiness/database-identity',null,{},404);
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
  const post=await call('/api/posts',{body:'A local member post about the new main application.',declaredCreationMode:'human',geoScope:'none'},member,201);
  assert.ok(post.id);
  const queued=await db.query("SELECT moderation_state FROM content.posts WHERE id=$1",[post.id]);
  assert.equal(queued.rows[0]?.moderation_state,'under_review');
  const feed=await call('/api/feed/discover',null,member);
  assert.ok(!JSON.stringify(feed).includes(post.id));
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
  await db.query("UPDATE identity.admin_memberships SET active=false,revoked_at=now() WHERE user_id=$1",[owner]);
  await call(waitlist,null,{},403);
});
