import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

test('Global Privacy Control adds one opt-in header on navigation and subrequests without changing session cookies',
  {timeout:25000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'nhi-gpc-'));
  let context;
  const requests = new Map();
  const server = createServer((req,res)=>{
    requests.set(req.url,{gpc:req.headers['sec-gpc'],cookie:req.headers.cookie});
    const headers = {'Content-Type':'text/html','Cache-Control':'no-store'};
    if (req.url === '/sign-in') headers['Set-Cookie'] = 'session=signed; HttpOnly; Path=/; SameSite=Lax';
    res.writeHead(200,headers);
    res.end('<title>GPC test</title>');
  });
  t.after(async()=>{
    await context?.close();
    server.close();
    server.closeAllConnections();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  context = await chromium.launchPersistentContext(join(dir,'profile'),{
    executablePath:'/usr/lib/chromium/chromium',headless:true,chromiumSandbox:true,
    env:{HOME:dir,PATH:process.env.PATH,LANG:'C.UTF-8'},
    ignoreDefaultArgs:['--disable-extensions'],
    args:['--ozone-platform=headless','--disable-gpu','--no-first-run','--disable-background-networking',
      '--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1','--load-extension='+resolve('dist')],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  const active = () => worker.evaluate(async()=>(await chrome.declarativeNetRequest.getEnabledRulesets()).sort());
  const baseline = await active();
  assert.ok(baseline.includes('ads') && baseline.includes('privacy') && !baseline.includes('gpc'));
  const page = context.pages()[0];
  async function verify(path,gpc,cookie) {
    await page.goto(origin+path,{timeout:5000});
    await page.evaluate(async path=>{ await fetch(path+'/data'); },path);
    assert.deepEqual(requests.get(path),{gpc,cookie});
    assert.deepEqual(requests.get(path+'/data'),{gpc,cookie});
  }
  await verify('/initial',undefined,undefined);

  // Simulate extension upgrades with stored preferences and the manifest defaults.
  // Run the same restoration function used by the installed service worker.
  const settings = await context.newPage();
  await settings.goto(new URL('panel.html',worker.url()).href);
  const restore = on=>settings.evaluate(async on=>{
    const {restorePrivacy} = await import('./privacy.js');
    await chrome.storage.local.set({gpc:on});
    await restorePrivacy();
  },on);
  await restore(true);
  assert.deepEqual(await active(),[...baseline,'gpc'].sort());
  await verify('/enabled','1',undefined);
  await page.goto(origin+'/sign-in',{timeout:5000});
  await verify('/account','1','session=signed');
  await restore(false);
  assert.deepEqual(await active(),baseline);
  await verify('/disabled',undefined,'session=signed');
});
