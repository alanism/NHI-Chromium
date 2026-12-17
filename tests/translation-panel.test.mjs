import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {attachPanel, clickReader, readerNodes} from './panel-driver.mjs';

const story = `<!doctype html><html lang="es"><meta charset="utf-8"><title>El tren de la costa</title>
  <article><h1>El tren de la costa</h1>
  <img src="/cover.jpg" alt="Coast" width="200" height="101">
  <p>La primera salida es a las siete de la mañana. Los viajeros pueden comprar los billetes en la estación.</p>
  <p>Consulta <a href="/mapa?ref=private">el mapa</a> o usa <code>rail_status()</code>.</p>
  <h2>El horario</h2>
  ${Array.from({length:70}, (_,i)=>`<p>Parada ${i+1}. Los pasajeros pueden cambiar de tren en esta estación para continuar su viaje hacia el norte.</p>`).join('')}
  <div contenteditable="true"><p>Unsent draft</p></div><p hidden>Hidden paragraph</p></article>
  <footer>Outside Reader</footer></html>`;

test('Reader translates only the displayed article using Ask AI and restores the source locally', {timeout:20000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'nhi-translation-'));
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  const host = join(dir,'host.mjs'), profile = join(dir,'profile');
  // Use the native bridge and provider parser. Only the provider transport is synthetic.
  await writeFile(host, `#!/usr/bin/env node
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (url !== 'https://api.deepseek.com/responses' || body.text?.format?.name !== 'article_translation')
    throw new Error('Unexpected provider or operation');
  const {segments} = JSON.parse(body.input[0].content);
  if (segments.some(item=>item.text.includes('Fallo 70.'))) return new Response('',{status:429});
  if (segments.some(item=>item.text.includes('Lento 1.'))) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 1800);
      options.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(options.signal.reason);
      }, {once:true});
    });
  }
  const translations = segments.map(({id,text}) => ({id,text:text
    .replace('El tren de la costa','The coastal train')
    .replace('El horario','Timetable')
    .replace('Consulta','Check').replace('el mapa','the map').replace('o usa','or use')
    .replace(/^La primera salida.*/, 'Departure at seven. <b>literal</b>')
    .replace(/^Parada (\\d+)\\..*/, 'Stop $1. Change here for the northbound train.')}));
  return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({translations})}]}]});
};
await import(${JSON.stringify(pathToFileURL(resolve('host/native.mjs')).href)});
`, {mode:0o700});
  execFileSync(process.execPath,['scripts/register.mjs',profile,host]);
  context = await chromium.launchPersistentContext(profile, {
    executablePath:'/usr/lib/chromium/chromium',headless:true,chromiumSandbox:true,viewport:null,
    ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',DEEPSEEK_API_KEY:'sk-offline-translation'},
    args:['--ozone-platform=headless','--disable-gpu','--window-size=1320,900','--force-device-scale-factor=1',
      '--disable-background-networking','--no-first-run','--load-extension='+resolve('dist')]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  await worker.evaluate(async () => {
    await chrome.storage.local.set({askProvider:'deepseek',highlightProvider:'anthropic',readerSettings:{decisions:false}});
    globalThis.batches = [];
    chrome.runtime.onMessage.addListener(message => {
      if (message.type === 'translate') globalThis.batches.push(message);
    });
  });
  const page = context.pages()[0];
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
  let imageRequests = 0;
  await page.route('**/*',route=>{
    if (route.request().url().endsWith('/cover.jpg')) imageRequests++;
    if (!route.request().isNavigationRequest()) return route.abort();
    const path = new URL(route.request().url()).pathname;
    const body = path === '/error' ? story.replace('Parada 70.','Fallo 70.') :
      path === '/slow' ? story.replace('Parada 1.','Lento 1.') :
      path === '/preview' ? story.replace('<h2>', '<section class="paywall">Subscribe to keep reading</section><h2>') :
      story;
    return route.fulfill({contentType:'text/html',body});
  });
  const send = type=>worker.evaluate(async type => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    return chrome.tabs.sendMessage(tab.id,{type,enabled:true},{frameId:0});
  },type);
  async function open(path) {
    await page.goto('https://rail.test/'+path);
    // The comment editor suppresses automatic Reader. Open it as a user would.
    await send('reader');
    await page.waitForSelector('#nhi-reader',{timeout:5000});
  }
  await open('story?token=private');
  async function readerHTML() {
    const {nodeId} = (await readerNodes(cdp)).find(node=>node.attrs.class === 'paper');
    return (await cdp.send('DOM.getOuterHTML',{nodeId})).outerHTML;
  }
  assert.match(await readerHTML(),/Translate to English/);
  const original = await page.locator('article').innerHTML();
  // A highlight and note belong to their language's exact text offsets.
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    const {docId,url} = await chrome.tabs.sendMessage(tab.id,{type:'status'});
    const action = (action,fields) => chrome.tabs.sendMessage(tab.id,{type:'article',action,docId,url,...fields});
    const {article} = await action('snapshot',{requestId:'fixture'});
    const quote = 'La primera salida es a las siete de la mañana.';
    await action('apply',{requestId:'fixture',text:article.text,items:[{kind:'data',text:quote}]});
    await action('annotate',{text:article.text,items:[{kind:'insight',quote,note:'Source note only'}]});
  });
  assert.match(await readerHTML(),/data-nhi-mark/);
  assert.match(await readerHTML(),/Source note only/);
  for (let i=0;i<40 && imageRequests<2;i++) await delay(30);
  assert.equal(imageRequests,2,'fixture has one original and one Reader image');
  await clickReader(page,cdp,'translate');
  const {run} = await attachPanel(context,page);
  async function until(expression) {
    for (let i=0;i<80;i++) {
      if (await run(expression)) return;
      await delay(60);
    }
    assert.fail(expression+' timed out. '+await run('document.body.innerText'));
  }
  await until('document.querySelector("#translate:enabled")?.textContent.includes("Show original text")');
  const translated = await readerHTML();
  assert.match(translated,/<article[^>]*lang="en"/);
  assert.match(translated,/<h1>The coastal train<\/h1>/);
  assert.match(translated,/<h2>Timetable<\/h2>/);
  assert.match(translated,/Departure at seven\. &lt;b&gt;literal&lt;\/b&gt;/);
  assert.match(translated,/Check <a href="https:\/\/rail\.test\/mapa\?ref=private">the map<\/a> or use <code>rail_status\(\)<\/code>/);
  assert.match(translated,/Stop 70\. Change here/);
  assert.doesNotMatch(translated,/Parada 70|<b>literal|data-nhi-mark|Source note only/);
  assert.equal(await page.locator('article').innerHTML(),original);
  const capture = await send('capture');
  assert.match(capture.text,/Stop 70\. Change here/);
  assert.doesNotMatch(capture.text,/Unsent draft|Outside Reader|Parada 70/);
  const batches = await worker.evaluate(()=>globalThis.batches);
  assert.ok(batches.length > 1);
  for (const batch of batches) {
    assert.deepEqual(Object.keys(batch).sort(),['id','provider','segments','type']);
    assert.equal(batch.provider,'deepseek');
    assert.ok(batch.segments.length <= 64 && batch.segments.join('').length <= 6000);
    assert.doesNotMatch(batch.segments.join(' '),/rail\.test|private|rail_status|Unsent draft|Hidden paragraph|Outside Reader|Highlighter|Source note only/);
  }
  await run('document.querySelector("#export").click()');
  await until('document.querySelector("#formats").matches(":popover-open")');
  await run('document.querySelector("[data-export=md]").click()');
  const file = join(dir,'NHI-The-coastal-train.md');
  let markdown;
  for (let i=0;i<70 && !markdown;i++) {
    markdown = await readFile(file,'utf8').catch(()=>null);
    if (!markdown) await delay(60);
  }
  assert.match(markdown,/Stop 70\. Change here/);
  assert.match(markdown,/AI translation/);
  assert.doesNotMatch(markdown,/Parada 70|Unsent draft/);
  await run('document.querySelector("#translate").click()');
  await until('document.querySelector("#translate:enabled")?.textContent.includes("Show English")');
  const restored = await readerHTML();
  assert.match(restored,/<h1>El tren de la costa<\/h1>/);
  assert.match(restored,/Parada 70/);
  assert.match(restored,/data-nhi-mark/);
  assert.match(restored,/Source note only/);
  assert.doesNotMatch(restored,/The coastal train|Stop 70/);
  await run('document.querySelector("#translate").click()');
  await until('document.querySelector("#translate:enabled")?.textContent.includes("Show original text")');
  assert.match(await readerHTML(),/Stop 70\. Change here/);
  assert.equal(await worker.evaluate(()=>globalThis.batches.length),batches.length);
  assert.equal(imageRequests,2,'switching languages must not request images again');

  // A later batch fails on a fresh page. No stale or partial translation should appear.
  await open('error');
  await until('document.querySelector("#translate:enabled")?.textContent.includes("Translate to English")');
  await run('document.querySelector("#translate").click()');
  await until('document.querySelector("#error").textContent.includes("rate or usage limit")');
  const failed = await readerHTML();
  assert.match(failed,/Parada 1\./);
  assert.match(failed,/Fallo 70\./);
  assert.doesNotMatch(failed,/The coastal train|Stop 1\./);

  // Stop before a second batch is sent. A later navigation must not receive
  // any pending results, even when the two pages share the same headline.
  await open('slow');
  await until('document.querySelector("#translate:enabled")?.checkVisibility()');
  const count = () => worker.evaluate(()=>globalThis.batches.length);
  const before = await count();
  for (let attempt=1;attempt<=2;attempt++) {
    await run('document.querySelector("#translate").click()');
    await until('document.querySelector("#translate").textContent.includes("Stop translation")');
    for (let i=0;i<60 && await count() < before+attempt;i++) await delay(30);
    assert.equal(await count(),before+attempt);
    if (attempt === 1) {
      await run('document.querySelector("#translate").click()');
      await until('document.querySelector("#translate:enabled")?.textContent.includes("Translate to English")');
      assert.match(await readerHTML(),/Lento 1\./);
    }
  }
  await open('preview');
  await until('document.querySelector("#reader").ariaPressed === "true" && document.querySelector("#reader").textContent === "Read preview"');
  await run('document.querySelector("#translate").click()');
  await until('document.querySelector("#translate:enabled")?.textContent.includes("Show original text")');
  assert.match(await readerHTML(),/Public preview/);
  assert.doesNotMatch(await readerHTML(),/Parada 70|Stop 70/);
  assert.equal(await count(),before+3);
  const last = await worker.evaluate(()=>globalThis.batches.at(-1).segments.join(' '));
  assert.match(last,/La primera salida/);
  assert.doesNotMatch(last,/Subscribe|Parada|Lento|Unsent draft/);
});
