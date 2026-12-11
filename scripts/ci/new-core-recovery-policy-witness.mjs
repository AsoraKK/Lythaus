import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {checkReview,hasFreshWitness,inspectTokenPolicy,verifyZeroGrants,witnessBody,witnessPrefix} from './new-core-recovery-authority.mjs';

const repo='AsoraKK/Lythaus';
const repoPath='repos/'+repo;
const workflow='.github/workflows/new-core-real-data-recovery.yml';
const operatorId='9sl4mz8x79b2';
const steps={baseline:'Verify the policy reader sees zero grants on the restore token',policy:'Verify the two temporary database-scoped grants'};
const check=(ok,code)=>{if(!ok)throw Error('policy_witness_'+code);};

export async function publishWitness({env,phase,get,operatorGet,post,checkout,clock=Date.now}) {
  check(Object.hasOwn(steps,phase) && checkout===env.CONTROL_SHA,'source_or_phase');
  const runPath='/actions/runs/'+env.GITHUB_RUN_ID;
  async function activeStep() {
    await checkReview(env,get,phase,clock());
    const {jobs}=await get(runPath+'/jobs');
    const job=jobs.find(j=>j.name==='Verify the stored recovery token against new-core');
    check(job?.status==='in_progress' && job.steps.some(s=>s.name===steps[phase] && s.status==='in_progress')
      && (phase==='baseline' || job.steps.some(s=>s.name===steps.baseline && s.conclusion==='success')), 'inactive_step');
  }
  await activeStep();
  const user=await operatorGet('/user');
  const members=await operatorGet('/organizations/lythaus/members');
  check(user.type==='User' && user.id===operatorId && members.data?.some(m=>m.user?.id===user.id && m.role==='admin'),'operator');
  const commentsPath='/commits/'+checkout+'/comments';
  const comments=()=>get(commentsPath+'?per_page=100');
  const {created_at}=await get(runPath);
  const created=Date.parse(created_at);
  const prior=await comments();
  if(hasFreshWitness(prior,env,phase,created,clock())) return 'EXISTING_WITNESS_VERIFIED';
  const observed=new Date(clock()).toISOString();
  if(phase==='baseline') await verifyZeroGrants(operatorGet,env.WINDOW_END);
  else await inspectTokenPolicy(operatorGet,env.WINDOW_END);
  await activeStep();
  check(clock()-Date.parse(observed)<=20000,'slow_observation');
  const before=await comments();
  if(hasFreshWitness(before,env,phase,created,clock())) return 'EXISTING_WITNESS_VERIFIED';
  const body=witnessBody(env,phase,observed);
  try { await post(commentsPath,body); } catch { /* Read back a possibly accepted POST once. */ }
  check(hasFreshWitness(await comments(),env,phase,created,clock()),'post_unconfirmed_do_not_retry');
  return 'WITNESS_VERIFIED';
}

function cli(exe,args,input) {
  try {
    return execFileSync(exe,args,{input,encoding:'utf8',timeout:10000,windowsHide:true,stdio:['pipe','pipe','pipe']}).trim();
  } catch {throw Error('policy_witness_command_unconfirmed');}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const [phase,id,sha,backup,windowEnd]=process.argv.slice(2);
    check(process.argv.length===7 && Object.hasOwn(steps,phase) && /^[1-9]\d*$/.test(id) && /^[a-f0-9]{40}$/.test(sha),'input');
    const get=path=>JSON.parse(cli('gh',['api',repoPath+path]));
    const run=get('/actions/runs/'+id);
    const env={GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:String(run.repository.id),GITHUB_ACTOR:run.actor.login,
      GITHUB_ACTOR_ID:String(run.actor.id),GITHUB_TRIGGERING_ACTOR:run.triggering_actor.login,GITHUB_EVENT_NAME:run.event,
      GITHUB_ACTIONS:'true',GITHUB_REF_PROTECTED:'true',GITHUB_REF:'refs/heads/'+run.head_branch,
      GITHUB_WORKFLOW_REF:repo+'/'+workflow+'@refs/heads/'+run.head_branch,GITHUB_RUN_ATTEMPT:String(run.run_attempt),
      GITHUB_RUN_ID:id,GITHUB_SHA:run.head_sha,GITHUB_WORKFLOW_SHA:run.head_sha,CONTROL_SHA:sha,BACKUP_ID:backup,WINDOW_END:windowEnd};
    witnessPrefix(env,phase);
    check(JSON.parse(cli('gh',['api','user'])).id===211295889,'github_operator');
    const checkout=cli('git',['rev-parse','HEAD']);
    check(cli('git',['status','--porcelain','--untracked-files=no'])==='','dirty_checkout');
    const operatorGet=path=>{
      const url=new URL(path,'https://api.planetscale.com');
      const args=['api',url.pathname.slice(1),'--org','lythaus','--method','GET'];
      for(const [key,value] of url.searchParams) args.push('--query',key+'='+value);
      return JSON.parse(cli(process.env.PSCALE_CLI||'pscale',args));
    };
    const post=(path,body)=>cli('gh',['api','--method','POST',repoPath+path,'--input','-','--silent'],JSON.stringify({body}));
    console.log(await publishWitness({env,phase,get,operatorGet,post,checkout}));
  } catch(error) {
    console.error(/^(?:policy_witness|recovery_authority)_[a-z0-9_]+$/.test(error.message)?error.message:'policy_witness_unconfirmed');
    process.exitCode=1;
  }
}
