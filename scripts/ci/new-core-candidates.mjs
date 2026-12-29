import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { assertClean, checkManifest, stagingConfigs, physicalWorker } from './new-core-release-guard.mjs';
import { restrictedSecrets, verifyVersionCredentials } from './verify-scoped-worker-secret-bindings.mjs';
import { checkOrigin, pools, account } from '../probes/new-core-private/control.mjs';
import { accessEvidence } from './lythaus-new-core-isolation-review.mjs';
import { Refusal, requireCheck as check } from '../owner-check/provider.mjs';
import { checkRestrictedModule } from './new-core-restricted-build.mjs';

export const pins = [
  {
    "name": "lythaus-public-api-development",
    "id": "f939c50929804735ac7800394619058d",
    "version": "7c1fcbea-b02a-4ea8-a34f-3e82a4605526",
    "deploy": "7fd0b2e3-dba9-4996-8802-1f5a0d211d2c"
  },
  {
    "name": "lythaus-admin-api-new-core-test",
    "id": "89391a349e454b3994bd43299c6386ed",
    "version": "21cb95cb-2240-40c1-b454-121a89184918",
    "deploy": "2956be76-5905-4b38-b88d-90b7b44b31d4"
  },
  {
    "name": "lythaus-jobs-development",
    "id": "ad2eb5a5bffe42779b3eb358eb8b08c7",
    "version": "10a22480-a262-4f30-bb62-9a9479357e98",
    "deploy": "6f8d8de5-be55-4d58-99e4-5c81c02103a6"
  },
  {
    "name": "lythaus-auth-acceptance-coordinator-development",
    "id": "5c402d402de54f1194156f24f8a70a56",
    "version": "53692f33-6de6-45cc-8b72-08e14c6998a6",
    "deploy": "80d62e0b-7264-4bb8-a79a-058621f68113"
  },
  {
    "name": "lythaus-admin-api-development",
    "id": "c8cf659212be4915a78ec7f861e8ad81",
    "version": "14f1b832-5f0e-45a3-a031-7fe775d53109",
    "deploy": "620ceda7-a4d8-4c20-99cb-b3f58ff18e20"
  }
];
const root='/accounts/'+account;
const zone='/zones/7bc572c8b7cd3c00be9c655176c29382';
const adminKey='ACCESS_SUBJECT_HMAC_KEY';
const gate='9a433ad8fbc84b9697bad88c927b552f';
const worker = p=>root+'/workers/workers/'+p.id;
const versions = p=>worker(p)+'/versions';
const sort = bindings=>[...bindings].sort((a,b)=>a.name.localeCompare(b.name));
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uploads=new Set(pins.slice(0,4).map(p=>versions(p)+'?deploy=false'));

const staged = new Map([
  [pins[0].id, {
    id:'5028c4d6-1573-4581-8717-688e07266e5f',
    module:'226ca3f8f42a6d52fc3f986fc733bcef89f226040ca860752957c696dd997168',
    settings:'7798170a083731b00ab781a2fc2a90a28cd614413dba37526c8f077d29b4c49b',
  }],
  [pins[1].id, {
    id:'f0aa7f69-8f9e-456f-b32c-aa53745006c8',
    module:'ec756b1b3fd0a5d8e7d0284af923bb32b23144619930d780087299859be7eac9',
    settings:'a42c6510c25f36804f4a9b7e93cf2c1b152e3a3ff99b34b5ce0703cbbe23770f',
  }],
  [pins[2].id, {
    id:'14ae4248-4877-4284-86b2-862ee18348d4',
    module:'8ce5d2fa5a8ff54a62f8d78019a58f9f5167c32543dd17e8052f49cf1cacafb5',
    settings:'99533dc91acd54f5de92e6a64ca21da39949a5fe382bc1163a93aa6e8ac524eb',
  }],
  [pins[3].id, {
    id:'3e720d07-8cda-4c6e-8475-f9f66ad0e947',
    module:'330a8d46ebb49fd746f8d0625a774920f426bd16170aac903666b28b38150501',
    settings:'032ebc34dc9f488a5427d4d5919ca98d8b9221d27cdb49118d0d1d039846e1f0',
  }],
]);
const source='399b2eec8327ddc0f2495d59990f8ab428c7db30';
const annotation='New-Core staged 50651111480';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value!=='object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}

export function stagedSettings({bindings,main_module,compatibility_date,compatibility_flags}) {
  const ordered=[...bindings].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  return hash(JSON.stringify(canonical({bindings:ordered,main_module,compatibility_date,compatibility_flags})));
}

export function verifyStagedParent(i,v,pin) {
  verifyModule(i,v,pin,source,annotation);
}

export function verifyModule(i,v,pin,sha,message,ownerApplication=false,postSafety=false) {
  const p=pins[i];
  check(v.id===pin.id && same(v.urls,[]) && v.annotations?.['workers/tag']===sha
    && v.annotations?.['workers/message']===message,'prior_identity_'+i);
  check(v.modules?.length===1 && v.modules[0].name===v.main_module
    && typeof v.modules[0].content_base64==='string'
    && hash(Buffer.from(v.modules[0].content_base64,'base64'))===pin.module,'prior_module_'+i);
  check(Array.isArray(v.bindings) && stagedSettings(v)===pin.settings,'prior_settings_'+i);
  const logical=i===1?pins[4].name:p.name;
  verifyVersionCredentials(logical,v.bindings,{exactSecrets:true,ownerApplication,postSafety});
  assertClean(JSON.stringify(v.bindings));
}

function capabilities(i) {
  if (i===1) return [{name:'AUDIT_ARCHIVE',type:'r2_bucket',bucket_name:'lythaus-audit-archive-dev'},
    {name:'OWNER_REPORTS',type:'service',environment:'production',service:pins[0].name,entrypoint:'OwnerReports'}];
  const list=[{name:'OWNER_AUTHORITY',type:'service',environment:'production',service:pins[1].name,entrypoint:'OwnerAuthority'}];
  if (i===0) list.push({name:'JOBS_COMPATIBILITY',type:'service',environment:'production',service:pins[2].name,entrypoint:'OwnerJobs'});
  if (i===2) list.push({name:'EMAIL',type:'send_email',allowed_sender_addresses:['no-reply@mail.lythaus.co']});
  return list;
}

export async function verifyRestrictedSet(api,plan) {
  const services=['public','admin','jobs','coordinator'];
  const targets=Object.entries(checkManifest().workers);
  const ids=plan.versions;
  check(/^[a-f0-9]{40}$/.test(plan.sha) && plan.sha!==source
    && Number.isSafeInteger(plan.restrictedStageRunId) && plan.restrictedStageRunId>0
    && same(Object.keys(ids).sort(),[...services].sort()) && new Set(Object.values(ids)).size===4
    && Array.isArray(plan.candidates) && plan.candidates.length===4,'restricted_source');
  const previous=[...pins.map(p=>p.version),...[...staged.values()].map(pin=>pin.id)];
  const latest={};
  for (const [i,[logical,drives]] of targets.entries()) {
    const p=pins[i], pin=plan.candidates[i], id=ids[services[i]];
    check(physicalWorker(logical)===p.name && pin.workerId===p.id && pin.id===id
      && uuid.test(id) && !previous.includes(id),'restricted_target_'+i);
    const v=await api('restricted_'+i,versions(p)+'/'+id+'?include=modules');
    verifyModule(i,v,pin,plan.sha,'New-Core restricted '+plan.restrictedStageRunId,plan.application===true);
    const extra=v.bindings.filter(b=>!['hyperdrive','secret_text','version_metadata','plain_text'].includes(b.type));
    if(plan.application===true) {
      checkRestrictedModule(i,Buffer.from(v.modules[0].content_base64,'base64').toString('utf8'));
      check(same(sort(extra),sort(capabilities(i))) && /^[a-f0-9]{64}$/.test(plan.ownerPin),'restricted_service_'+i);
    } else check(extra.length===0,'restricted_capabilities_'+i);
    const db=v.bindings.filter(b=>b.type==='hyperdrive').map(b=>[b.name,b.id]).sort();
    check(new Set(v.bindings.map(b=>b.name)).size===v.bindings.length
      && same(db,Object.entries(drives).sort())
      && v.bindings.every(b=>(['hyperdrive','secret_text','version_metadata','plain_text'].includes(b.type) || capabilities(i).some(x=>same(b,x)))
        && !/DATABASE_URL|POSTGRES_URL|PGHOST/i.test(b.name)
        && (!b.name.startsWith('DB_') || b.type==='hyperdrive'))
      && same(v.bindings.filter(b=>b.type==='version_metadata').map(b=>b.name),['WORKER_VERSION']),
      'restricted_capabilities_'+i);
    latest[p.id]=id;
  }
  return latest;
}

export async function reconcileStaged(api) {
  const previous={};
  for (const [i,p] of pins.slice(0,4).entries()) {
    const pin=staged.get(p.id);
    const v=await api('prior_'+i,versions(p)+'/'+pin.id+'?include=modules');
    verifyStagedParent(i,v,pin);
    previous[p.id]=v.id;
  }
  return previous;
}

export function cloudflare(token,request=fetch) {
  return async (stage,path,body)=>{
    check(token && path.startsWith('/') && (!body || uploads.has(path)),'provider_scope');
    let status;
    try {
      const response=await request('https://api.cloudflare.com/client/v4'+path,{
        method:body?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(35000),
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),
      });
      status=response.status;
      const data=await response.json();
      if (!response.ok || !data.success || !data.result) {
        const code=data.errors?.[0]?.code;
        throw new Refusal(stage+'_http_'+status+(Number.isSafeInteger(code)?'_code_'+code:''));
      }
      if (path.includes('per_page=100') && (!Array.isArray(data.result)
        || data.result_info?.total_count!==data.result.length)) throw new Refusal(stage+'_pagination');
      return data.result;
    } catch (e) { throw e instanceof Refusal ? e : new Refusal(stage+'_transport'); }
  };
}

export async function preflight(api,owner,created={},withOwnerAudience=false) {
  const access='edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
  const [rules,queues,cron,apps,policies,org]=await Promise.all([
    api('fence',zone+'/rulesets/phases/http_request_firewall_custom/entrypoint'),
    api('queue',root+'/queues?per_page=100'),api('cron',root+'/workers/scripts/'+pins[2].name+'/schedules'),
    api('apps',root+'/access/apps?page=1&per_page=100'),api('owner',root+'/access/apps/'+access+'/policies?page=1&per_page=100'),
    api('issuer',root+'/access/organizations'),
  ]);
  const block=rules.rules.find(x=>x.id===gate);
  check(block?.enabled && block.action==='block' && block.last_updated==='2026-12-18T07:31:55.654578Z','fence_changed');
  check(same(cron.schedules,[]) && ['audit','email-lifecycle','feed','moderation','privacy'].every(n=>
    queues.some(q=>q.queue_name==='lythaus-'+n+'-dev' && q.settings?.delivery_paused===true)),'async_changed');
  const boundary=accessEvidence(apps,policies,owner);
  check(boundary.intendedOwnerVerified && boundary.applicationId===access,'owner_policy');
  const audiences=['admin','admin-api'].map((host,index)=>{
    const app=apps.find(x=>x.id===['2d440b64-6cde-48d7-b3cb-132129ee036f','fa6906cc-3daf-4beb-82b5-143e708eca0d'][index]);
    check(app?.domain===host+'.lythaus.co' && app.type==='self_hosted' && /^[a-f0-9]{64}$/.test(app.aud),'access_application');
    return app.aud;
  });
  check(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(org.auth_domain) && audiences[0]!==audiences[1],'access_issuer');
  await Promise.all(pins.map(async (p,i)=>{
    const [w,d,v]=await Promise.all([api('worker',worker(p)),
      api('deployment',root+'/workers/scripts/'+p.name+'/deployments'),api('latest',versions(p)+'?per_page=1&page=1')]);
    const live=d.deployments[0];
    check(w.id===p.id && w.name===p.name && w.subdomain?.enabled===false && w.subdomain.previews_enabled===false
      && live?.id===p.deploy && live.versions.length===1 && live.versions[0].version_id===p.version
      && live.versions[0].percentage===100 && v[0]?.id===(created[p.id]??p.version),'worker_drift_'+i);
  }));
  const anchor=await api('anchor',versions(pins[1])+'/'+pins[1].version);
  check(anchor.id===pins[1].version && anchor.annotations?.['workers/tag']==='ca37dfd71a44017267ef385bf6b0c9595fc79adf'
    && same(anchor.urls,[]) && same(anchor.bindings.filter(b=>b.type==='secret_text').map(b=>b.name).sort(),
      [adminKey,'OWNER_PIN']),'enrolled_parent');
  await Promise.all(['RUNTIME','JOBS','PRIVACY','ADMIN','COORDINATOR'].map(async role=>{
    const h=await api('pool_'+role,root+'/hyperdrive/configs/'+pools[role]);
    try { checkOrigin(role,h); } catch { throw new Refusal('pool_identity_'+role); }
  }));
  const ownerAudience=apps.find(a=>a.id===access)?.aud;
  if(withOwnerAudience) check(/^[0-9a-f]{64}$/.test(ownerAudience) && !audiences.includes(ownerAudience),'app_audience');
  return {...(withOwnerAudience?{OWNER_APPLICATION_AUDIENCE:ownerAudience}:{}),ACCESS_AUDIENCES:audiences.join(','),ACCESS_TEAM_DOMAIN:org.auth_domain,
    ACCESS_JWKS_URL:'https://'+org.auth_domain+'/cdn-cgi/access/certs'};
}

export async function freshKeys(env,widget) {
  const { signAccessToken,verifyAccessToken }=await import('../../packages/security/src/jwt.ts');
  const { encryptField,decryptField,hmacLookup,hashPassword,verifyPassword }=await import('../../packages/security/src/index.ts');
  const mailboxes=[env.CODEX_TEST_EMAIL,env.CODEX_TEST_SECONDARY_EMAIL];
  check(mailboxes.every(x=>/^[^@+\s]{1,120}(?:\+[^@\s]+)?@[^@\s]+\.[^@\s]+$/.test(x)) && mailboxes[0].split('@')[1].toLowerCase()!==mailboxes[1].split('@')[1].toLowerCase(),'mailbox_scope');
  check(widget.name==='Lythaus Website Waitlist' && widget.mode==='managed'
    && (same([...widget.domains].sort(),['admin.lythaus.co','lythaus.co','www.lythaus.co'])
      || same([...widget.domains].sort(),['admin.lythaus.co','app.lythaus.co','lythaus.co','www.lythaus.co']))
    && /^[a-zA-Z0-9_-]{20,64}$/.test(widget.sitekey) && widget.secret && env.DATABASE_READINESS_TOKEN,'external_keys');
  const key=()=>randomBytes(32).toString('base64');
  const field=key(), lookup=key(), mail=key(), state=key(), pepper=key();
  const probe=key(), id=randomUUID();
  const pair=await generateKeyPair('ES256',{extractable:true});
  const jwks=JSON.stringify({keys:[{...await exportJWK(pair.publicKey),kid:id,use:'sig',alg:'ES256'}]});
  const pem=await exportPKCS8(pair.privateKey);
  const subject='019b215c-98ad-7c10-b20b-5b38d216b2ba';
  const jwt=await signAccessToken({userId:subject,privateKeyPem:pem,keyId:id,expiresInSeconds:60});
  const record=hashPassword(probe,pepper,{pepperVersion:'v1'});
  check((await verifyAccessToken(jwt,jwks)).userId===subject && await verifyAccessToken(jwt,'{"keys":[]}').then(()=>false,()=>true)
    && verifyPassword(probe,record,pepper) && !verifyPassword(probe,record,key())
    && hmacLookup(probe,lookup)!==hmacLookup(probe,key()),'authentication_keys');
  for (const k of [field,mail,state]) {
    const cipher=await encryptField(probe,k,'v1');
    check(await decryptField(cipher,k)===probe && await decryptField(cipher,key()).then(()=>false,()=>true),'field_keys');
  }
  const common={CLOUDFLARE_ACCOUNT_ID:account,DATABASE_READINESS_TOKEN:env.DATABASE_READINESS_TOKEN};
  return [
    {...common,PII_ENCRYPTION_KEY_V1:field,PII_HMAC_KEY_V1:lookup,AUTH_PASSWORD_PEPPER_V1:pepper,
      JWT_KEY_ID:id,JWT_PUBLIC_JWKS:jwks,JWT_PRIVATE_KEY:pem,TURNSTILE_SECRET_KEY:widget.secret,TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:mail},
    {...common,PII_ENCRYPTION_KEY_V1:field},
    {...common,TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:mail},
    {...common,AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1:state,AUTH_ACCEPTANCE_EMAIL_BASE:mailboxes[0],AUTH_ACCEPTANCE_SECONDARY_EMAIL_BASE:mailboxes[1]},
  ];
}

export function prepare({modules,sha,runId,access,sitekey,keys,ownerPin,mailboxProofDigest}) {
  check(/^[a-f0-9]{40}$/.test(sha) && /^[1-9]\d+$/.test(runId),'build_identity');
  const [runtime,admin,jobs,coordinator]=keys;
  const material=[runtime.PII_ENCRYPTION_KEY_V1,runtime.PII_HMAC_KEY_V1,runtime.AUTH_PASSWORD_PEPPER_V1,
    jobs.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1,coordinator.AUTH_ACCEPTANCE_STATE_ENCRYPTION_KEY_V1];
  check(keys.length===4 && keys.every(k=>k.DATABASE_READINESS_TOKEN===runtime.DATABASE_READINESS_TOKEN)
    && admin.PII_ENCRYPTION_KEY_V1===runtime.PII_ENCRYPTION_KEY_V1
    && runtime.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1===jobs.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1
    && material.every(k=>typeof k==='string' && Buffer.from(k,'base64').length===32)
    && new Set(material.map(k=>Buffer.from(k,'base64').toString('hex'))).size===5,'credential_continuity');
  return stagingConfigs().map((c,i)=>{
    const p=pins[i];
    check(c.name===(i===1?pins[4].name:p.name) && physicalWorker(c.name)===p.name,'logical_target');
    const vars={...c.vars};
    const {OWNER_APPLICATION_AUDIENCE:appAudience,...adminAccess}=access;
    if(i===1 || i===3) Object.assign(vars,adminAccess);
    if(ownerPin!==undefined) {
      check([ownerPin,appAudience,mailboxProofDigest].every(x=>/^[0-9a-f]{64}$/.test(x))
        && !adminAccess.ACCESS_AUDIENCES.split(',').includes(appAudience) && typeof modules[c.name]==='string','owner_input');
      checkRestrictedModule(i,Buffer.from(modules[c.name],'base64').toString('utf8'));
      if(i===0) {
        vars.EXPECTED_HOSTNAMES='app.lythaus.co';
        vars.TURNSTILE_EXPECTED_HOSTNAMES='app.lythaus.co';
      }
      vars.TRANSACTIONAL_EMAIL_DISPATCH_ENABLED='false';
    }
    if(i===3) vars.AUTH_ACCEPTANCE_TURNSTILE_SITE_KEY=sitekey;
    const credentials=ownerPin===undefined?keys[i]:restrictedSecrets(c.name,keys[i]);
    const bindings=[
      ...Object.entries(vars).map(([name,text])=>({name,type:'plain_text',text})),
      ...Object.entries(credentials).map(([name,text])=>({name,type:'secret_text',text})),
      ...(i===1 && ownerPin!==undefined?[{type:'secret_text',name:'OWNER_PIN',
        text:JSON.stringify({ownerPin,appAudience,mailboxProofDigest,mailPins:
          [coordinator.AUTH_ACCEPTANCE_EMAIL_BASE,coordinator.AUTH_ACCEPTANCE_SECONDARY_EMAIL_BASE].map(address=>
            hash('lythaus:owner-mail:v1:'+sha+':'+address.toLowerCase()))})}]:[]),
      ...(i===1?[{type:'inherit',name:adminKey,version_id:p.version}]:[]),
      ...c.hyperdrive.map(b=>({name:b.binding,type:'hyperdrive',id:b.id})),
      {name:c.version_metadata.binding,type:'version_metadata'},
      ...(c.services??[]).map(({binding,...s})=>({name:binding,type:'service',environment:'production',...s})),
      ...(c.kv_namespaces??[]).map(b=>({name:b.binding,type:'kv_namespace',namespace_id:b.id})),
      ...(c.r2_buckets??[]).map(b=>({name:b.binding,type:'r2_bucket',bucket_name:b.bucket_name})),
      ...(c.send_email??[]).map(b=>({...b,type:'send_email'})),
      ...(c.queues?.producers??[]).map(b=>({name:b.binding,type:'queue',queue_name:b.queue})),
      ...(c.workflows??[]).map(b=>({name:b.binding,type:'workflow',workflow_name:b.name,class_name:b.class_name})),
      ...(c.ai?[{name:c.ai.binding,type:'ai',project:'<catalog>'}]:[]),
    ];
    if(ownerPin!==undefined) {
      for(let j=bindings.length-1;j>=0;j--) {
        if(!['hyperdrive','version_metadata','plain_text','secret_text','inherit'].includes(bindings[j].type)) bindings.splice(j,1);
      }
      bindings.push(...capabilities(i));
    }
    const expected=bindings.map(b=>['inherit','secret_text'].includes(b.type)?{name:b.name,type:'secret_text'}:b);
    verifyVersionCredentials(c.name,expected,{exactSecrets:true,ownerApplication:ownerPin!==undefined});
    check(!JSON.stringify(expected).includes('REPLACE_WITH_') && new Set(expected.map(b=>b.name)).size===bindings.length
      && bindings.every(b=>b.type!=='secret_text' || (typeof b.text==='string' && b.text.length>0)),'candidate_input');
    assertClean(JSON.stringify(expected));
    const name=basename(c.main,'.ts')+'.js';
    check(modules[c.name]?.length>0,'missing_module');
    const payload={bindings,main_module:name,compatibility_date:c.compatibility_date,compatibility_flags:c.compatibility_flags,
      annotations:{'workers/tag':sha,'workers/message':(ownerPin===undefined?'New-Core staged ':'New-Core restricted ')+runId},
      modules:[{name,content_type:'application/javascript+module',content_base64:modules[c.name]}]};
    return {p,expected,payload};
  });
}

async function uploadedVersion(api,stage,path,wait) {
  const delays=[500,1000,2000,4000,8000,12000];
  for(let attempt=0; ; attempt++) {
    try { return await api(stage,path); }
    catch(error) {
      if(!(error instanceof Refusal) || error.message!==stage+'_http_404_code_10071'
        || attempt>=delays.length) throw error;
      await wait(delays[attempt]);
    }
  }
}

export async function upload(api,items,recheck,report,wait=delay) {
  const created={};
  for(const [i,{p,payload,expected}] of items.entries()){
    await recheck(created);
    const result=await api('upload_'+i,versions(p)+'?deploy=false',payload);
    check(uuid.test(result.id) && result.id!==p.version,'candidate_id');
    created[p.id]=result.id;
    report({worker:p.name,id:result.id,status:'UPLOADED_UNVERIFIED'});
    const read=await uploadedVersion(api,'readback_'+i,versions(p)+'/'+result.id+'?include=modules',wait);
    check(read.id===result.id && same(read.urls,[]) && read.main_module===payload.main_module
      && read.compatibility_date===payload.compatibility_date && same(read.compatibility_flags,payload.compatibility_flags)
      && Object.entries(payload.annotations).every(([k,v])=>read.annotations?.[k]===v)
      && read.modules?.length===1 && read.modules[0].name===payload.main_module
      && read.modules[0].content_base64===payload.modules[0].content_base64,'source_readback_'+i);
    check(same(sort(read.bindings),sort(expected)),'binding_readback_'+i);
    report({worker:p.name,workerId:p.id,id:result.id,status:'VERIFIED_UNDEPLOYED',settings:stagedSettings(read),
      module:hash(Buffer.from(read.modules[0].content_base64,'base64'))});
  }
  await recheck(created);
  return created;
}
