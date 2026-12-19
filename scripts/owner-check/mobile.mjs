import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webkit } from 'playwright';
import { hash } from './provider.mjs';

const digest=process.argv[2];
assert.match(digest,/^[a-f0-9]{64}$/);
const bytes=await readFile('node_modules/.owner-check-'+digest+'.js');
assert.equal(hash(bytes),digest);
const panel=JSON.parse(/^const LythausPanel=(.+);$/m.exec(bytes.toString('utf8'))[1]);
const browser=await webkit.launch();
try {
  const page=await browser.newPage({isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  let state='empty';
  const origin='https://owner.invalid';
  const fixture={id:'1'.repeat(36),content_id:'2'.repeat(36),content_type:'post',
    state:'open',flag_count:1,policy_version:'1.0',created_at:'2026-12-19T00:00:00Z'};
  const unexpected=[];
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin) return route.abort();
    if(req.method()==='GET') {
      switch(url.pathname) {
        case '/flags': return route.fulfill({contentType:'text/html',body:
          '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/owner.css"><div id="root"></div><script src="/owner.js"></script>'});
        case '/owner.css': return route.fulfill({contentType:'text/css',body:panel.css});
        case '/owner.js': return route.fulfill({contentType:'application/javascript',body:panel.js});
        case '/api/admin/health': return route.fulfill({json:{status:'ok'}});
        case '/api/admin/moderation/cases': return state==='failed'
          ? route.fulfill({status:503,json:{message:'Unavailable'}})
          : route.fulfill({json:{items:state==='filled'?[fixture]:[]}});
      }
    }
    unexpected.push(req.method());
    return route.abort();
  });
  await page.goto(origin+'/flags');
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  for(const [i,mode] of ['empty','filled','failed','empty'].entries()) {
    state=mode;
    if(i) await refresh.click();
    await page.getByText(mode==='failed'?'Unavailable':mode==='filled'?fixture.id:'No moderation cases found.',
      {exact:true}).waitFor();
    assert.equal(await page.locator('.owner-case').count(),Number(mode==='filled'));
    assert.equal(await page.locator('.empty-state').count(),Number(mode==='empty'));
    assert.equal(await page.locator('.notice.error').count(),Number(mode==='failed'));
    assert.equal(await page.getByRole('button').count(),1);
    for(const width of [320,375,390,768,1024,1440]) {
      await page.setViewportSize({width,height:844});
      const header=await page.locator('header').boundingBox();
      const title=await page.getByRole('heading',{name:'Moderation cases',exact:true}).boundingBox();
      assert.ok(header.y+header.height<=title.y);
      assert.ok((await refresh.boundingBox()).height>=44);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
  }
  assert.deepEqual(unexpected,[]);
  console.log('Private panel WebKit fixture passed at six widths');
} finally {
  await browser.close();
}
