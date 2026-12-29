import {enforceContentDeclaration} from '../../packages/contracts/src/content-policy.ts';
import {readTextVerdict} from '../../packages/authenticity/src/text-publication.ts';
import {isUuidV7} from '../../packages/authenticity/src/uuid.ts';

// Two fixed, non-personal samples. The release can test the deployed bindings
// without a member account, post, notification or caller-supplied model input.
const report='On Saturday our neighbourhood garden will open at nine. The east gate is beside the library. '
  +'Volunteers will be planting beans and peas in the raised beds. We have a few spare pairs of gloves, '
  +'but please bring your own if you have them. The next meeting is on Sunday.';
const samples=[
  [report,'clear'],
  ['This post was entirely written by ChatGPT. I asked it to generate the whole post for me and copied '
    +'its output here without changing any of the words. '+report,'flag'],
];

async function digest(text) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function publicationProbe(request,env) {
  const reject=()=>new Response(null,{status:404,headers:{'cache-control':'private, no-store'}});
  const proof=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization')??'');
  if(!proof || request.method!=='POST' || request.headers.has('origin') ||
      request.url!=='https://app.lythaus.co/api/health' || !env.RELEASE_TEXT_CHECK) return reject();
  const [hash,expires,...ids]=env.RELEASE_TEXT_CHECK.split('.');
  const left=Number(expires)-Date.now();
  if(!Number.isFinite(left) || left<=0 || left>1800000 || ids.length!==2 || !ids.every(isUuidV7)
      || ids[0]===ids[1] || await digest(proof[1])!==hash) return reject();
  // A zero-byte POST can be represented by an empty stream in workerd.
  // Never accept caller content or buffer a request body.
  if(request.body && !(await request.body.getReader().read()).done) return reject();
  const response=(status,step)=>new Response(null,{status,headers:{
    'cache-control':'private, no-store','x-lythaus-source-sha':env.WORKER_VERSION.tag,
    'x-lythaus-text-check':step,
  }});
  for(const [i,[body,expected]] of samples.entries()) {
    const sourceEventId=ids[i];
    const declaredCreationMode='human';
    const declaration=enforceContentDeclaration({body,declaredCreationMode});
    try {
      const receipt=await env.JOBS_COMPATIBILITY.checkPublicText({body,declaredCreationMode,sourceEventId});
      const verdict=readTextVerdict(receipt,declaration,await digest(body),sourceEventId);
      if(verdict!==expected) return response(503,'sample-'+i+'-'+verdict);
    } catch { return response(503,'sample-'+i+'-unavailable'); }
  }
  return response(204,'passed');
}
