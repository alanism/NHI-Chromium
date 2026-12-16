import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const id = 'hmepfaiekicdokaaipajikklkaepjelc';
const linux = process.platform === 'linux';
const wrapper = '/usr/bin/chromium';
const auto = linux && existsSync(wrapper) && readFileSync(wrapper,'utf8').startsWith('#!') &&
  readFileSync(wrapper,'utf8').includes('chromium-flags.conf');

function workspace(t) {
  const home = mkdtempSync(join(tmpdir(),'nhi-install-'));
  t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:4}));
  const source = join(home,'source');
  for (const dir of ['scripts','extension','host']) cpSync(dir,join(source,dir),{recursive:true});
  symlinkSync(resolve('node_modules'),join(source,'node_modules'),'dir');
  const config = join(home,'.config');
  const data = join(home,'.local','share');
  const profile = join(config,'chromium');
  const root = join(data,'nhi-reader','chromium');
  const app = join(root,'app');
  const flags = join(config,'chromium-flags.conf');
  const manifest = join(profile,'NativeMessagingHosts','org.nhi.chromium.json');
  const env = {HOME:home,XDG_CONFIG_HOME:config,XDG_DATA_HOME:data,PATH:process.env.PATH,LANG:'C.UTF-8',
    OPENAI_API_KEY:'sk-offline-environment-example',NHI_AGENTS:'1',NHI_PROFILE:join(config,'nhi-chromium')};
  mkdirSync(profile,{recursive:true});
  const run = (...args) => execFileSync(process.execPath,['scripts/install-extension.mjs',...args],
    {cwd:source,env,encoding:'utf8',stdio:'pipe',timeout:25000});
  return {home,source,config,profile,env,root,app,flags,manifest,run};
}

test('manual setup copies an independent runtime and removes only its own files', {skip:!linux}, t=>{
  const {source,config,root,app,flags,manifest,run}=workspace(t);
  const original = '--load-extension="/unusual path"\n';
  writeFileSync(flags,original);
  const other = join(config,'nhi-chromium','nhi-credentials');
  mkdirSync(other,{recursive:true});
  writeFileSync(join(other,'example'),'separate');
  assert.match(run('--manual'),/Load unpacked/);
  assert.equal(readFileSync(flags,'utf8'),original);
  assert.equal(JSON.parse(readFileSync(manifest)).path,join(app,'native'));
  assert.equal(existsSync(join(app,'extension','start.html')),false);
  assert.match(run('--browser=chrome'),/Load unpacked/);
  assert.ok(existsSync(join(config,'google-chrome','NativeMessagingHosts','org.nhi.chromium.json')));
  for (const file of ['node_modules','extension','host','dist-extension']) rmSync(join(source,file),{recursive:true,force:true});
  assert.match(run('--check'),/host OK/);
  mkdirSync(join(root,'nhi-credentials'),{recursive:true});
  writeFileSync(join(root,'nhi-credentials','example'),'saved');
  run('--uninstall');
  run('--uninstall');
  assert.equal(existsSync(app),false);
  assert.equal(existsSync(manifest),false);
  assert.equal(readFileSync(flags,'utf8'),original);
  assert.equal(readFileSync(join(other,'example'),'utf8'),'separate');
  assert.equal(readFileSync(join(root,'nhi-credentials','example'),'utf8'),'saved');
  assert.match(run('--check','--browser=chrome'),/host OK/);
});

test('installer preserves foreign registrations and rolls back a failed host upgrade', {skip:!linux}, t=>{
  const {run,source,app,manifest}=workspace(t);
  mkdirSync(join(manifest,'..'),{recursive:true});
  const existing = JSON.stringify({path:'/some/other/host'});
  writeFileSync(manifest,existing);
  assert.throws(()=>run('--manual'),/Left unchanged/);
  assert.equal(readFileSync(manifest,'utf8'),existing);
  assert.equal(existsSync(app),false);
  rmSync(manifest);
  run('--manual');
  const before = readFileSync(manifest);
  writeFileSync(join(source,'host','native.mjs'),'process.exit(1)');
  assert.throws(()=>run('--manual'),/status failed/);
  assert.deepEqual(readFileSync(manifest),before);
  assert.match(run('--check'),/host OK/);
});

test('Omarchy starts the extension through its own launcher, with a working native helper and isolated settings',
  {skip:!auto, timeout:60000},async t=>{
    const {home,source,flags,run,env,profile,app} = workspace(t);
    const other = join(home,'other');
    mkdirSync(other);
    writeFileSync(join(other,'manifest.json'),JSON.stringify({name:'Other',manifest_version:3,version:'1'}));
    const original = '# Local defaults\n--no-default-browser-check\n--load-extension='+other+'\n';
    writeFileSync(flags,original);
    assert.match(run(),/Startup configured/);
    const updated=readFileSync(flags,'utf8');
    assert.ok(updated.includes(other+','+join(app,'extension')));
    assert.equal(readFileSync(flags+'.pre-nhi','utf8'),original);
    run();
    assert.equal(readFileSync(flags,'utf8'),updated);
    rmSync(source,{recursive:true,force:true});
    const context=await chromium.launchPersistentContext(profile,{
      executablePath:wrapper,headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--disable-extensions'],env,
      args:['--no-first-run','--disable-background-networking','--ozone-platform=headless','--disable-gpu']
    });
    try {
      const worker = context.serviceWorkers().find(w=>w.url().includes(id)) ||
        await context.waitForEvent('serviceworker',{timeout:10000,predicate:w=>w.url().includes(id)});
      const panel = context.pages()[0];
      await panel.goto(new URL('panel.html',worker.url()).href);
      await panel.waitForSelector('#model:enabled',{timeout:10000});
      const {result} = await panel.evaluate(()=>chrome.runtime.sendMessage({type:'status'}));
      assert.equal(result.agents,false);
      assert.equal(result.providers.length,4);
      assert.equal(result.providers.some(p=>p.configured),false);
      assert.equal(existsSync(env.NHI_PROFILE),false);
      assert.match(await panel.locator('#agent').textContent(),/Off in this browser/);
    } finally { await context.close(); }
    execFileSync(process.execPath,['scripts/install-extension.mjs','--uninstall'],{env});
    assert.equal(readFileSync(flags,'utf8'),original);
    assert.ok(existsSync(join(profile,'Default','Preferences')));
  });
