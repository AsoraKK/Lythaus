import {cpSync,readFileSync,writeFileSync,readdirSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {packageMemberMarketing} from './marketing.mjs';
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
rmSync(site,{recursive:true,force:true});
packageMemberMarketing('apps/marketing-site/dist',site,process.env.PUBLIC_TURNSTILE_SITE_KEY);
for (const base of [app,site,control]) {
  for(const file of readdirSync(base,{recursive:true})) {
    const stat=statSync(join(base,file));
    verify(stat.size<25*1024*1024 && !/(?:^|\/)(?:\.env|_worker\.js)|\.map$/.test(file),'upload');
  }
}
console.log('Verified the main Flutter entry, Admin invitations, waitlist and account links.');
