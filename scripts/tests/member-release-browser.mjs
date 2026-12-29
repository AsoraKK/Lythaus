import {chromium} from 'playwright';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';

const files = new Map([
  ['https://lythaus.co','build/member-site'],
  ['https://app.lythaus.co','build/member-web'],
  ['https://admin.lythaus.co','apps/control-panel/dist'],
]);
const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml',
  '.wasm':'application/wasm','.png':'image/png','.json':'application/json','.woff2':'font/woff2','.ttf':'font/ttf'};
const widget=`window.turnstile={render(el,options){this.options=options;return 'local'},
  execute(){this.options.callback(this.options.action)},reset(){}}`;

export async function browserJourney({api,email,deliveries,password,getCode}) {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});
  const responses=[];
  const errors=[];
  const before=deliveries.length;
  try {
    const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1280,height:980},reducedMotion:'reduce'});
    context.setDefaultTimeout(18000);
    await context.route('**/*',async route=>{
      const r=route.request();
      const url=new URL(r.url());
      if(url.hostname==='challenges.cloudflare.com' && url.pathname.includes('/turnstile/'))
        return route.fulfill({contentType:'application/javascript',body:widget});
      const root=files.get(url.origin);
      if(!root) return route.abort();
      if(url.pathname.startsWith('/api/')) {
        const result=await api(r);
        responses.push([r.method(),url.pathname,result.status]);
        return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers.entries()),body:Buffer.from(await result.arrayBuffer())});
      }
      let path=resolve(root,'.'+decodeURIComponent(url.pathname));
      if(path!==resolve(root)&&!path.startsWith(resolve(root)+'/')) return route.abort();
      if(existsSync(path)&&statSync(path).isDirectory()) path=resolve(path,'index.html');
      if(!existsSync(path)&&r.isNavigationRequest()) path=resolve(root,'index.html');
      if(!existsSync(path)) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:types[extname(path)]??'application/octet-stream',body:readFileSync(path)});
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.name));
    await page.goto('https://lythaus.co/');
    assert.equal(await page.getByRole('link',{name:'Open app',exact:true}).first().getAttribute('href'),'https://app.lythaus.co/');
    await page.locator('#waitlist-email').fill(email);
    await page.locator('[data-waitlist-submit]').click();
    await page.locator('[data-waitlist-success]').waitFor({state:'visible'});
    assert.equal(deliveries.length,before);
    await page.goto('https://admin.lythaus.co/');
    await page.waitForURL('https://admin.lythaus.co/waitlist');
    assert.equal(await page.getByText(/beta ops|authenticity beta|auth acceptance/i).count(),0);
    const row=page.getByRole('row').filter({hasText:email});
    await row.getByRole('button',{name:'Send invite'}).click();
    assert.equal(deliveries.length,before);
    await row.getByRole('button',{name:'Cancel'}).click();
    await page.setViewportSize({width:390,height:844});
    await row.getByRole('button',{name:'Send invite'}).click();
    const send= row.getByRole('button',{name:'Send code'});
    await send.scrollIntoViewIfNeeded();
    assert.equal(await send.evaluate(node=>{
      const bounds=node.getBoundingClientRect();
      return bounds.x>=0 && bounds.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth;
    }),true,'Confirm the invitation without horizontal scrolling on a phone');
    await send.click();
    await row.getByText('Invite queued',{exact:true}).waitFor();
    assert.equal(deliveries.length,before+1);
    const token=getCode(deliveries.at(-1));
    assert.equal(deliveries.at(-1).to,email);
    const semantics=async()=>{
      const node=page.locator('flt-semantics-placeholder');
      await node.waitFor({timeout:45000});
      await node.evaluate(x=>x.click());
    };
    await page.goto('https://app.lythaus.co/');
    await semantics();
    await page.getByRole('button',{name:'Sign in with email',exact:true}).waitFor();
    assert.equal(await page.getByText('Continue as guest',{exact:true}).count(),0);
    await page.getByRole('button',{name:'Use an invitation code',exact:true}).click();
    await page.getByRole('button',{name:'Create account',exact:true}).waitFor();
    const manual=page.locator('flt-semantics input, flt-semantics textarea').nth(1);
    await manual.click();
    await manual.pressSequentially(token,{delay:10});
    assert.ok(await manual.inputValue()===token);
    await page.goto('about:blank');
    await page.goto('https://app.lythaus.co/invite#token='+token);
    await semantics();
    await page.getByRole('button',{name:'Create account',exact:true}).waitFor();
    await page.waitForFunction(()=>!location.hash&&!location.search&&location.pathname==='/invite');
    const fields=page.locator('flt-semantics input, flt-semantics textarea');
    await fields.nth(2).waitFor();
    const type=async (field,value)=>{
      await field.click();
      await field.press('ControlOrMeta+A');
      await field.pressSequentially(value,{delay:14});
      assert.equal((await field.inputValue())===value,true);
    };
    await type(fields.nth(0),email);
    await fields.nth(1).focus();
    assert.equal((await fields.nth(1).inputValue())===token,true);
    await type(fields.nth(2),password);
    await page.getByRole('button',{name:'Create account',exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/profile/setup'||url.pathname==='/',{timeout:30000});
    if(new URL(page.url()).pathname==='/profile/setup') {
      await page.getByRole('button',{name:/Skip|Later/i}).first().click();
    }
    await page.waitForURL(url=>url.pathname==='/');
    await page.locator('flt-semantics').getByText(/Discovery|Following|Discover/).first().waitFor({state:'attached'});
    assert.ok(responses.some(([,path,status])=>path==='/api/auth/email/verify'&&status===200));
    assert.ok(responses.some(([,path,status])=>path==='/api/auth/email'&&status===200));
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('/api/feed/discover')));
    assert.ok(responses.some(([,path,status])=>path==='/api/feed/discover'&&status===200));
    assert.ok(responses.every(([,path,status])=>!path.startsWith('/api/beta/')&&status<500));
    assert.deepEqual(errors,[]);
  } catch(error) {
    const page=browser.contexts()[0]?.pages()[0];
    const state=await page?.evaluate(()=>({
      path:location.pathname,inputs:[...document.querySelectorAll('input,textarea')].map(i=>[i.type,i.getAttribute('aria-label')?.slice(0,20),i.value.length]),
      buttons:[...document.querySelectorAll('button,[role=button]')].slice(0,18).map(b=>b.innerText?.slice(0,30))
    })).catch(()=>null);
    throw Error(JSON.stringify({name:error.name,line:error.stack?.split('\n').find(l=>l.includes('member-release-browser.mjs'))?.split(':').slice(-2),
      responses:responses.slice(-15),state,errors}).replaceAll(email,'redacted').replaceAll(password,'redacted'));
  } finally {await browser.close();}
}
