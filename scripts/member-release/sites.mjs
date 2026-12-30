import {cpSync,mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {versionWebEntrypoints} from '../ci/version-web-entrypoints.mjs';

const app='build/member-web';
const site='build/member-site';
const control='apps/control-panel/dist';
const verify=(ok,name)=>{if(!ok) throw Error('invalid_build_'+name);};
const read=(base,path)=>readFileSync(join(base,path),'utf8');
const write=(base,path,value)=>writeFileSync(join(base,path),value);
const main=read(app,'main.dart.js');
verify(['Use an invitation code','Join the waitlist','https://app.lythaus.co/api','/api/posts','/auth/email/verify']
  .every(value=>main.includes(value)) && !/Continue as guest|api\.lythaus\.co|\/api\/beta\/session|Authenticity beta|Private alpha is unavailable/.test(main),'member_entry');
verify(/"useLocalCanvasKit"\s*:\s*true/.test(read(app,'flutter_bootstrap.js')),'renderer');
const fonts=JSON.parse(read(app,'assets/FontManifest.json'));
if (!fonts.some(font=>font.family==='Roboto')) {
  const {fonts:files}=fonts.find(font=>font.family==='Manrope');
  fonts.push({family:'Roboto',fonts:files});
  write(app,'assets/FontManifest.json',JSON.stringify(fonts));
}
cpSync('scripts/ci/flutter-service-worker.js',join(app,'flutter_service_worker.js'));
versionWebEntrypoints(app);
const routes=read('web','_redirects');
verify(routes.includes('/*    /index.html   200'),'router');
write(app,'_redirects',routes.replace('/*    /index.html   200',
  '/signup /invite 302\n/sign-in /login 302\n/forgot-password https://lythaus.co/forgot-password 302\n/reset-password https://lythaus.co/reset-password 302\n/*    /index.html   200'));
write(app,'_headers',read('web','_headers').replace('strict-origin-when-cross-origin','no-referrer')
  .replaceAll(' https://api.lythaus.co',''));

const adminJs=readdirSync(join(control,'assets')).filter(name=>name.endsWith('.js'))
  .map(name=>read(join(control,'assets'),name)).join('\n');
verify(['Add person','Add to waitlist','Send code','OWNER_WAITLIST_ADD'].every(value=>adminJs.includes(value)) && adminJs.includes('/waitlist') && !/Invite account|Beta Ops|Authenticity beta|Owner testing|Auth acceptance|\/production-auth-acceptance/i.test(adminJs),'admin');
const obsolete=new Map([['signup','/invite'],['sign-in','/login'],['invite','/invite'],
  ['verify-email','/invite'],['resend-verification','/invite'],['check-email','/login']]);
rmSync(site,{recursive:true,force:true});
mkdirSync(site);
for(const entry of readdirSync('apps/marketing-site/dist')) {
  if(!obsolete.has(entry)) cpSync(join('apps/marketing-site/dist',entry),join(site,entry),{recursive:true});
}
const home=read(site,'index.html');
const siteKey=process.env.PUBLIC_TURNSTILE_SITE_KEY;
verify(/^[a-zA-Z0-9_-]{20,64}$/.test(siteKey) && home.includes('data-turnstile-site-key="'+siteKey+'"')
  && home.includes('data-api-base-url="https://app.lythaus.co"') && home.includes('https://app.lythaus.co/invite')
  && !home.includes('api.lythaus.co') && !/private beta/i.test(home),'waitlist');
verify(!/\b(?:alpha|beta|guest access)\b/i.test(read(site,'terms/index.html').replace(/<[^>]*>/g,' ')),'terms');
for (const page of ['forgot-password','reset-password']) {
  const html=read(site,page+'/index.html');
  verify(html.includes('data-api-base-url="https://app.lythaus.co"'),'recovery');
  write(site,page+'/index.html',html.replaceAll('href="/sign-in"','href="https://app.lythaus.co/login"'));
}
const redirects=read(site,'_redirects').split('\n').filter(line=>!line.startsWith('/invite/'));
for (const [page,path] of obsolete) {
  for (const suffix of ['','/','/index.html']) redirects.push('/'+page+suffix+' https://app.lythaus.co'+path+' 302');
}
redirects.push('/invite/* https://app.lythaus.co/invite/:splat 302');
write(site,'_redirects',redirects.join('\n')+'\n');
write(site,'_headers',read(site,'_headers').replaceAll(' https://api.lythaus.co',''));
for (const base of [app,site,control]) {
  for(const file of readdirSync(base,{recursive:true})) {
    const stat=statSync(join(base,file));
    verify(stat.size<25*1024*1024 && !/(?:^|\/)(?:\.env|_worker\.js)|\.map$/.test(file),'upload');
  }
}
console.log('Verified the main Flutter entry, Admin invitations, waitlist and account links.');
