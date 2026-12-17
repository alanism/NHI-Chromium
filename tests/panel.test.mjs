import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { attachPanel, readerNodes, clickReader } from './panel-driver.mjs';

const article = `<!DOCTYPE html><meta charset="utf-8"><title>River notes</title>
  <article><h1>River notes</h1>
  <p>Maya <em>Tran</em> mapped the new channel on Tuesday. “The banks tell the story.” She counted 37 seedlings along a forgotten bend.</p>
  <h2>Across the floodplain</h2>
  <p>${'The river moves across the floodplain and leaves a line of sand where water once flowed. '.repeat(70)}</p>
  <p>A reckless handout to wealthy landowners would damage the wetland, the editorial argued.</p></article>
  <input value="private" type="text"><div hidden>hidden text</div>
  <div class="ad-slot">an advertisement</div><footer>Outside the article at the very end.</footer>`;

test('native side panel uses the current document, fonts and UCC settings with offline AI transports', {timeout:35000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'nhi-panel-'));
  const path = join(dir,'host.mjs');
  // Use the real host and framing. Stub only its outbound fetch, with no real key.
  await writeFile(path, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (url === 'https://api.openai.com/v1/decisions' && options.headers.Authorization === 'Bearer sk-offline') {
    const probability = body.input[0].content[0].data.byline ? 0.97 : 0.89999;
    return Response.json({answers:[{type:'predicate',name:'article',probability}]});
  }
  const anthropic = url === 'https://api.anthropic.com/v1/messages';
  const meta = url === 'https://api.meta.ai/v1/responses';
  const deepseek = url === 'https://api.deepseek.com/responses';
  const valid = anthropic ? options.headers['x-api-key'] === 'sk-ant-offline'
    : meta ? options.headers.Authorization === 'Bearer LLM_123_offline'
    : deepseek ? options.headers.Authorization === 'Bearer sk-deepseek-offline'
    : url === 'https://api.openai.com/v1/responses' && options.headers.Authorization === 'Bearer sk-offline';
  if (!valid || options.method !== 'POST') throw new Error('Wrong endpoint, method or key');
  if (body.text?.format?.name === 'coverage_brief') {
    if (/nurses who cross|Beyond the access boundary|private=|daily.test/.test(options.body)) throw new Error('Unexpected source data');
    const points = [{text:'Both outlets report that Friday departures will run until midnight.',sources:[1,2]}];
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({points})}]}]});
  }
  appendFileSync(${JSON.stringify(join(dir,'requests'))},options.body+'\\n');
  if (anthropic) return Response.json({stop_reason:'end_turn', content:[{type:'text',text:'Claude isolated answer.'}]});
  if (body.text?.format?.name === 'article_highlights') {
    const highlights = meta ? [
      {kind:'when',text:'Tuesday',reason:'The survey date.'},
      {kind:'where',text:'forgotten bend',reason:'The survey location.'},
      {kind:'what',text:'An invented event',reason:'Absent from the source.'},
    ] : [
      {kind:'who',text:'Maya Tran',reason:'Surveyor'},
      {kind:'quote',text:'“The banks tell the story.”',reason:'The central image.'},
      {kind:'data',text:'37 seedlings',reason:'The sample size.'},
      {kind:'where',text:'An invented place',reason:'Must not make it through.'},
      {kind:'left_economic',text:'reckless handout to wealthy landowners',reason:'Loaded language about subsidies.'},
    ];
    return Response.json({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({highlights})}]}]});
  }
  const text = deepseek ? 'DeepSeek isolated answer.' : meta ? 'Ember isolated answer.' : 'A test answer <b>in plain text</b>.';
  if (body.text?.format?.name === 'article_analysis') {
    const notes = [
      {kind:'insight',quote:'Maya Tran mapped the new channel',note:'First evidence of change'},
      {kind:'economic',quote:'reckless handout to wealthy landowners',note:'Frames subsidies as waste'},
      {kind:'insight',quote:'Outside the article at the very end.',note:'Exclude the page footer'},
    ];
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({answer:text,notes})}]}]});
  }
  return Response.json({output:[{content:[{type:'output_text',text}]}]});
};
await import(${JSON.stringify(pathToFileURL(resolve('host/native.mjs')).href)});
`,{mode:0o700});
  const profile = join(dir,'profile');
  execFileSync(process.execPath,['scripts/register.mjs',profile,path]);
  execFileSync(process.execPath,['scripts/pin-reader.mjs',profile]);
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  context = await chromium.launchPersistentContext(profile, {
    executablePath:'/usr/lib/chromium/chromium', headless:true, chromiumSandbox:true, viewport:null,
    ignoreDefaultArgs:['--disable-extensions'],env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8'},
    args:['--ozone-platform=headless','--disable-gpu','--force-device-scale-factor=1',
      '--window-size=1320,900','--disable-background-networking','--no-first-run','--load-extension='+resolve('dist')]
  });
  const errors=[];
  context.on('weberror',event=>errors.push(event.error().message));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  assert.match(worker.url(),/^chrome-extension:\/\/hmepfaiekicdokaaipajikklkaepjelc\//);
  const page = context.pages()[0];
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
  page.setDefaultTimeout(5000);
  await page.route('https://fieldnotes.test/**',r=>r.fulfill({contentType:'text/html',body:article}));
  await page.goto('https://fieldnotes.test/story?session=redacted');
  await page.waitForSelector('#nhi-reader');
  await page.waitForFunction(()=>[...document.fonts].some(f=>f.family==='NHI-sans' && f.status==='loaded'));
  // The old combined choice cannot override either new task default.
  await worker.evaluate(()=>chrome.storage.local.set({provider:'meta-ember'}));
  await clickReader(page,cdp,'ask');
  const {run,log} = await attachPanel(context,page);
  async function until(expression) {
    for (let i=0; i<60; i++) {
      if (await run(expression)) return;
      await delay(60);
    }
    assert.fail(expression+' timed out. Panel text '+await run('document.body.innerText'));
  }
  const click = selector => run(`document.querySelector('${selector}').click()`);
  async function download(format, slug) {
    await click('#export');
    await until('document.querySelector("#formats").matches(":popover-open")');
    await click('[data-export='+format+']');
    const file = join(dir, 'NHI-' + slug + '.' + format);
    for (let i = 0; i < 70; i++) {
      const downloaded = await readFile(file,'utf8').catch(()=>null);
      if (downloaded) return downloaded;
      await delay(60);
    }
    assert.fail('File did not download. ' + await run('document.body.innerText'));
  }
  const set = (selector,value) => run(`{
    const control = document.querySelector('${selector}');
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('change'));
    control.dispatchEvent(new Event('input'));
  }`);
  const sentRequests = async () => (await readFile(join(dir,'requests'),'utf8')).trim().split('\n').map(s=>JSON.parse(s));
  async function checkModels(ask,highlight,evaluate = run) {
    assert.deepEqual(await evaluate(`['ask-provider','model','highlight-provider'].map(id=>document.getElementById(id).value)`),
      [ask,ask,highlight]);
  }
  async function saveKey(provider,key,{manual=false} = {}) {
    await until('document.querySelector("#key").checkVisibility() && !document.querySelector("#ask-provider").disabled');
    assert.equal(await run('document.querySelector("[data-key-provider][aria-expanded=true]").dataset.keyProvider'),provider);
    assert.equal(await run('document.querySelector("#forget").hidden'),true);
    assert.equal(await run('document.querySelector("#key").value'),'');
    await set('#key',key);
    await run('document.querySelector("#key-form").requestSubmit()');
    await until('document.querySelector("#key-form").hidden && !document.querySelector("#model").disabled');
    assert.equal(await run('document.querySelector("#settings").hidden'), !manual);
  }
  await until('document.querySelector("#title")?.textContent === "River notes"');
  const reason = text => until(`document.querySelector("#hint[role=status]").textContent === ${JSON.stringify(text)}`);
  await reason('On-device check · Article detected');
  assert.equal(await worker.evaluate(async()=> (await chrome.sidePanel.getLayout()).side),'right');
  assert.equal(await worker.evaluate(async()=> (await chrome.action.getUserSettings()).isOnToolbar),true);
  await click('[data-view=settings]');
  await until('!!document.querySelector("#extra-privacy:enabled:checked")');
  const rules = () => worker.evaluate(async ()=>(await chrome.declarativeNetRequest.getEnabledRulesets()).sort());
  await click('#extra-privacy');
  await until('!!document.querySelector("#extra-privacy:enabled:not(:checked)")');
  assert.deepEqual(await rules(),['ads']);
  assert.equal(await worker.evaluate(async()=>(await chrome.storage.local.get("extraPrivacy")).extraPrivacy),false);
  await click('#extra-privacy');
  await until('!!document.querySelector("#extra-privacy:enabled:checked")');
  assert.deepEqual(await rules(),['ads','privacy']);
  await until('!!document.querySelector("#gpc:enabled:not(:checked)")');
  await click('#gpc');
  await until('!!document.querySelector("#gpc:enabled:checked")');
  assert.deepEqual(await rules(),['ads','gpc','privacy']);
  await click('#gpc');
  await until('!!document.querySelector("#gpc:enabled:not(:checked)")');
  assert.deepEqual(await rules(),['ads','privacy']);
  await click('[data-view=ask]');
  const toggleTitle = () => worker.evaluate(async () => chrome.action.getTitle({tabId:(await chrome.tabs.query({active:true}))[0].id}));
  assert.match(await toggleTitle(),/AI Reader · Switch to Original/);
  await click('[data-view=fonts]');
  await click('[data-font=serif]');
  await page.waitForFunction(()=>[...document.fonts].some(f=>f.family==='NHI-serif' && f.status==='loaded'));
  const local = await run('document.querySelector("[data-font^=local-]")?.dataset.font');
  if (local) {
    await click('[data-font='+local+']');
    await page.waitForFunction(id=>[...document.fonts].some(f=>f.family==='NHI-'+id && f.status==='loaded'),local);
  }
  await click('#reset');
  await click('[data-view=ask]');
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await until('document.querySelector("#reader").ariaPressed === "false"');
  await reason('You chose Original');
  assert.match(await toggleTitle(),/Original · Switch to AI Reader/);
  await click('#reader');
  await page.waitForSelector('#nhi-reader');
  await reason('You chose AI Reader');
  await set('#lens','journalist');
  await set('#focus','Executive');
  await click('#depth button:last-child');
  await click('#analyze');
  await until('!document.querySelector("#settings").hidden');
  await until('!document.querySelector("#ask-provider").disabled');
  const choices = [
    ['openai','OpenAI · GPT-6.2 Sol'],
    ['anthropic','Anthropic · Claude Sonnet 5.5'],
    ['meta-ember','Meta · Muse Ember 1.1'],
    ['deepseek','DeepSeek · V4.1 Flash'],
  ];
  for (const select of ['#ask-provider','#highlight-provider','#model']) {
    const options = await run(`[...document.querySelector("${select}").options].map(o => [o.value,o.textContent,o.disabled])`);
    assert.deepEqual(options,choices.map(([id,label])=>[id,label,false]));
  }
  await checkModels('openai','deepseek');
  await saveKey('openai','sk-offline');
  assert.equal(await page.evaluate(()=>[...document.fonts].some(f=>f.family==='NHI-handwriting')),false);
  await click('#analyze');
  await until('document.querySelector(".answer")?.textContent.includes("A test answer")');
  await page.waitForFunction(()=>[...document.fonts].some(f=>f.family==='NHI-handwriting' && f.status==='loaded'));
  assert.equal(await run('document.querySelector(".answer b")'), null);
  const notes = async () => (await readerNodes(cdp)).filter(node=>node.attrs['data-nhi-note']);
  const citations = async () => (await readerNodes(cdp)).filter(node=>node.attrs['data-nhi-cite'])
    .map(node=>node.attrs['data-nhi-cite']);
  // Maya's name crosses an emphasis tag. All three pieces and the later
  // framing citation should already be painted without hovering a note.
  const initialCitations = ['insight','insight','insight','framing'];
  assert.deepEqual(await citations(),initialCitations);
  assert.deepEqual((await notes()).map(n=>n.attrs['data-nhi-note']),['insight','economic']);
  await click('#toggle-notes');
  await until('document.querySelector("#toggle-notes").ariaPressed === "false"');
  assert.equal((await notes()).length,0);
  assert.deepEqual(await citations(),[]);
  await click('#toggle-notes');
  await until('document.querySelector("#toggle-notes").ariaPressed === "true"');
  assert.equal((await notes()).length,2);
  assert.deepEqual(await citations(),initialCitations);
  await set('textarea','What changed?');
  await click('#send');
  await until('document.querySelectorAll(".answer").length === 2');
  const requests = await sentRequests();
  assert.equal(requests.length,2);
  const [first,second] = requests;
  assert.equal(first.text.format.name,'article_analysis');
  assert.equal(second.text?.format,undefined);
  assert.equal(first.model,'gpt-6.2-sol');
  assert.equal(await run('document.querySelector("#model").selectedOptions[0].textContent'),'OpenAI · GPT-6.2 Sol');
  assert.match(first.instructions,/Journalist/);
  assert.match(first.instructions,/DEPTH: MBA/);
  assert.match(first.instructions,/FOCUS: EXECUTIVE/);
  assert.match(first.input[0].content,/Outside the article at the very end/);
  assert.doesNotMatch(first.input[0].content,/private|hidden text|advertisement|redacted/);
  assert.equal(second.input.at(-1).content,'What changed?');
  assert.match(second.input.at(-2).content,/A test answer/);
  assert.doesNotMatch(second.input.at(-2).content,/Frames subsidies|First evidence/);
  // Only the Ask AI key is available. Inline highlighting must request
  // DeepSeek credentials without falling back to the configured chat model.
  await clickReader(page,cdp,'highlight');
  await until('!document.querySelector("#settings").hidden');
  await until('document.querySelector("#key").checkVisibility()');
  await set('#key','sk-offline');
  await run('document.querySelector("#key-form").requestSubmit()');
  await until('document.querySelector("#key-error").textContent.includes("DeepSeek")');
  await set('#key','');
  await saveKey('deepseek','sk-deepseek-offline');
  await checkModels('openai','deepseek');
  assert.deepEqual(await sentRequests(),requests);
  await clickReader(page,cdp,'highlight');
  await until('document.querySelectorAll("#passages button").length === 4');
  const marked = async ()=>(await readerNodes(cdp)).filter(node=>node.attrs['data-nhi-mark'] !== undefined);
  const inText = await marked();
  assert.deepEqual(inText.map(node=>node.attrs['data-kind']),['who','who','quote','data','left_economic']);
  assert.deepEqual(await citations(),['insight']);
  assert.match(inText[0].attrs.style, /background-color/);
  assert.match(await run('document.querySelector("#passages").innerText'),/Loaded language about subsidies/);
  await click('#passages .framing');
  await until('document.querySelector("#highlighter").ariaPressed === "true"');
  await click('#highlighter');
  await until('document.querySelector("#highlights").hidden');
  assert.equal((await marked()).length,0);
  assert.deepEqual(await citations(),initialCitations);
  await clickReader(page,cdp,'highlight');
  await until('!document.querySelector("#highlights").hidden');
  assert.equal((await marked()).length,5);
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await until('document.querySelector("#reader").ariaPressed === "false"');
  await click('#reader');
  await until('!document.querySelector("#highlights").hidden');
  assert.equal((await notes()).length,2);
  assert.deepEqual(await citations(),['insight']);
  // Export must use the preset applied to the answer, not the current selection.
  await set('#lens','contrarian');
  for (const format of ['md','html']) {
    const downloaded = await download(format, 'River-notes');
    assert.match(downloaded,/Maya Tran/);
    assert.match(downloaded,/37 seedlings/);
    assert.match(downloaded,/Loaded language about subsidies/);
    assert.match(downloaded,/Frames subsidies as waste/);
    assert.doesNotMatch(downloaded,/Exclude the page footer/);
    assert.match(downloaded,/What changed\?/);
    assert.match(downloaded,/A test answer/);
    assert.match(downloaded,/Journalist · MBA · Executive · gpt-6\.2-sol/);
    assert.match(downloaded,/Highlighter model · deepseek-flash/);
    assert.doesNotMatch(downloaded,/Contrarian|An invented place|Outside the article|sk-offline|<b>in plain|redacted|advertisement/);
    if (format === 'html') {
      assert.match(downloaded,/<mark [^>]+>Maya Tran<\/mark>/);
      assert.match(downloaded,/<h2>Across the floodplain<\/h2>/);
    } else assert.match(downloaded,/\n\n## Across the floodplain\n\n/);
  }
  const calls = await sentRequests();
  assert.equal(calls.length,3);
  assert.equal(calls[2].model,'deepseek-flash');
  assert.equal(calls[2].input.length,1);
  assert.doesNotMatch(calls[2].input[0].content,/Outside the article|What changed\?|session=|hidden text/);
  await click('#clear-highlights');
  await until('document.querySelector("#highlights").hidden');
  assert.equal((await notes()).length,2);
  await click('#clear-notes');
  await until('document.querySelector("#margin-tools").hidden');
  assert.equal((await notes()).length,0);
  assert.deepEqual(await citations(),[]);
  assert.equal(await run('document.querySelector("#passages").querySelectorAll("button").length'),0);
  // The open panel follows each decision. A rejected score must never look
  // like a passing score, even if rounding would take it up to 90%.
  const signed = article.replace('<title>', '<meta name="author" content="J. Lane">' +
    '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-12-16"><title>');
  await page.route('https://fieldnotes.test/news/signed', r=>r.fulfill({contentType:'text/html',body:signed}));
  await page.goto('https://fieldnotes.test/news/signed');
  await reason('OpenAI · 97% article score');
  await page.waitForSelector('#nhi-reader');
  await page.goto('https://fieldnotes.test/news/unsigned');
  await reason('OpenAI · 89% article score, below 90%');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await page.route('https://www.npr.org/**',r=>r.fulfill({contentType:'text/html',body:signed}));
  await page.goto('https://www.npr.org/2026/12/16/river-notes');
  await reason('Known publisher · Article detected');
  await page.waitForSelector('#nhi-reader');
  await page.goto('https://www.npr.org/');
  await reason('Homepage · Keep Original');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await page.goto('https://www.npr.org/podcasts/river-notes');
  await reason('Media page · No transcript detected');
  assert.equal(await run('document.querySelector("#scope").textContent'),'Page text only');
  await page.route('https://fieldnotes.test/blog/preview', r=>r.fulfill({contentType:'text/html',
    body:signed + '<div class="paywall">Subscribe to keep reading</div>'}));
  await page.goto('https://fieldnotes.test/blog/preview');
  await reason('Access prompt · Keep Original');
  assert.equal(await run('document.querySelector("#scope").textContent'),'Available text only');
  // Test a limited article and a challenge in the real side panel. Replace
  // only the RSS transport and the native provider's outbound fetch.
  await run(`window.searches = [];
    window.fetch = async (url, options) => {
      window.searches.push(String(url));
      return new Response('<rss><channel>' +
        '<item><title>River ferries add late service</title><link>https://daily.test/service</link>' +
        '<source>Harbor Daily</source><pubDate>Wed, 16 Dec 2026 12:00:00 GMT</pubDate>' +
        '<description>River ferries will run until midnight on Fridays.</description></item>' +
        '<item><title>New Friday hours for river ferries</title><link>https://local.test/boats</link>' +
        '<source>City Dispatch</source><description>The last boat will leave at midnight.</description></item>' +
        '</channel></rss>');
    }; true`);
  await page.route('https://fieldnotes.test/blog/ferries**',r=>r.fulfill({contentType:'text/html',body:
    '<title>River ferries</title><article><h1>River ferries</h1>' +
    '<p>The harbor authority will extend its evening service for the first time in a decade. The pilot starts this Friday.</p>' +
    '<p>For the nurses who cross the river after a late shift, a boat home could save an hour on the road.</p>' +
    '<div class="paywall">Subscribe to keep reading</div><p>Beyond the access boundary.</p></article>'}));
  await page.goto('https://fieldnotes.test/blog/ferries?private=123');
  await until('document.querySelector("#coverage-topic").value==="River ferries"');
  assert.deepEqual(await run('window.searches'),[]);
  assert.match(await run('document.querySelector("#access-label").textContent'),/Public preview · [1-9]\d* words/);
  await click('#reader');
  await page.waitForSelector('#nhi-reader');
  assert.ok((await readerNodes(cdp)).some(node=>node.attrs.class === 'preview'));
  const capture = () => worker.evaluate(async()=>chrome.tabs.sendMessage(
    (await chrome.tabs.query({active:true}))[0].id,{type:'capture'}));
  const available = await capture();
  assert.equal(available.preview,true);
  assert.match(available.text,/nurses who cross the river/);
  assert.doesNotMatch(available.text,/Subscribe|Beyond the access boundary/);
  await click('#coverage-search');
  await until('document.querySelectorAll("#coverage-list a").length === 2');
  assert.deepEqual(await run('window.searches'),['https://www.bing.com/news/search?q=River+ferries&format=rss']);
  assert.equal(await run('document.querySelector("#coverage-brief").hidden'),false);
  await click('#coverage-brief');
  await until('document.querySelectorAll("#coverage-points button").length === 2');
  await click('#coverage-points button:last-child');
  assert.equal(await run('document.activeElement.id'),'coverage-source-2');
  assert.match(await run('document.activeElement.innerText'),/City Dispatch · local.test/);
  assert.equal(await run('document.querySelector("#coverage-list a").href'),'https://daily.test/service');
  assert.equal(await run('window.searches.length'),1);
  assert.equal(await run('document.querySelector("#coverage-brief").hidden'),true);
  const preview = await download('md','River-ferries');
  assert.match(preview,/Public preview/);
  assert.match(preview,/nurses who cross/);
  assert.match(preview,/Both outlets report/);
  assert.doesNotMatch(preview,/Subscribe|Beyond the access boundary|private=123/);
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  // A login may replace a preview without navigating. Never silently broaden
  // a preview action into a full-page request.
  await until('document.querySelector("#original").ariaPressed === "true"');
  await page.evaluate(()=>document.querySelector('.paywall').remove());
  await click('#analyze');
  await until('document.querySelector("#error").textContent.includes("Available text changed")');
  assert.equal((await sentRequests()).length,3);
  assert.equal(await run('document.querySelector("#coverage").hidden'),true);
  await page.route('https://fieldnotes.test/blog/locked',r=>r.fulfill({status:403,contentType:'text/html',
    body:'<title>Access denied</title><h1>Verify that you are human</h1><p>Challenge text</p>'}));
  await page.goto('https://fieldnotes.test/blog/locked');
  await until('document.querySelector("#access-label").textContent==="No readable preview"');
  assert.equal((await capture()).text,'');
  assert.equal(await run('document.querySelector("#coverage-topic").value'),'');
  assert.equal(await run('document.querySelector("#coverage-list").childElementCount'),0);
  assert.equal(await run('document.querySelector("#export").disabled'),true);
  await set('#coverage-topic','River ferries');
  await click('#coverage-search');
  await until('!document.querySelector("#export").disabled');
  const other = await download('html','River-ferries');
  assert.match(other,/Harbor Daily/);
  assert.doesNotMatch(other,/Challenge text|human|nurses who cross|Both outlets report/);
  await run('delete window.fetch');
  await page.route('https://fieldnotes.test/next', r=>r.fulfill({contentType:'text/html',body:
    '<title>Field log</title><p>Maya Tran observed 37 seedlings.</p>' +
    '<input value="private"><div hidden>hidden text</div><div class="ad-slot">advertisement</div>'}));
  await page.goto('https://fieldnotes.test/next');
  await until('document.querySelector("#title").textContent === "Field log" && !document.querySelector("#export").disabled');
  assert.equal(await run('document.querySelector("#scope").textContent'),'Full page');
  await until('!document.querySelector(".answer")');
  assert.equal(await run('document.querySelector("#lens").value'),'contrarian');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await click('#highlighter');
  await page.waitForSelector('#nhi-reader');
  await until('document.querySelectorAll("#passages button").length === 2 && !document.querySelector("#export").disabled');
  const latest = (await sentRequests()).at(-1);
  assert.equal(latest.model,'deepseek-flash');
  assert.match(latest.input[0].content,/Maya Tran observed 37 seedlings/);
  assert.doesNotMatch(latest.input[0].content,/private|hidden text|advertisement|River notes/);
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await page.locator('p').evaluate(node=>{node.textContent = 'The new field count is 41.';});
  await click('[data-view=settings]');
  await until('!document.querySelector("#ask-provider").disabled');
  await click('[data-key-provider=openai]');
  await until('document.querySelector("#forget").checkVisibility() && !document.querySelector("#forget").disabled');
  await click('#forget');
  await until('!document.querySelector("[data-key-provider=openai]").classList.contains("configured")');
  assert.ok(await run('document.querySelector("[data-key-provider=deepseek]").classList.contains("configured")'));
  await click('[data-view=ask]');
  const fresh = await download('md', 'Field-log');
  assert.match(fresh,/The new field count is 41/);
  assert.doesNotMatch(fresh,/private|advertisement|hidden text|Maya|37 seedlings|Highlights|A test answer|AI model/);
  assert.equal(await page.locator('#nhi-reader').count(),0);
  assert.equal((await sentRequests()).length,4);
  await page.route('https://edition.cnn.com/**',r=>r.fulfill({contentType:'text/html',body:article}));
  await page.route('https://www.reddit.com/**',r=>r.fulfill({contentType:'text/html',body:article}));
  await click('[data-view=settings]');
  assert.equal(await run('document.querySelector("#decisions").checked'),true);
  await click('#decisions');
  await click('[data-view=fonts]');
  await click('#reset');
  await until('chrome.storage.local.get("readerSettings").then(s => s.readerSettings.decisions === false)');
  await click('[data-view=ask]');
  await page.goto('https://www.reddit.com/r/sample');
  await until('document.querySelector("#domain").textContent === "www.reddit.com"');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await click('[data-view=sites]');
  await click('#site-current [data-mode=reader]');
  await until('document.querySelector("#site-current [data-mode=reader]").ariaPressed === "true"');
  await page.reload();
  await until('document.querySelector("#domain").textContent === "www.reddit.com"');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await click('#site-current [data-mode=inherit]');
  await page.goto('https://fieldnotes.test/story');
  await page.waitForSelector('#nhi-reader');
  await until('document.querySelector("#domain").textContent === "fieldnotes.test"');
  await click('#site-current [data-mode=original]');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await page.reload();
  await until('document.querySelector("#domain").textContent === "fieldnotes.test"');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await click('#site-current [data-mode=inherit]');
  await page.waitForSelector('#nhi-reader');
  await click('[data-view=settings]');
  await click('#auto');
  await until('!document.querySelector("#auto").checked && !document.querySelector("#ask-provider").disabled');
  await page.goto('https://edition.cnn.com/news/fixture');
  await page.waitForSelector('#nhi-reader');
  await until('document.querySelector("#domain").textContent === "edition.cnn.com"');
  async function ask(question, answer) {
    const count = await run('document.querySelectorAll(".answer").length');
    await set('textarea',question);
    await click('#send');
    await until(`document.querySelectorAll(".answer").length === ${count+1} && !document.querySelector("#model").disabled`);
    assert.equal(await run('document.querySelector("#chat .answer:last-child").textContent'),answer);
  }
  // Keep one document open across switches so navigation cannot clear the
  // prior conversation and accidentally hide cross-provider leaks.
  await click('[data-key-provider=anthropic]');
  await saveKey('anthropic','sk-ant-offline',{manual:true});
  await checkModels('openai','deepseek');
  await set('#ask-provider','anthropic');
  await checkModels('anthropic','deepseek');
  await click('[data-view=ask]');
  await ask('Only a Claude question','Claude isolated answer.');
  await click('[data-view=settings]');
  await until('!document.querySelector("#highlight-provider").disabled');
  await set('#highlight-provider','meta-ember');
  await click('[data-key-provider=meta-ember]');
  await saveKey('meta-ember','LLM_123_offline',{manual:true});
  await checkModels('anthropic','meta-ember');
  await click('[data-view=ask]');
  const savedModels = () => worker.evaluate(()=>chrome.storage.local.get(['askProvider','highlightProvider']));
  assert.deepEqual(await savedModels(),{askProvider:'anthropic',highlightProvider:'meta-ember'});
  await click('#highlighter');
  await until('document.querySelectorAll("#passages button").length === 2 && !document.querySelector("#model").disabled');
  assert.deepEqual((await marked()).map(node=>node.attrs['data-kind']),['when','where']);
  assert.match(await run('document.querySelector("#passages").innerText'),/Tuesday/);
  await set('#model','meta-ember');
  await ask('Only an Ember question','Ember isolated answer.');
  await set('#model','deepseek');
  await ask('Only a DeepSeek question','DeepSeek isolated answer.');
  assert.equal(await run('document.querySelector("#chat .answer:last-child").dataset.model'),'V4.1 Flash');
  await checkModels('deepseek','meta-ember');
  assert.deepEqual(await savedModels(),{askProvider:'deepseek',highlightProvider:'meta-ember'});

  // The composer can return to a previously configured provider without
  // entering another key. Only that provider's earlier turn is sent back.
  await set('#model','anthropic');
  await click('[data-view=settings]');
  await until('!document.querySelector("#highlight-provider").disabled');
  await set('#highlight-provider','deepseek');
  await checkModels('anthropic','deepseek');
  await click('[data-view=ask]');
  assert.equal((await marked()).length,2);
  await click('#refresh-highlights');
  await until('document.querySelectorAll("#passages button").length === 4 && !document.querySelector("#model").disabled');
  assert.equal((await marked()).length,5);
  await ask('Back to Claude','Claude isolated answer.');
  const sent = (await sentRequests()).slice(4);
  assert.deepEqual(sent.map(r=>r.model),[
    'claude-sonnet-5-5','muse-ember-1.1','muse-ember-1.1','deepseek-flash','deepseek-flash','claude-sonnet-5-5',
  ]);
  const [claude,emberMarks,ember,flash,flashMarks,claudeAgain] = sent;
  assert.equal(claude.messages.length,2);
  assert.equal(claude.messages[1].content,'Only a Claude question');
  assert.equal(ember.input.length,2);
  assert.equal(ember.input[1].content[0].text,'Only an Ember question');
  assert.equal(emberMarks.text.format.name,'article_highlights');
  assert.equal(emberMarks.input.length,1);
  for (const request of [ember,emberMarks]) {
    assert.equal(request.reasoning.effort,'low');
    assert.doesNotMatch(JSON.stringify(request),/Only a Claude question|Claude isolated answer/);
  }
  for (const request of [flash,flashMarks]) assert.equal(request.reasoning.effort,'none');
  assert.deepEqual(flash.input.map(m=>m.role),['user','user']);
  assert.match(flash.instructions,/Contrarian/);
  assert.match(flash.instructions,/DEPTH: MBA/);
  assert.match(flash.instructions,/FOCUS: EXECUTIVE/);
  assert.match(flash.input[0].content,/Outside the article at the very end/);
  assert.equal(flash.input[1].content,'Only a DeepSeek question');
  assert.equal(flashMarks.text.format.type,'json_schema');
  assert.equal(flashMarks.text.format.name,'article_highlights');
  assert.equal(flashMarks.input.length,1);
  assert.match(flashMarks.input[0].content,/forgotten bend/);
  assert.doesNotMatch(JSON.stringify(flashMarks),/Outside the article|Contrarian|DeepSeek question|DeepSeek isolated answer/);
  assert.doesNotMatch(JSON.stringify([flash,flashMarks]),/Only a Claude|Only an Ember|Claude isolated|Ember isolated|hidden text|advertisement/);
  assert.deepEqual(claudeAgain.messages.slice(1),[
    {role:'user',content:'Only a Claude question'},
    {role:'assistant',content:'Claude isolated answer.'},
    {role:'user',content:'Back to Claude'},
  ]);
  assert.doesNotMatch(JSON.stringify(sent),/sk-offline|sk-ant-offline|LLM_123_offline|sk-deepseek-offline/);
  assert.doesNotMatch(await run('chrome.storage.local.get(null).then(values=>JSON.stringify(values))'),/offline/);

  // An analysis in Original leaves the page untouched. Only an explicit
  // request to review the notes may open Reader. Old notes expire on edits.
  await set('#model','deepseek');
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await until('document.querySelector("#reader").ariaPressed === "false" && !document.querySelector("#model").disabled');
  await click('#show-presets');
  await click('#analyze');
  await until('document.querySelector("#toggle-notes").innerText.includes("Show margin notes (2) in Reader") && !document.querySelector("#toggle-notes").disabled');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await click('#toggle-notes');
  await page.waitForSelector('#nhi-reader');
  assert.equal((await notes()).length,2);
  await click('#original');
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await until('document.querySelector("#reader").ariaPressed === "false"');
  await page.locator('article p').first().evaluate(p=>p.prepend('Update from the river. '));
  await click('#toggle-notes');
  await until('document.querySelector("#error").textContent.includes("article changed")');
  await until('document.querySelector("#margin-tools").hidden');
  assert.equal(await page.locator('#nhi-reader').count(),0);
  await set('#model','anthropic');
  await checkModels('anthropic','deepseek');

  // Open the extension document afresh to exercise initialization using
  // both non-default preferences, independent of the first panel's state.
  await click('[data-view=settings]');
  await until('!document.querySelector("#highlight-provider").disabled');
  await set('#highlight-provider','meta-ember');
  assert.deepEqual(await savedModels(),{askProvider:'anthropic',highlightProvider:'meta-ember'});
  const reopened = await context.newPage();
  await reopened.goto(new URL('panel.html',worker.url()).href);
  await reopened.waitForSelector('#model:enabled',{timeout:5000});
  await checkModels('anthropic','meta-ember',expression=>reopened.evaluate(expression));
  assert.deepEqual(errors,[]);
  assert.deepEqual(log.filter(item=>item.method==='Runtime.exceptionThrown'),[]);
});
