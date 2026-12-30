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

function siteHeaders(root) {
  const lines=readFileSync(resolve(root,'_headers'),'utf8').split('\n\n')[0].split('\n');
  return Object.fromEntries(lines.filter(line=>line.includes(': ')).map(line=>{
    const header=line.trim(),separator=header.indexOf(': ');
    return [header.slice(0,separator),header.slice(separator+2)];
  }));
}

export async function browserJourney({api,email,deliveries,password,getCode,entry}) {
  assert.ok(['link','code','manual'].includes(entry));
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
      return route.fulfill({headers:siteHeaders(root),contentType:types[extname(path)]??'application/octet-stream',body:readFileSync(path)});
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.name));
    if(entry!=='manual') {
      await page.goto('https://lythaus.co/');
      assert.equal(await page.getByRole('link',{name:'Open app',exact:true}).first().getAttribute('href'),'https://app.lythaus.co/');
      await page.locator('#waitlist-email').fill(email);
      await page.locator('[data-waitlist-submit]').click();
      await page.locator('[data-waitlist-success]').waitFor({state:'visible'});
    }
    assert.equal(deliveries.length,before);
    await page.goto('https://admin.lythaus.co/');
    await page.waitForURL('https://admin.lythaus.co/waitlist');
    assert.equal(await page.getByText(/beta ops|authenticity beta|auth acceptance/i).count(),0);
    if(entry==='manual') {
      await page.setViewportSize({width:360,height:780});
      await page.getByRole('button',{name:'Add person',exact:true}).click();
      const field=page.getByLabel('Email address',{exact:true});
      await field.fill(email.toUpperCase());
      assert.ok(await field.evaluate(node=>node.getBoundingClientRect().right<=innerWidth &&
        document.documentElement.scrollWidth<=innerWidth));
      await field.press('Enter');
      const review=page.getByRole('group',{name:'Confirm invitation'});
      await review.waitFor();
      assert.ok(await review.evaluate(node=>node===document.activeElement));
      assert.ok((await review.innerText()).includes(email));
      for (const width of [320, 768, 1250]) {
        await page.setViewportSize({width,height:800});
        assert.equal(await review.evaluate(group=>{
          const recipient=group.querySelector('strong');
          const box=recipient.getBoundingClientRect();
          const table=group.closest('.waitlist-table-wrap');
          return box.x>=0 && box.right<=innerWidth && group.scrollWidth<=group.clientWidth
            && table.scrollWidth<=table.clientWidth && document.documentElement.scrollWidth<=innerWidth;
        }),true,'Keep the full recipient and invitation actions visible at width '+width);
      }
      assert.equal(deliveries.length,before);
      assert.equal(responses.filter(([method,path,status])=>method==='POST' && path==='/api/admin/waitlist' && status===201).length,1);
      assert.equal(responses.filter(([,path])=>path==='/api/waitlist'||path.endsWith('/invite')).length,0);
      await review.getByRole('button',{name:'Cancel'}).click();
    }
    await page.getByLabel('Search waitlist by exact email').fill(email);
    const loaded=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/waitlist' && new URL(r.url()).search.length>0);
    await page.getByRole('button',{name:'Filter',exact:true}).click();
    assert.equal((await loaded).status(),200);
    await page.waitForFunction(()=>document.querySelectorAll('tbody tr').length===1);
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
    const base='https://app.lythaus.co';
    await page.goto(entry==='link'?base+'/invite#token='+token:base+'/');
    await semantics();
    if(entry!=='link') {
      await page.getByRole('button',{name:'Sign in with email',exact:true}).waitFor();
      assert.equal(await page.getByText('Continue as guest',{exact:true}).count(),0);
      await page.getByRole('button',{name:'Use an invitation code',exact:true}).click();
    }
    await page.getByRole('button',{name:'Create account',exact:true}).waitFor();
    await page.waitForFunction(()=>!location.hash&&!location.search&&location.pathname==='/invite');
    const fields=page.locator('flt-semantics input, flt-semantics textarea');
    await fields.nth(2).waitFor();
    // Send a complete paste through the focused Flutter editor. Rapid synthetic
    // keystrokes during focus changes can drop a character before a paint.
    const waitForValue=async (field,value)=>{
      // Flutter moves a shared HTML editor between semantics nodes on focus.
      // Wait for that transfer and verify the exact value without logging it.
      await page.waitForFunction(({index,expected})=>{
        const node=document.querySelectorAll('flt-semantics input, flt-semantics textarea')[index];
        return node?.value===expected;
      },{index:await field.evaluate(el=>[...document.querySelectorAll('flt-semantics input, flt-semantics textarea')].indexOf(el)),expected:value},
      {timeout:5000});
      assert.equal((await field.inputValue())===value,true);
    };
    const enter=async (field,value)=>{
      await field.click();
      // Flutter installs the native editor on the next semantics frame. A
      // Playwright click can finish before the editor receives keyboard input.
      const index=await field.evaluate(el=>[...document.querySelectorAll('flt-semantics input, flt-semantics textarea')].indexOf(el));
      await page.waitForFunction(async index=>{
        const node=document.querySelectorAll('flt-semantics input, flt-semantics textarea')[index];
        if(!node?.matches(':focus')) return false;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return node.isConnected && node.matches(':focus');
      },index,{timeout:5000});
      await field.press('ControlOrMeta+A');
      await page.keyboard.insertText(value);
      await waitForValue(field,value);
    };
    await enter(fields.nth(0),email);
    if(entry!=='link') await enter(fields.nth(1),token);
    else {
      await fields.nth(1).click();
      await waitForValue(fields.nth(1),token);
    }
    await enter(fields.nth(2),password);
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
    const signedIn=async()=>(await context.cookies(base)).some(c=>c.name==='__Host-lythaus_refresh'
      && c.httpOnly && c.secure && c.sameSite==='Strict');
    assert.ok(await signedIn());
    assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(key=>/^(jwt|refreshToken|userData)$/.test(key))),false);
    if(entry==='link') {
      await page.getByRole('button',{name:/^Create(?:$|\s)/}).first().click();
      const body=page.getByRole('textbox',{name:/Your post/});
      await enter(body,'unsafe browser fixture');
      const content=label=>page.getByText(label).or(page.getByLabel(label)).first();
      await content(/My own words/).click();
      const submit=page.getByRole('button',{name:'Post',exact:true}).first();
      const publish=async status=>{
        const ready=page.waitForResponse(r=>r.url().endsWith('/api/posts')&&r.request().method()==='POST');
        await submit.click();
        const response=await ready;
        assert.equal(response.status(),status);
        return response.json();
      };
      assert.equal((await publish(422)).code,'content_blocked');
      await content(/failed the safety check/).waitFor();
      await waitForValue(body,'unsafe browser fixture');
      const revised='A neighbourhood garden opens on Saturday.';
      await enter(body,revised);
      const live=await publish(201);
      assert.equal(live.published,true);
      assert.equal(live.content,revised);
      await content(revised).waitFor();
      assert.equal(await body.count(),0);
      await page.getByRole('button',{name:/^Create(?:$|\s)/}).first().click();
      await enter(body,'Flagged browser fixture.'.padEnd(250,'.'));
      await content(/My own words/).click();
      const flag=await publish(422);
      assert.equal(flag.code,'AI_CONTENT_BLOCKED');
      assert.ok(flag.details.appealEligible);
      await page.getByRole('button',{name:'Appeal',exact:true}).click();
      await content(/Available to appeal/).waitFor();
      await enter(page.getByRole('textbox',{name:/Why should the decision change/}),'I wrote these words myself.');
      await content(/I confirm this appeal/).click();
      const challenge=page.waitForResponse(r=>r.url().endsWith('/api/appeals')&&r.request().method()==='POST');
      await page.getByRole('button',{name:'Submit appeal',exact:true}).click();
      assert.equal((await challenge).status(),201);
      await content(/Appeal received/).waitFor();
      assert.equal(await page.getByRole('button',{name:'Submit appeal',exact:true}).count(),0);
    }
    if(entry==='code') {
      const previous=responses.length;
      await page.goto('about:blank');
      await page.goto(base+'/settings/security');
      await semantics();
      const signOut=page.getByRole('button',{name:'Sign out of all sessions',exact:true});
      await signOut.waitFor();
      assert.ok(responses.slice(previous).some(([,p,status])=>p==='/api/auth/refresh' && status===200));
      const logout=page.waitForResponse(r=>r.url().endsWith('/api/auth/logout'));
      await signOut.click();
      assert.equal((await logout).status(),200);
      const signIn=page.getByRole('button',{name:'Sign in with email',exact:true});
      await signIn.waitFor();
      assert.equal(await signedIn(),false);
      await enter(fields.nth(0),email);
      await enter(fields.nth(1),password);
      await signIn.click();
      await page.waitForURL(url=>url.pathname==='/profile/setup'||url.pathname==='/settings/security');
      if (new URL(page.url()).pathname==='/profile/setup') {
        await page.getByRole('button',{name:'Skip and explore',exact:true}).click();
      }
      await signOut.waitFor();
      assert.ok(await signedIn());
    }
    await page.goto('https://admin.lythaus.co/waitlist');
    await row.getByText('Invite used',{exact:true}).waitFor();
    assert.equal(await row.getByRole('button',{name:/Send invite|Reissue invite/}).count(),0);
    assert.equal(deliveries.length,before+1);
    assert.equal((await page.content()).includes(token),false);
    assert.equal(responses.filter(([,path,status])=>path.startsWith('/api/admin/')&&status>=400).length,0);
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
