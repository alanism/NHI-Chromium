import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

function supportsUserCredentials() {
  const probe = (action, input) => spawnSync('/usr/bin/systemd-creds',
    ['--user','--no-ask-password','--name=nhi-test',
      action === 'encrypt' ? '--with-key=auto' : '--refuse-null',action,'-','-'],
    {input, timeout:8000, env:{LANG:'C'}});
  const encrypted = probe('encrypt','probe');
  return encrypted.status === 0 && probe('decrypt',encrypted.stdout).stdout?.toString() === 'probe';
}

test('Settings restores an encrypted API key after restarting Chromium and forgets it permanently',
  {timeout:60000}, async t => {
  if (!supportsUserCredentials()) return t.skip('User-scoped systemd credentials unavailable');
  const dir = await mkdtemp(join(tmpdir(),'nhi-restart-'));
  const profile = join(dir,'profile');
  const host = join(dir,'host.mjs');
  const key = 'sk-offline-restart-test';
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });

  // Exercise real user-scoped encryption. Only the provider network call is stubbed.
  await writeFile(host, `#!/usr/bin/env node
globalThis.fetch = async (url, {headers}) => {
  if (url !== 'https://api.openai.com/v1/responses' || headers.Authorization !== 'Bearer ${key}')
    throw new Error('Unexpected endpoint or credential');
  return Response.json({output:[{content:[{type:'output_text',text:'Restored'}]}]});
};
await import(${JSON.stringify(pathToFileURL(resolve('host/native.mjs')).href)});
`,{mode:0o700});
  execFileSync(process.execPath, ['scripts/register.mjs',profile,host]);

  const provider = '[data-key-provider=openai]';
  async function settings() {
    await context?.close();
    context = await chromium.launchPersistentContext(profile, {
      executablePath:'/usr/lib/chromium/chromium', headless:true, chromiumSandbox:true,
      ignoreDefaultArgs:['--disable-extensions'],
      env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',NHI_PROFILE:profile},
      args:['--ozone-platform=headless','--disable-gpu','--disable-background-networking',
        '--no-first-run','--load-extension='+resolve('dist')],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
    const page = context.pages()[0];
    page.setDefaultTimeout(10000);
    await page.goto(new URL('panel.html',worker.url()).href);
    await page.waitForSelector('#model:enabled');
    await page.click('[data-view=settings]');
    await page.waitForSelector(provider+':enabled');
    return page;
  }

  async function check(page, saved) {
    const {reply, storage} = await page.evaluate(async () => ({
      reply:await chrome.runtime.sendMessage({type:'status'}),
      storage:await Promise.all(['local','sync','session'].map(area=>chrome.storage[area].get(null))),
    }));
    assert.ok(!JSON.stringify({reply,storage}).includes(key));
    const entry = reply.result.providers.find(p=>p.id==='openai');
    assert.equal(entry.savedKey,saved);
    assert.equal(entry.configured,saved);
    assert.equal(entry.sessionKey,false);
    assert.equal(await page.inputValue('#key'),'');
    assert.equal(await page.locator(provider+'.configured').count(),Number(saved));
  }

  const first = await settings();
  await first.click(provider);
  assert.ok(await first.isChecked('#remember-key'));
  await first.fill('#key',key);
  await first.click('#key-form .primary');
  await first.waitForSelector(provider+'.configured:enabled');
  await check(first,true);
  const file = join(profile,'nhi-credentials','keys.cred');
  assert.equal((await stat(join(profile,'nhi-credentials'))).mode & 0o777,0o700);
  assert.equal((await stat(file)).mode & 0o777,0o600);
  const sealed = await readFile(file);
  assert.ok(!sealed.includes(key));

  // A one-session override must not overwrite or remove the saved key.
  await first.click(provider);
  await first.uncheck('#remember-key');
  await first.fill('#key','sk-offline-for-this-session');
  await first.click('#key-form .primary');
  await first.waitForSelector('#key-form',{state:'hidden'});
  assert.match(await first.innerText(provider),/This session/);
  assert.ok(sealed.equals(await readFile(file)));

  const second = await settings();
  await second.click(provider);
  await check(second,true);
  const duplicate = await second.evaluate(key=>chrome.runtime.sendMessage({
    type:'configure',provider:'deepseek',storage:'device',key,
  }),key);
  assert.match(duplicate.error,/valid DeepSeek/);
  assert.ok(sealed.equals(await readFile(file)));
  const answer = await second.evaluate(()=>chrome.runtime.sendMessage({
    type:'ask',provider:'openai',prompt:'Summarize.',
    page:{url:'https://example.test/',title:'Test',text:'Offline test.'},
  }));
  assert.equal(answer.result,'Restored');
  await second.click('#forget');
  await second.waitForSelector(provider+':not(.configured):enabled');
  await check(second,false);
  await assert.rejects(stat(file),{code:'ENOENT'});
  await check(await settings(),false);
});
