import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const paragraph = 'The survey team traced the floodplain past Willow Bridge and marked the new riverbank on a map. '.repeat(4);
const description = `<p>${paragraph}</p>`.repeat(4);
const story = `<!doctype html><meta charset="utf-8"><title>Riverton field notes</title>
  <meta property="og:type" content="article">
  <meta property="article:published_time" content="2026-12-16T07:00:00Z">
  <article><h1>Riverton field notes</h1><time datetime="2026-12-16">December 16</time>
  <p>${paragraph}</p><p>After the first storms, the main channel shifted. ${paragraph}</p>
  <p>They returned two months later to measure the difference. ${paragraph}</p></article>`;
const dashboard = `<main role="application"><button>New project</button>
  <article><h1>Workspace activity log</h1>${description}</article></main>`;

test('automatic Reader checks article structure once and never takes over an interactive page', {timeout:45000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nhi-auto-'));
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  const host = join(dir,'host.mjs'), profile = join(dir,'profile');
  const log = join(dir,'requests'), scenario = join(dir,'scenario');
  await writeFile(log,'');
  // Exercise the unpacked extension and the real native host. Stub only fetch.
  await writeFile(host, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
globalThis.fetch = async (url, options) => {
  const {probability, latency} = JSON.parse(readFileSync(${JSON.stringify(scenario)},'utf8'));
  const authorized = new Headers(options.headers).get('authorization') === 'Bearer sk-offline-decisions';
  const request = {url, method:options.method, authorized, body:JSON.parse(options.body)};
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(request)+'\\n');
  // Deliver even after cancellation to exercise stale-result checks.
  if (latency) await delay(latency);
  return Response.json({model:'gpt-6-luna',answers:[{type:'predicate',name:'article',probability}]});
};
await import(${JSON.stringify(pathToFileURL(resolve('host/native.mjs')).href)});
`, {mode:0o700});
  execFileSync(process.execPath, ['scripts/register.mjs',profile,host]);
  context = await chromium.launchPersistentContext(profile, {
    executablePath:'/usr/lib/chromium/chromium', headless:true, chromiumSandbox:true,
    ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',OPENAI_API_KEY:'sk-offline-decisions'},
    args:['--ozone-platform=headless','--disable-gpu','--disable-background-networking',
      '--no-first-run','--load-extension='+resolve('dist')],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  const page = context.pages()[0];
  page.setDefaultTimeout(4500);
  let html;
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({contentType:'text/html',body:html}) : route.abort());
  // Catch even a reader that flashes briefly and then restores the page.
  await page.addInitScript(() => {
    window.mounts = 0;
    new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node.id === 'nhi-reader') window.mounts++;
      }
    }).observe(document, {childList:true,subtree:true});
  });
  const requests = async () => (await readFile(log,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line));
  const respond = (probability, latency=0) => writeFile(scenario,JSON.stringify({probability,latency}));
  async function open(url, markup=story) {
    html = markup;
    await page.goto(url);
  }
  async function waitForDecision(count) {
    for (let i=0; i<200; i++) {
      if ((await requests()).length >= count) return;
      await delay(15);
    }
    assert.fail('Expected a classification request on '+page.url());
  }
  async function staysOriginal(count) {
    // Outlast the simulated round trip and the delayed content retry.
    await delay(650);
    assert.equal(await page.evaluate(()=>window.mounts),0, page.url());
    assert.equal((await requests()).length,count, 'Unexpected classification on '+page.url());
  }

  await respond(0.98);
  await open('https://fieldnotes.test/blog/secret-slug?utm_campaign=private-query');
  await page.waitForSelector('#nhi-reader');
  const sent = await requests();
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,'https://api.openai.com/v1/decisions');
  assert.equal(sent[0].method,'POST');
  assert.equal(sent[0].authorized,true);
  assert.equal(sent[0].body.model,'gpt-6-luna');
  const signals = sent[0].body.input[0].content[0].data;
  assert.ok(signals.hasHeadline && signals.articleMetadata && signals.paragraphs >= 3);
  assert.doesNotMatch(JSON.stringify(sent[0].body),/Riverton|Willow Bridge|fieldnotes|secret-slug|private-query|sk-offline/i);

  // All these pages have enough prose for a naive text-length heuristic.
  for (const [url, markup] of [
    ['https://edition.cnn.com/', '<main><h1>Latest</h1>'+[1,2,3,4].map(i=>
      `<article><h2><a href="/story-${i}">Story ${i}</a></h2><p>${paragraph}</p></article>`).join('')+'</main>'],
    ['https://www.reddit.com/r/news/comments/123/thread',story],
    ['https://catalog.test/river-boots', `<meta property="og:type" content="product">
      <main itemscope itemtype="https://schema.org/Product"><article><h1>River boots</h1>
      <button>Add to cart</button>${description}</article></main>`],
    ['https://edition.cnn.com/gear/boat',story+'<button>Buy now</button>'],
    ['https://catalog.test/gear/boat',story+'<script type="application/ld+json">{"@graph":[{"@type":"Product"}]}</script>'],
    ['https://fieldnotes.test/blog/edit-post',story+'<div contenteditable="true">Edit draft</div>'],
    ['https://edition.cnn.com/workspace',dashboard],
    ['https://fieldnotes.test/blog/locked',story+'<form><input type="password"></form>'],
    ['https://www.npr.org/2026/12/16/login-prompt',story+
      '<div role="dialog" aria-modal="true" aria-label="Sign in"><input type="password"></div>'],
    ['https://fieldnotes.test/search?q=Riverton',story],
  ]) {
    await open(url,markup);
    await staysOriginal(1);
  }

  // Pause parsing after the headline. A click before the prose arrives must
  // prevent even an early article check once the rest of the page renders.
  const {promise:blocked, resolve:hold} = Promise.withResolvers();
  await page.route('**/hold.js',hold);
  html = story.replace('</h1>', '</h1><script src="/hold.js"></script>');
  await page.goto('https://fieldnotes.test/blog/slow-load',{waitUntil:'commit'});
  const script = await blocked;
  await page.locator('h1').click();
  await script.fulfill({contentType:'text/javascript',body:''});
  await page.waitForLoadState();
  await staysOriginal(1);

  await respond(0.55);
  await open('https://fieldnotes.test/blog/uncertain');
  await waitForDecision(2);
  await page.evaluate(()=>document.body.append(document.createElement('aside')));
  await staysOriginal(2);

  await respond(0.99,400);
  await open('https://fieldnotes.test/blog/active-reader');
  await waitForDecision(3);
  await page.mouse.click(45,30);
  await staysOriginal(3);

  await open('https://fieldnotes.test/blog/old-route');
  await waitForDecision(4);
  await page.evaluate(markup=>{
    history.pushState({},'', '/workspace');
    document.body.innerHTML = markup;
  },dashboard);
  await staysOriginal(4);

  // A late login dialog can leave the original article text unchanged.
  await open('https://fieldnotes.test/blog/sign-in-prompt');
  await waitForDecision(5);
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<dialog open>Continue to sign in</dialog>'));
  await staysOriginal(5);

  // Explicit Reader → Original beats an older positive decision.
  await open('https://fieldnotes.test/blog/manually-closed');
  await waitForDecision(6);
  const setReader = enabled => worker.evaluate(async enabled=>{
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    return chrome.tabs.sendMessage(tab.id,{type:'reader',enabled},{frameId:0});
  },enabled);
  assert.equal((await setReader(true)).active,true);
  assert.equal((await setReader(false)).active,false);
  await delay(650);
  assert.equal(await page.evaluate(()=>window.mounts),1);
  assert.equal(await page.locator('#nhi-reader').count(),0);

  await open('https://fieldnotes.test/blog/scroll');
  await waitForDecision(7);
  await page.mouse.wheel(0,120);
  await staysOriginal(7);

  // A newsletter's share toolbar used to veto the whole story. While the
  // model is deciding, adding one more icon shouldn't invalidate the prose.
  // Omit the date so this publisher fixture exercises the ambiguous path.
  const undated = story.replace(/<meta property="article:published_time"[^>]+>/,'').replace(/<time .*?<\/time>/,'');
  const newsletter = undated.replace('</article>', '<div role="toolbar">'+
    '<button aria-label="Share"></button>'.repeat(17)+'</div></article>');
  await respond(0.97,300);
  await open('https://news.substack.com/p/field-notes',newsletter);
  await waitForDecision(8);
  await page.locator('[role=toolbar]').evaluate(el=>
    el.insertAdjacentHTML('beforeend','<button aria-label="Bookmark"></button>'));
  await page.waitForSelector('#nhi-reader');
  assert.equal(await page.evaluate(()=>window.mounts),1);
  assert.equal((await requests()).length,8);

  await respond(0.45);
  await open('https://news.substack.com/p/uncertain',newsletter);
  await waitForDecision(9);
  await staysOriginal(9);

  // Reader can check a story behind a privacy prompt, but it must never
  // press a consent button, dismiss the prompt, or cover a pending choice.
  const privacy = undated+`<div role="dialog" aria-modal="true" aria-label="Privacy"
    style="position:fixed;inset:0;background:white;z-index:1000">
    <button onclick="window.consentClicked=true;this.parentElement.remove()">Reject optional cookies</button>
  </div>`;
  await respond(0.98);
  await open('https://www.npr.org/2026/12/16/river-study',privacy);
  await waitForDecision(10);
  await delay(160);
  assert.equal(await page.evaluate(()=>window.mounts),0);
  assert.equal(await page.evaluate(()=>!!window.consentClicked),false);
  assert.ok(await page.getByRole('dialog',{name:'Privacy'}).isVisible());
  // Simulate the publisher removing a placeholder after loading saved consent.
  await page.locator('[role=dialog]').evaluate(dialog=>dialog.remove());
  await page.waitForSelector('#nhi-reader');
  assert.equal((await requests()).length,10);

  // An actual user choice still cancels any pending automatic switch.
  await open('https://www.npr.org/2026/12/16/reader-choice',privacy);
  await waitForDecision(11);
  await page.getByRole('button',{name:'Reject optional cookies'}).click();
  assert.equal(await page.evaluate(()=>window.consentClicked),true);
  await staysOriginal(11);

  // A deferred publisher script holds DOMContentLoaded but the story is
  // already readable. Verify the request starts before releasing the script.
  const {promise:deferred, resolve:pause} = Promise.withResolvers();
  await page.route('**/publisher.js',pause);
  html = undated+'<script defer src="/publisher.js"></script>';
  await page.goto('https://news.substack.com/p/slow-scripts',{waitUntil:'commit'});
  const publisherScript = await deferred;
  try {
    await page.waitForFunction(()=>document.readyState === 'interactive');
    await waitForDecision(12);
  } finally {
    await publisherScript.fulfill({contentType:'text/javascript',body:''});
  }
  await page.waitForLoadState();
  await page.waitForSelector('#nhi-reader');
  assert.equal(await page.evaluate(()=>window.mounts),1);
  assert.equal((await requests()).length,12);

  // NPR's OneTrust banner uses a fixed layer above the paper. The buttons
  // and focus must stay with the site, even when Reader is ready underneath.
  const consent = `<div id="onetrust-consent-sdk">
    <section id="onetrust-banner-sdk" style="position:fixed;z-index:2147483645;inset:0">
      <div role="dialog" aria-modal="true" aria-label="Privacy">
        <button id="manage" onclick="window.clicked=true">Manage preferences</button>
        <button id="allow" onclick="window.clicked=true">Allow</button>
      </div>
    </section>
  </div>`;
  await open('https://www.npr.org/2026/12/16/one-trust',
    undated + consent + '<script>document.querySelector("#manage").focus()</script>');
  await page.waitForSelector('#nhi-reader');
  const checkConsent = async () => {
    await page.waitForSelector('#nhi-reader[inert]');
    assert.equal(await page.evaluate(() => !!window.clicked),false);
    for (const id of ['manage','allow']) {
      assert.ok(await page.locator('#'+id).evaluate(button => {
        const box = button.getBoundingClientRect();
        return button === document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
      }));
    }
  };
  await checkConsent();
  assert.equal(await page.evaluate(() => document.activeElement.id),'manage');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id),'allow');
  await page.locator('#onetrust-consent-sdk').evaluate(root => root.remove());
  await page.waitForSelector('#nhi-reader:not([inert])');
  await page.evaluate(markup => document.body.insertAdjacentHTML('beforeend',markup),consent);
  await checkConsent();
  await page.locator('#onetrust-banner-sdk').evaluate(banner => banner.hidden = true);
  await page.waitForSelector('#nhi-reader:not([inert])');
  assert.equal(await page.evaluate(()=>window.mounts),1);
  assert.equal((await requests()).length,13);

  // An ordinary login dialog that appears after automatic mounting should
  // regain the page, with no later automatic return to Reader.
  await open('https://fieldnotes.test/blog/late-dialog');
  await page.waitForSelector('#nhi-reader');
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<dialog open>Log in</dialog>'));
  await page.waitForSelector('#nhi-reader',{state:'detached'});
  await page.locator('dialog').evaluate(dialog => dialog.remove());
  await delay(250);
  assert.equal(await page.evaluate(()=>window.mounts),1);
  assert.equal((await requests()).length,14);

  await worker.evaluate(()=>chrome.storage.local.set({readerSettings:{decisions:false}}));
  await open('https://fieldnotes.test/blog/directory',
    '<article><h1>Field notes</h1>'+('<h2><a href="/next">Read more</a></h2><p>'+paragraph+'</p>').repeat(4)+'</article>');
  await staysOriginal(14);
  await open('https://news.substack.com/p/local-newsletter',newsletter);
  await staysOriginal(14);
  await open('https://fieldnotes.test/blog/local-article');
  await page.waitForSelector('#nhi-reader');
  await open('https://news.substack.com/p/short-post',
    '<title>New data</title><article><h1>New data</h1><p>'+paragraph.slice(0,170)+'</p></article>');
  await page.waitForSelector('#nhi-reader');
  assert.equal((await requests()).length,14);

  // Unlike a changing share count, a replacement story on the same route
  // cannot inherit the pending decision, even with identical signal counts.
  await worker.evaluate(()=>chrome.storage.local.set({readerSettings:{decisions:true}}));
  await respond(0.98,350);
  await open('https://fieldnotes.test/blog/rolling-story');
  await waitForDecision(15);
  await page.locator('article p').first().evaluate(p => {
    p.textContent = p.textContent.replace('Willow','Maples');
  });
  await staysOriginal(15);
});
