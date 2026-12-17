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
const tracker = 'analytics.tiktok.com', basic = 'ads.doubleclick.net';
const tags = ['cdn.amplitude.com','cdn.mxpnl.com','cdn.segment.com',
  'static.cloudflareinsights.com','static.hotjar.com','www.googletagmanager.com'];
const hosts = [shop, essential, tracker, ...tags, basic];
const imageHosts = [shop, essential, tracker, 'www.googletagmanager.com'];
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');

test('Chromium blocks tracker scripts and cookies while preserving sign-in and essential requests',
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
    const phase = /^\/(seed|control|protected|probe)\.(?:gif|js)$/.exec(req.url)?.[1];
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
    if (req.url.endsWith('.js')) {
      res.writeHead(200,{...headers,'Content-Type':'application/javascript'});
      res.end('window.loadedScripts.push(new URL(document.currentScript.src).hostname);');
      return;
    }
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
  const brokers = JSON.parse(await readFile('extension/privacy.json','utf8')).find(r=>r.id===106).condition.requestDomains;
  assert.ok(brokers.includes('id5-sync.com'));
  for (const broker of brokers) {
    const url = 'https://sync.'+broker+'/pixel';
    for (const initiator of ['https://publisher.test/story','https://account.publisher.test/profile','https://publisher.test/subscribe']) {
      assert.deepEqual(await match(url,'image',initiator),[106],broker+' third-party pixel');
      assert.deepEqual(await match(url,'xmlhttprequest',initiator),[106],broker+' third-party data');
    }
    assert.deepEqual(await match(url,'main_frame'),[],broker+' direct navigation');
  }
  for (const host of tags) {
    const url = 'https://'+host+'/loader.js';
    for (const type of ['script','image','xmlhttprequest']) {
      assert.deepEqual(await match(url,type),[105],host+' '+type);
    }
    assert.deepEqual(await match(url,'main_frame'),[],host+' navigation');
    assert.deepEqual(await match(url,'script','https://'+host),[],host+' same site');
  }

  const page = browser.pages()[0];
  await page.goto('https://'+shop+':'+port+'/sign-in',{timeout:5000});
  async function load(phase) {
    hits.clear();
    const images = await page.evaluate(({hosts,phase,port})=>Promise.all(hosts.map(host=>new Promise(done=>{
      const image = new Image();
      image.onload = ()=>done(true);
      image.onerror = ()=>done(false);
      image.src = 'https://'+host+':'+port+'/'+phase+'.gif';
    }))),{hosts:imageHosts,phase,port});
    assert.deepEqual(images,imageHosts.map(h=>phase!=='protected' || h===shop || h===essential),phase+' image loads');
    return imageHosts.map(h=>hits.get(h));
  }
  async function scripts(phase) {
    hits.clear();
    const {loads,executed} = await page.evaluate(async ({hosts,phase,port})=>{
      window.loadedScripts = [];
      const loads = await Promise.all(hosts.map(host=>new Promise(done=>{
        const script = document.createElement('script');
        script.onload = ()=>done(true);
        script.onerror = ()=>done(false);
        script.src = 'https://'+host+':'+port+'/'+phase+'.js';
        document.head.append(script);
      })));
      return {loads,executed:window.loadedScripts.sort()};
    },{hosts,phase,port});
    // The base ruleset still blocks DoubleClick when extra privacy is off.
    const allowed = (phase==='protected' ? [shop,essential] : hosts.filter(h=>h!==basic)).sort();
    assert.deepEqual(loads,hosts.map(h=>allowed.includes(h)),phase+' script loads');
    assert.deepEqual(executed,allowed,phase+' scripts executed');
    assert.deepEqual([...hits.keys()].sort(),allowed,phase+' script requests reaching the server');
  }
  // First prove the browser accepts and sends all four cookies. Then check
  // the wire with protection enabled and probe what the browser stored.
  await toggle(false);
  assert.deepEqual(await load('seed'),['session=signed','','','']);
  assert.deepEqual(await load('control'),['session=seed','test=seed','test=seed','test=seed']);
  await scripts('control');
  await toggle(true);
  assert.deepEqual(await load('protected'),['session=control','test=control',undefined,undefined]);
  await scripts('protected');
  await toggle(false);
  assert.deepEqual(await load('probe'),['session=protected','test=protected','test=control','test=control']);
  await scripts('probe');
});
