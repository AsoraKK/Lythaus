import { createHash,randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { assertOwnerMainDispatch,verifyProductionReviewGate } from '../ci/lythaus-new-core-secret-preflight.mjs';
import { githubRead } from '../ci/planetscale-native-restore-evidence.mjs';
import { assertClean,checkManifest } from '../ci/new-core-release-guard.mjs';
import { checkRestrictedModule } from '../ci/new-core-restricted-build.mjs';
import { requireCheck as check } from '../owner-check/provider.mjs';
import { accessEvidence } from '../ci/lythaus-new-core-isolation-review.mjs';
import { validPolicy } from './admission.mjs';

export const sha256=value=>createHash('sha256').update(value).digest('hex');
export const account='/accounts/'+checkManifest().accountId;
export const application='edd1c92d-bb85-4cd3-b31b-5971a7b12d13';
const workflow='.github/workflows/private-reader-beta.yml';
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const member=value=>{
  check(typeof value==='string' && value.length<=254 && /^[^\s<>@,;*?\[\]]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value),'reader_address');
  return value.toLowerCase();
};

function exactEmail(selector) {
  check(selector && Object.hasOwn(selector,'email') && Object.keys(selector).length===1,'reader_selector');
  const value=selector.email;
  if(typeof value==='string') return member(value);
  check(value && Object.hasOwn(value,'email') && Object.keys(value).length===1,'reader_selector');
  return member(value.email);
}

function roster(env,addresses) {
  const owner=member(env.LYTHAUS_NEW_CORE_OWNER_EMAIL);
  check(Array.isArray(addresses) && addresses.length>=1 && addresses.length<=50,'reader_count');
  const names=addresses.map(member).sort();
  check(names.includes(owner) && new Set(names).size===names.length
    && (env.BETA_OPERATION!=='activate' || names.length===1),'reader_list');
  return names;
}

export function readers(env,policies) {
  if(env.BETA_OPERATION!=='sync') return [member(env.LYTHAUS_NEW_CORE_OWNER_EMAIL)];
  check(Array.isArray(policies),'reader_policy');
  const allow=policies.filter(p=>(p.decision??p.action)==='allow');
  check(allow.length===1 && Array.isArray(allow[0].include) && allow[0].include.length<=50,'reader_policy');
  return roster(env,allow[0].include.map(exactEmail));
}

export function checkAccess(apps,policies,names,audience) {
  const allow=policies.filter(p=>(p.decision??p.action)==='allow');
  check(allow.length===1 && Array.isArray(allow[0].include) && allow[0].include.length===names.length
    && names.length>0 && names.length<=50 && digest(audience),'reader_policy');
  const actual=allow[0].include.map(selector=>{
    const address=exactEmail(selector);
    const rules=policies.map(rule=>rule===allow[0]?{...rule,include:[selector]}:rule);
    const proof=accessEvidence(apps,rules,address,'app.lythaus.co');
    check(proof.intendedOwnerVerified && proof.applicationId===application
      && proof.audienceSha256===sha256(audience),'reader_access');
    return address;
  });
  check(same(actual.sort(),names) && new Set(actual).size===names.length,'reader_mismatch');
}

export function approval(env) {
  const {GITHUB_RUN_ID:run,GITHUB_SHA:sha,BETA_OPERATION:operation}=env;
  check(/^[1-9]\d{0,15}$/.test(run) && Number.isSafeInteger(Number(run)) && /^[0-9a-f]{40}$/.test(sha),'reader_run');
  if(operation==='close' || operation==='sync') {
    check(typeof env.BETA_OPEN_RUN==='string' && /^[1-9]\d{0,15}$/.test(env.BETA_OPEN_RUN) && Number.isSafeInteger(Number(env.BETA_OPEN_RUN))
      && Number(env.BETA_OPEN_RUN)<Number(run),'reader_previous_run');
    return (operation==='close'?'Close':'Sync')+' reader beta '+run+' '+sha+' '+env.BETA_OPEN_RUN;
  }
  check(operation==='activate' && !env.BETA_OPEN_RUN,'reader_parameters');
  return 'Open reader beta '+run+' '+sha+' owner';
}

export async function authorize(env,read=path=>githubRead(env,path),gate=verifyProductionReviewGate,now=Date.now()) {
  assertOwnerMainDispatch(env);
  approval(env);
  check(env.GITHUB_JOB==='release' && env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF===env.GITHUB_REPOSITORY+'/'+workflow+'@refs/heads/main','reader_source');
  const [main,run,result]=await Promise.all([read('/git/ref/heads/main'),read('/actions/runs/'+env.GITHUB_RUN_ID),
    gate({env,environmentId:18972418184,requireApproval:true})]);
  const created=Date.parse(run.created_at);
  check(main.ref==='refs/heads/main' && main.object.sha===env.GITHUB_SHA
    && run.path===workflow && run.id===Number(env.GITHUB_RUN_ID) && run.head_sha===env.GITHUB_SHA
    && run.run_attempt===1 && run.actor.id===211295889 && run.triggering_actor.id===211295889
    && run.repository.id===1010752912 && run.head_branch==='main' && run.event==='workflow_dispatch'
    && run.status==='in_progress' && Number.isFinite(created) && created<=now
    && result.existing_owner_review_gate_verified && result.owner_approval_recorded,'reader_approval');
  if(env.BETA_OPERATION==='activate' || env.BETA_OPERATION==='sync') {
    const list=await read('/actions/runs?head_sha='+env.GITHUB_SHA+'&per_page=100');
    check(list.workflow_runs.length===list.total_count,'reader_run_inventory');
    for(const name of ['ci','codeql','native-secret-scan','dependency-review','historical-branch-reconciliation']) {
      const event=name==='historical-branch-reconciliation'?'workflow_dispatch':'push';
      const row=list.workflow_runs.find(r=>r.path==='.github/workflows/'+name+'.yml' && r.event===event);
      check(row?.head_branch==='main' && row.repository.id===1010752912 && row.head_sha===env.GITHUB_SHA
        && row.status==='completed' && row.conclusion==='success','reader_check_'+name.replaceAll('-','_'));
    }
  }
}

export function prepareWorker(js,env,team,audience,now=Date.now(),names=readers(env)) {
  const nonce=randomBytes(32).toString('hex');
  const policy={scope:'lythaus-reader-v2',sha:env.GITHUB_SHA,team,audience,nonce,
    start:now,readers:roster(env,names).map(e=>sha256(nonce+':email:'+e))};
  const placeholder='LYTHAUS_PRIVATE_READER_POLICY_PLACEHOLDER';
  check(validPolicy(policy) && js.split(placeholder).length===2 && js.includes('OwnerReports')
    && js.includes('/api/beta/session') && !js.includes('CLOUDFLARE_API_TOKEN'),'reader_module');
  const code=js.replace(placeholder,Buffer.from(JSON.stringify(policy)).toString('base64'));
  checkRestrictedModule(0,code);
  assertClean(code);
  return {module:sha256(code),code:Buffer.from(code).toString('base64'),count:policy.readers.length};
}
