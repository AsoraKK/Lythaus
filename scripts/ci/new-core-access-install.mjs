import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {recipient} from './new-core-access-handoff.mjs';
import {verifyRun} from './new-core-owner-review.mjs';

const repo='repos/AsoraKK/Lythaus/';
const workflow='cloudflare-rotate-lythaus-access-credentials';
const secret='actions/secrets/CF_ACCESS_CLIENT_SECRET';
const check=value=>{if(!value) throw Error('handoff_blocked');};
const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');

export function openEnvelope(zip,artifact,python) {
  check(zip.length<32768 && hash(zip)===artifact.digest);
  const read=`import sys,io,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    if archive.namelist()!=['access-sealed.json'] or archive.infolist()[0].file_size>2048:
        raise ValueError()
    sys.stdout.buffer.write(archive.read('access-sealed.json'))`;
  const bytes=execFileSync(python,['-I','-c',read],{input:zip,maxBuffer:2048,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const body=JSON.parse(bytes);
  check(Object.keys(body).sort().join(',')==='encrypted_value,key_id' && typeof body.encrypted_value==='string');
  const sealed=Buffer.from(body.encrypted_value,'base64');
  check(sealed.length>=80 && sealed.length<=560 && sealed.toString('base64')===body.encrypted_value);
  return body;
}

export function authorizedArtifact({run,reviews,artifacts,id,main,previous,now}) {
  verifyRun(run,reviews,id,main,workflow,'Replace Access secret '+id+' '+main);
  const name='sealed-access-'+id;
  check(previous.name==='CF_ACCESS_CLIENT_SECRET' && previous.updated_at==='2026-08-23T20:20:45Z'
    && run.run_attempt===1 && now>=Date.parse(run.updated_at) && now-Date.parse(run.updated_at)<1800000
    && artifacts.total_count===1 && artifacts.artifacts.length===1);
  const [a]=artifacts.artifacts;
  check(a.name===name && Number.isSafeInteger(a.id) && a.id>0 && a.expired===false
    && a.workflow_run.id===id && a.workflow_run.head_sha===main && a.workflow_run.repository_id===1010752912);
  return a;
}

function api(args,input) {
  return execFileSync('gh',['api','--hostname','github.com',...args],{input,timeout:30000,maxBuffer:262144,
    windowsHide:true,stdio:['pipe','pipe','ignore'],env:{...process.env,GH_DEBUG:'',GH_PROMPT_DISABLED:'1'}});
}
const get=path=>JSON.parse(api([repo+path]));
function install(id,sha) {
  check(Number.isSafeInteger(id) && id>0 && /^[0-9a-f]{40}$/.test(sha));
  const main=()=>get('git/ref/heads/main').object.sha;
  const name='actions/runs/'+id;
  const artifact=authorizedArtifact({id,run:get(name),reviews:get(name+'/approvals'),
    artifacts:get(name+'/artifacts'),main:sha,previous:get(secret),now:Date.now()});
  const zip=api([repo+'actions/artifacts/'+artifact.id+'/zip']);
  const sealed=openEnvelope(zip,artifact,process.platform==='win32'?'python':'python3');
  const pub=get('actions/secrets/public-key');
  check(sealed.key_id===recipient(pub.key_id+':'+pub.key).key_id && main()===sha);
  const envPath='environments/production/secrets';
  const shadow=get(envPath+'?per_page=100');
  check(shadow.total_count===shadow.secrets.length && !shadow.secrets.some(s=>['CF_ACCESS_CLIENT_ID','CF_ACCESS_CLIENT_SECRET'].includes(s.name)));
  check(get(secret).updated_at==='2026-08-23T20:20:45Z');
  const now=Date.now();
  const response=api(['--include','--method','PUT',repo+secret,'--input','-'],JSON.stringify(sealed));
  check(/^HTTP\/\S+ 204\b/.test(response.toString()));
  const after=get(secret);
  check(Date.parse(after.updated_at)>=now-5000 && Date.parse(after.updated_at)<=Date.now()+5000);
  console.log(JSON.stringify({run:id,sha,updated:after.updated_at,artifact:artifact.digest,authenticationVerified:false}));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {check(process.argv.length===5 && process.argv[2]==='--install-reviewed');install(Number(process.argv[3]),process.argv[4]);}
  catch {console.error('Installation unconfirmed. Reconcile the protected run and secret metadata before proceeding.');process.exitCode=1;}
}
