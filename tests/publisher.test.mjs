import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const intro = `<p>The storm survey began in May. Researchers followed the river from the old
  mill to the village in search of clues about how the flood had changed the valley.</p>
  <p>Each team recorded the height of the water and collected samples from the riverbank.
  The survey returned to the same stretches of river throughout the summer.</p>`;
const prose = [1,2,3,4,5,6].map(n => `<p>At station ${n}, workers measured the depth of each
  new channel and compared it with the figures from last year. They found that some of the
  old channels had been blocked by fallen trees, redirecting the river toward the village.</p>`).join('');
const story = (body = intro + prose) => `<!doctype html><title>The storm survey</title>
  <meta property="og:type" content="article"><meta name="author" content="Alex Lee">
  <main><article><h1>The storm survey</h1><time datetime="2026-12-16">December 16</time>
  ${body}</article></main>`;
const wall = '<div class="paywall">Subscribe to continue reading. <button>Sign in</button></div>';
const drawer = `<div role="dialog" aria-modal="true" aria-label="Comments"
  style="position:fixed;left:100vw;top:0;width:400px;height:100vh"></div>`;
const hill = 'https://thehill.com/homenews/1234567-the-storm-survey/';
const atlantic = 'https://www.theatlantic.com/newsletters/2026/12/the-storm-survey/123456/';
const episode = 'https://www.newsnationnow.com/podcasts-newsnation/reality-check/storm-study/';

test('publisher detection routes articles, ambiguous stories, media and access gates', {timeout:30000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nhi-publishers-'));
  let context;
  t.after(async () => {
    await context?.close();
    await rm(dir, {recursive:true, force:true, maxRetries:5});
  });
  // The real host sees a fake key. Only Decisions fetches are simulated.
  // A negative response for every publisher exposes accidental API dependency.
  const host = join(dir,'host.mjs'), profile = join(dir,'profile'), log = join(dir,'calls');
  await writeFile(log,'');
  await writeFile(host, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, {body}) => {
  const {publisher} = JSON.parse(body).input[0].content[0].data;
  appendFileSync(${JSON.stringify(log)}, publisher ? 'listed\\n' : 'unknown\\n');
  return Response.json({answers:[{type:'predicate',name:'article',probability:publisher ? 0.61 : 0.97}]});
};
await import(${JSON.stringify(new URL('../host/native.mjs',import.meta.url).href)});
`, {mode:0o700});
  execFileSync(process.execPath,['scripts/register.mjs',profile,host]);
  context = await chromium.launchPersistentContext(profile, {
    executablePath:'/usr/lib/chromium/chromium', headless:true, chromiumSandbox:true,
    ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',OPENAI_API_KEY:'sk-offline-decisions'},
    args:['--ozone-platform=headless','--disable-gpu','--disable-background-networking',
      '--no-first-run','--load-extension='+resolve('dist')],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  const page = context.pages()[0];
  page.setDefaultTimeout(3500);
  let html, status;
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({status,contentType:'text/html',body:html}) : route.abort());
  await page.addInitScript(() => {
    window.mounts = 0;
    new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node.id === 'nhi-reader') window.mounts++;
      }
    }).observe(document, {childList:true,subtree:true});
  });
  const mounts = () => page.evaluate(() => window.mounts);
  async function open(url, markup = story(), code = 200) {
    html = markup;
    status = code;
    await page.goto(url);
  }
  const send = message => worker.evaluate(async message => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    return chrome.tabs.sendMessage(tab.id,message,{frameId:0});
  },message);
  async function expectState(reason, active, count = Number(active)) {
    // A status message can race content-script startup or a decision response.
    let state;
    for (let i = 0; i < 120; i++) {
      state = await send({type:'status'}).catch(() => null);
      if (state?.reason === reason && state.active === active) break;
      await delay(20);
    }
    assert.equal(state?.reason,reason,page.url());
    assert.equal(state.active,active,page.url());
    assert.equal(await page.locator('#nhi-reader').count(),Number(active),page.url());
    assert.equal(await mounts(),count,'Unexpected Reader flash on '+page.url());
    return state;
  }

  await t.test('a known story opens locally and respects a manual switch back', async () => {
    await open(hill);
    const state = await expectState('publisher',true);
    assert.equal(state.probability,undefined);
    await send({type:'reader',enabled:false});
    await page.evaluate(() => document.body.append(document.createElement('aside')));
    await delay(250);
    await expectState('manual',false,1);
  });
  await t.test('strong featured-story markup cannot turn a homepage or section into Reader', async () => {
    await open('https://www.npr.org/?ref=radio');
    await expectState('home',false);
    await open('https://edition.cnn.com/politics/');
    await expectState('section',false);
    await open('https://www.npr.org/sections/health-shots/');
    await expectState('section',false);
    await open('https://www.npr.org/sections/health-shots/2026/12/16/the-storm-survey/');
    await expectState('publisher',true);
  });
  await t.test('HTTP errors and challenges stay Original even with article markup', async () => {
    await open(atlantic, story(), 403);
    await expectState('access',false);
    await open(hill, story(), 500);
    await expectState('ineligible',false);
    await open(hill, story() + '<h2>Verify that you are human</h2>');
    await expectState('access',false);
  });
  await t.test('an episode needs a readable transcript', async () => {
    const player = '<audio controls></audio>' + intro;
    await open(episode, story(player));
    await expectState('media',false);
    await open(episode, story(player + '<a href="/transcripts/storm">Read transcript</a>'));
    await expectState('media',false);
    await open(episode, story(player + '<section itemprop="transcript"><h2>Transcript</h2>'+prose+'</section>'));
    await expectState('publisher',true);
  });
  await t.test('an empty offscreen drawer and a hidden wall leave a story readable', async () => {
    await open(atlantic, story() + drawer + '<section hidden>' + wall + '</section>');
    await expectState('publisher',true);
  });
  await t.test('a publisher can declare restricted access before its sign-in prompt loads', async () => {
    const metadata = `<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script>`;
    await open(atlantic, metadata + story());
    await expectState('access',false);
    await page.locator('script').evaluate(el => {
      el.textContent = JSON.stringify({'@type':'NewsArticle',isAccessibleForFree:true});
    });
    await expectState('publisher',true);
  });
  await t.test('a metered article requires all declared words in a visible, unclipped region', async () => {
    const url = 'https://edition.cnn.com/2026/12/16/world/the-storm-survey';
    const metadata = `<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false,
      "wordCount":150,"hasPart":{"cssSelector":".story","isAccessibleForFree":false}}</script>`;
    const load = (body, style='') => open(url, metadata + story(`<div class="story" style="${style}">${body}</div>`));
    await load(intro + '<div hidden>' + prose + '</div>');
    await expectState('access',false);
    await load(intro + prose, 'height:80px;overflow:hidden');
    await expectState('access',false);
    await load(intro + prose + wall);
    await expectState('access',false);
    await load(intro + prose);
    await expectState('publisher',true);
  });
  await t.test('a publisher can clear an initial access gate after its account check', async () => {
    await open(atlantic, story() + drawer + wall);
    await expectState('access',false);
    await delay(1350); // Outlast the ordinary navigation decision window.
    await page.locator('.paywall').evaluate(el => el.remove());
    await expectState('publisher',true);
  });
  await t.test('input at a gate prevents automatic switching when the gate disappears', async () => {
    await open(atlantic, story() + wall);
    await expectState('access',false);
    await page.getByRole('button',{name:'Sign in'}).click();
    await page.locator('.paywall').evaluate(el => el.remove());
    await delay(450);
    assert.equal(await mounts(),0);
  });
  await t.test('a late wall restores Original without a second takeover', async () => {
    await open(atlantic);
    await expectState('publisher',true);
    await page.evaluate(markup => document.body.insertAdjacentHTML('beforeend',markup),wall);
    await expectState('access',false,1);
    await page.locator('.paywall').evaluate(el => el.remove());
    await delay(450);
    assert.equal(await mounts(),1);
    assert.equal(await page.locator('#nhi-reader').count(),0);
  });
  await t.test('an explicit Original subdomain wins over a publisher parent', async () => {
    // Change the rule while off the previous publisher. Replacing its rule
    // on an open tab would trigger an unrelated check as an unlisted site.
    await page.goto('about:blank');
    await worker.evaluate(() => chrome.storage.local.set({
      siteRules:{original:['edition.cnn.com'],reader:['cnn.com']},
    }));
    await open('https://edition.cnn.com/2026/12/16/world/the-storm-survey');
    await expectState('original',false);
    await page.goto('about:blank');
    await worker.evaluate(() => chrome.storage.local.remove('siteRules'));
  });
  await t.test('only an ambiguous publisher story and an unknown site use Decisions', async () => {
    assert.equal(await readFile(log,'utf8'),'');
    await open('https://example.substack.com/p/storm-survey',
      '<article><h1>The storm survey</h1>' + intro + '</article>');
    assert.equal((await expectState('ai',false)).probability,0.61);
    await open('https://river-studies.test/news/the-storm-survey');
    assert.equal((await expectState('ai',true)).probability,0.97);
    assert.equal(await readFile(log,'utf8'),'listed\nunknown\n');
  });
});
