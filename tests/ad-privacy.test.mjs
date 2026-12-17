import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const shop = 'shop.publisher.test', essential = 'cdn.essential.test';
const tracker = 'analytics.tiktok.com', tags = 'www.googletagmanager.com';
const hosts = [shop, essential, tracker, tags];
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');

test('Chromium blocks trackers and strips tracking cookies while preserving sign-in and essential requests',
  {timeout:25000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'nhi-ad-privacy-'));
  const env = {HOME:dir,PATH:process.env.PATH,LANG:'C.UTF-8'};
  let browser, server;
  t.after(async () => {
    await browser?.close();
    server?.close();
    server?.closeAllConnections();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });

  // Trust only this disposable certificate. All fixture names resolve to
  // loopback, all other lookups fail, and no Playwright route intercepts DNR.
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
    '-nodes','-days','1','-subj','/CN='+shop,'-addext','subjectAltName='+hosts.map(h=>'DNS:'+h).join(','),
    '-keyout','key.pem','-out','cert.pem'],{cwd:dir,env,stdio:'ignore'});
  const cert = await readFile(join(dir,'cert.pem'));
  const spki = createPublicKey(cert).export({type:'spki',format:'der'});
  const pin = createHash('sha256').update(spki).digest('base64');
  const hits = new Map();
  server = createServer({cert,key:await readFile(join(dir,'key.pem'))},(req,res)=>{
    const host = req.headers.host.split(':')[0];
    const phase = /^\/(seed|control|protected|probe)\.gif$/.exec(req.url)?.[1];
    if (!hosts.includes(host) || !phase && req.url !== '/sign-in') {
      res.writeHead(404).end();
      return;
    }
    const headers = {'Cache-Control':'no-store'};
    if (!phase) {
      res.writeHead(200,{...headers,'Content-Type':'text/html',
        'Set-Cookie':'session=signed; Path=/; Secure; HttpOnly; SameSite=Lax'});
      res.end('<title>Local shop</title><p>Signed in</p>');
      return;
    }
    hits.set(host,req.headers.cookie || '');
    // Partitioned cookies keep this comparison meaningful even if Chromium
    // independently refuses ordinary cross-site cookies.
    const cookie = host === shop ? 'session='+phase+'; SameSite=Lax' : 'test='+phase+'; SameSite=None; Partitioned';
    res.writeHead(200,{...headers,'Content-Type':'image/gif','Set-Cookie':cookie+'; Secure; HttpOnly; Path=/'});
    res.end(gif);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port;
  const rules = [...hosts.map(h=>'MAP '+h+' 127.0.0.1'),'MAP * ~NOTFOUND'].join(',');
  browser = await chromium.launchPersistentContext(join(dir,'profile'),{
    executablePath:'/usr/lib/chromium/chromium',headless:true,chromiumSandbox:true,env,
    ignoreDefaultArgs:['--disable-extensions'],
    args:['--ozone-platform=headless','--disable-gpu','--no-first-run','--disable-background-networking',
      '--no-proxy-server','--disable-quic','--host-resolver-rules='+rules,
      '--ignore-certificate-errors-spki-list='+pin,'--load-extension='+resolve('dist')],
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker',{timeout:7000});
  const enabled = await worker.evaluate(()=>chrome.declarativeNetRequest.getEnabledRulesets());
  for (const name of ['ads','privacy']) assert.ok(enabled.includes(name),name+' enabled by default');
  const toggle = on=>worker.evaluate(on=>chrome.declarativeNetRequest.updateEnabledRulesets(
    on ? {enableRulesetIds:['privacy']} : {disableRulesetIds:['privacy']}),on);

  // Chromium's unpacked-extension simulator checks URL matching without
  // making a connection. Hold request type and initiator fixed across paths.
  const match = (url,type='image',initiator='https://shop.publisher.test')=>worker.evaluate(async req=>{
    const result = await chrome.declarativeNetRequest.testMatchOutcome(req);
    return result.matchedRules.filter(r=>r.rulesetId==='privacy').map(r=>r.ruleId);
  },{url,type,initiator});
  assert.deepEqual(await match('https://www.facebook.com/tr/?id=123'),[102]);
  assert.deepEqual(await match('https://www.facebook.com/login'),[]);
  assert.deepEqual(await match('https://connect.facebook.net/en_US/fbevents.js','script'),[103]);
  assert.deepEqual(await match('https://connect.facebook.net/en_US/sdk.js','script'),[]);
  assert.deepEqual(await match('https://www.google.com/pagead/conversion/123'),[104]);
  assert.deepEqual(await match('https://accounts.google.com/signin','sub_frame'),[]);
  assert.deepEqual(await match('https://js.stripe.com/v3/','script'),[]);
  assert.deepEqual(await match('https://analytics.tiktok.com/','main_frame'),[]);
  assert.deepEqual(await match('https://analytics.tiktok.com/','script','https://www.tiktok.com'),[]);
  assert.deepEqual(await match('https://www.googletagmanager.com/','main_frame'),[]);

  const page = browser.pages()[0];
  await page.goto('https://'+shop+':'+port+'/sign-in',{timeout:5000});
  async function load(phase) {
    hits.clear();
    const images = await page.evaluate(({hosts,phase,port})=>Promise.all(hosts.map(host=>new Promise(done=>{
      const image = new Image();
      image.onload = ()=>done(true);
      image.onerror = ()=>done(false);
      image.src = 'https://'+host+':'+port+'/'+phase+'.gif';
    }))),{hosts,phase,port});
    assert.deepEqual(images,hosts.map(h=>h!==tracker || phase!=='protected'),phase+' image loads');
    return hosts.map(h=>hits.get(h));
  }
  // First prove the browser accepts and sends all four cookies. Then check
  // the wire with protection enabled and probe what the browser stored.
  await toggle(false);
  assert.deepEqual(await load('seed'),['session=signed','','','']);
  assert.deepEqual(await load('control'),['session=seed','test=seed','test=seed','test=seed']);
  await toggle(true);
  assert.deepEqual(await load('protected'),['session=control','test=control',undefined,'']);
  await toggle(false);
  assert.deepEqual(await load('probe'),['session=protected','test=protected','test=control','test=control']);
});
