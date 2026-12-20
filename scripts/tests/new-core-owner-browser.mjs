import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

export async function verifyOwnerBrowser({app,w,appAssertion,valid,email,replacement}) {
  const replies=[];
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:process.env.OWNER_TEST_CHROMIUM||undefined,args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking']});
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:430,height:860}});
    await ctx.route('**/*',async route=>{
      const request=route.request(),u=new URL(request.url());
      const isApp=u.origin==='https://app.lythaus.co',isAdmin=u.origin==='https://admin.lythaus.co';
      if(!isApp&&!isAdmin)return route.abort();
      if(u.pathname.startsWith('/api/')){
        const headers=await request.allHeaders();
        for(const key of Object.keys(headers))if(/^(content-length|accept-encoding|connection|host|:)/.test(key))delete headers[key];
        headers['cf-access-jwt-assertion']=isApp?appAssertion:valid;
        const res=await (isApp?app:w).fetch(u.href,{headers,method:request.method(),body:request.postDataBuffer()??undefined});
        replies.push([u.pathname,res.status]);
        const outgoing=Object.fromEntries(res.headers);
        delete outgoing['content-encoding'];delete outgoing['content-length'];
        return route.fulfill({status:res.status,headers:outgoing,body:Buffer.from(await res.arrayBuffer())});
      }
      const base=path.resolve(isApp?'build/owner-web':'apps/control-panel/dist');
      let file=path.resolve(base,'.'+decodeURIComponent(u.pathname));
      if(!(file===base||file.startsWith(base+path.sep)))return route.abort();
      if(fs.existsSync(file)&&fs.statSync(file).isDirectory())file=path.join(file,'index.html');
      if(!fs.existsSync(file))file=path.join(base,'index.html');
      return route.fulfill({status:200,path:file});
    });
    const panel=await ctx.newPage();
    panel.setDefaultTimeout(10000);
    await panel.goto('https://admin.lythaus.co/');
    await Promise.all(['health','moderation/cases','appeals/pending-adjudication','audit','email-health','auth/summary','overview'].map(async route=>{
      const deadline=Date.now()+10000;
      while(!replies.some(([url])=>url==='/api/admin/'+route) && Date.now()<deadline) await panel.waitForTimeout(50);
      assert.ok(replies.some(([url,status])=>url==='/api/admin/'+route && status===(route==='overview'?403:200)),route);
    }));
    assert.ok(await panel.locator('nav a, nav button').count()>=8);
    assert.equal(await panel.locator('main').count(),1);
    const page=await ctx.newPage();
    page.setDefaultTimeout(19000);
    await page.goto('https://app.lythaus.co/');
    const semantics=()=>page.locator('flt-semantics-placeholder').evaluate(e=>e.click());
    await semantics();
    await page.getByRole('button',{name:'Sign in with email',exact:true}).waitFor();
    async function enter(field,value){
      await field.click();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await field.press('ControlOrMeta+A');await field.press('Backspace');
      await field.pressSequentially(value,{delay:10});
    }
    await enter(page.getByRole('textbox',{name:'Email',exact:true}),email);
    const pw=page.locator('input[type=password]');
    await enter(pw,replacement);
    await pw.press('Enter');
    await page.getByRole('button',{name:'Menu',exact:true}).waitFor();
    assert.ok((await ctx.cookies('https://app.lythaus.co')).some(c=>c.name==='__Host-lythaus_refresh'&&c.httpOnly&&c.secure&&c.sameSite==='Strict'));
    await page.reload();
    await semantics();
    await page.getByRole('button',{name:'Menu',exact:true}).waitFor();
    for(const url of ['auth/email','auth/refresh','auth/userinfo','feed/discover'])
      assert.ok(replies.some(([path,status])=>path==='/api/'+url && status===200),url);
  }finally{await browser.close();}
}
