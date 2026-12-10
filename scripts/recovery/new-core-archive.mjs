import { createHash } from 'node:crypto';
import { Decrypter, Encrypter, identityToRecipient } from 'age-encryption';

const endpoint = 'e5b7ae46e04698f507b7e4b3d4ef1af0.eu.r2.cloudflarestorage.com';
const bucket = 'lythaus-cutover-recovery-eu';
export const source = Object.freeze({organization:'lythaus',database:'lythaus-new-core',databaseId:'87dbkhprjh30',branch:'main',branchId:'xwkb9quljkzd',logicalDatabase:'postgres'});
const maxBytes = 128 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s) && !/^0+$/.test(s);
const check = (v,reason) => { if (!v) throw Error('recovery_archive_' + reason); };
const sameKeys = (value,keys) => value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).sort().join()===keys.slice().sort().join();
const marker = 'lythaus-new-core-logical-v1';
const classifications = new WeakMap();
const size = (n,max) => Number.isSafeInteger(n) && n>0 && n<=max;
const ref = /^[a-zA-Z0-9_-]{1,128}$/;
const identifier = v => typeof v==='string' && ref.test(v);
function checkManifest(manifest) {
  check(sameKeys(manifest,['target','snapshotAt','walLsn','schemaSha256','aclSha256','inventorySha256','keyVersions','objects','holdClassification','dumpSha256','dumpBytes']),'manifest_shape');
  check(sameKeys(manifest.target,Object.keys(source)) && Object.entries(source).every(([k,v])=>manifest.target[k]===v),'source_identity');
  check(typeof manifest.snapshotAt==='string' && Number.isFinite(Date.parse(manifest.snapshotAt)) && new Date(manifest.snapshotAt).toISOString()===manifest.snapshotAt
    && typeof manifest.walLsn==='string' && /^[0-9A-F]{1,8}\/[0-9A-F]{1,8}$/.test(manifest.walLsn)
    && [manifest.schemaSha256,manifest.aclSha256,manifest.inventorySha256,manifest.dumpSha256].every(hash)
    && size(manifest.dumpBytes, maxBytes),'snapshot');
  check(Array.isArray(manifest.keyVersions) && manifest.keyVersions.length>0 && manifest.keyVersions.length<=64
    && manifest.keyVersions.every(identifier) && new Set(manifest.keyVersions).size===manifest.keyVersions.length,'key_versions');
  check(['held-or-unclassified','reviewed-unheld'].includes(manifest.holdClassification) && Array.isArray(manifest.objects)
    && manifest.objects.length<=4096 && manifest.objects.every(o=>sameKeys(o,['keySha256','version','sha256','bytes'])
      && hash(o.keySha256) && identifier(o.version) && hash(o.sha256) && Number.isSafeInteger(o.bytes) && o.bytes>=0 && o.bytes<=maxBytes)
    && new Set(manifest.objects.map(o=>o.keySha256+':'+o.version)).size===manifest.objects.length,'object_manifest');
}
function checkMaterial(manifest,dump,objects) {
  checkManifest(manifest);
  check(Buffer.isBuffer(dump) && dump.subarray(0,5).toString()==='PGDMP' && manifest.dumpBytes===dump.length && manifest.dumpSha256===digest(dump),'dump_integrity');
  check(Array.isArray(objects) && objects.length===manifest.objects.length && objects.every((b,i)=>Buffer.isBuffer(b)
    && b.length===manifest.objects[i].bytes && digest(b)===manifest.objects[i].sha256),'object_integrity');
  check(dump.length+objects.reduce((s,b)=>s+b.length,0) < maxBytes*0.7,'package_size');
}
export async function encryptSnapshot({manifest,dump,objects},recipient) {
  checkMaterial(manifest,dump,objects);
  const enc = new Encrypter();
  enc.addRecipient(recipient);
  const plain=Buffer.from(JSON.stringify({schema:marker,manifest,dump:dump.toString('base64'),objects:objects.map(b=>b.toString('base64'))}));
  check(size(plain.length,maxBytes),'package_size');
  try {
    const ciphertext=Buffer.from(await enc.encrypt(plain));
    check(size(ciphertext.length,maxBytes),'ciphertext_size');
    const receipt=Object.freeze({bytes:ciphertext.length,sha256:digest(ciphertext),manifestSha256:digest(JSON.stringify(manifest)),recipientSha256:digest(recipient)});
    const archive=Object.freeze({ciphertext,receipt});
    classifications.set(archive,manifest.holdClassification);
    return archive;
  } finally { plain.fill(0); }
}
function checkRef(pin) {
  check(sameKeys(pin,['bytes','sha256','manifestSha256','recipientSha256','key','version']) && size(pin.bytes,maxBytes)
    && [pin.sha256,pin.manifestSha256,pin.recipientSha256].every(hash) && identifier(pin.version)
    && typeof pin.key==='string' && /^(held|routine)\/new-core\/[a-z0-9-]+\/[a-z0-9-]+\.age$/.test(pin.key),'object_pin');
}
export async function recoverSnapshot(pin,identity,readVersionedObject) {
  checkRef(pin);
  check(digest(await identityToRecipient(identity))===pin.recipientSha256,'wrong_recipient');
  const object=await readVersionedObject(pin);
  check(object?.version===pin.version && object.bytes?.length===pin.bytes && digest(object.bytes)===pin.sha256,'retrieved_object');
  const dec=new Decrypter();dec.addIdentity(identity);
  const plain=Buffer.from(await dec.decrypt(object.bytes));
  try {
    check(size(plain.length,maxBytes),'plaintext_size');
    const data=JSON.parse(plain.toString('utf8'));
    check(sameKeys(data,['schema','manifest','dump','objects']) && data.schema===marker && digest(JSON.stringify(data.manifest))===pin.manifestSha256,'manifest_integrity');
    checkManifest(data.manifest);
    check(pin.key.startsWith('held/') || data.manifest.holdClassification==='reviewed-unheld','held_prefix');
    const dump=Buffer.from(data.dump,'base64'),objects=data.objects.map(s=>Buffer.from(s,'base64'));
    checkMaterial(data.manifest,dump,objects);
    return {manifest:data.manifest,dump,objects};
  } finally { plain.fill(0); }
}
function capability(signedUrl, key, signedHeaders, now) {
  const url=new URL(signedUrl);
  const params=url.searchParams;
  check(url.protocol==='https:' && url.hostname===endpoint && !url.port && !url.username && !url.password && !url.hash
    && url.pathname==='/'+bucket+'/'+key && params.get('X-Amz-Algorithm')==='AWS4-HMAC-SHA256'
    && params.get('X-Amz-SignedHeaders')===signedHeaders && [...params.keys()].every(k=>params.getAll(k).length===1)
    && /^[0-9a-f]{64}$/.test(params.get('X-Amz-Signature')??''),'object_capability');
  const date=url.searchParams.get('X-Amz-Date')??'', ttl=Number(url.searchParams.get('X-Amz-Expires'));
  const at=Date.parse(date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,'$1-$2-$3T$4:$5:$6Z'));
  check(/^\d{8}T\d{6}Z$/.test(date) && Number.isSafeInteger(ttl) && ttl>0 && ttl<=600 && at<=now && now<at+ttl*1000,'expired_capability');
  return url;
}

export async function uploadOnce(archive,key,signedUrl,observeVersion,{request=fetch,now=Date.now()}={}) {
  const {receipt,ciphertext}=archive;
  const holdClassification=classifications.get(archive);
  checkRef({...receipt,key,version:'pending'});
  check(['reviewed-unheld','held-or-unclassified'].includes(holdClassification)
    && (holdClassification==='reviewed-unheld' || key.startsWith('held/')),'held_prefix');
  check(Buffer.isBuffer(ciphertext) && ciphertext.length===receipt.bytes && digest(ciphertext)===receipt.sha256,'ciphertext_changed');
  const url=capability(signedUrl,key,'host;if-none-match',now);
  check(await observeVersion(key)===null,'occupied_object');
  let response;
  try {
    response=await request(url,{method:'PUT',redirect:'error',credentials:'omit',cache:'no-store',
      headers:{'If-None-Match':'*'},body:ciphertext,signal:AbortSignal.timeout(45000)});
  } catch {
    await observeVersion(key);
    throw Error('recovery_archive_upload_uncertain_reconcile');
  }
  check(response.status===200 && !response.redirected,'upload_status_reconcile');
  const observed=await observeVersion(key);
  check(identifier(observed?.version) && observed.bytes===receipt.bytes,'upload_version_reconcile');
  return {...receipt,key,version:observed.version};
}

export async function retrieveFromR2(pin, signedUrl, observeVersion, {request=fetch,now=Date.now()}={}) {
  checkRef(pin);
  const url=capability(signedUrl,pin.key,'host',now);
  const before=await observeVersion(pin.key);
  check(before?.version===pin.version && before.bytes===pin.bytes,'version_before');
  const r=await request(url,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(45000)});
  check(r.status===200 && !r.redirected && r.body && Number(r.headers.get('content-length'))===pin.bytes,'read_failed');
  const chunks=[];let total=0;
  for await(const chunk of r.body){total+=chunk.length;check(total<=pin.bytes,'read_size');chunks.push(chunk);}
  const bytes=Buffer.concat(chunks),after=await observeVersion(pin.key);
  check(total===pin.bytes && digest(bytes)===pin.sha256 && after?.version===before.version && after.bytes===total,'version_or_bytes_changed');
  return {version:after.version,bytes};
}
