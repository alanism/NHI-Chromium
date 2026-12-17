import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { cleanUrl, snapshotUrl, translateUrl, fetchArchived, fetchTranslated, fetchAnonymous, fetchCopy, maxHtml } from '../extension/fulltext.js';

const htmlResponse = (body, init = {}) => new Response(body,
  {status:200, headers:{'content-type':'text/html; charset=utf-8'}, ...init});
const jsonResponse = value => Response.json(value);

test('cleanUrl keeps article addresses and drops tracking parameters, credentials and fragments', () => {
  assert.equal(cleanUrl('https://paper.test/news/story?id=42&utm_source=share&gclid=abc&UTM_medium=email#top'),
    'https://paper.test/news/story?id=42');
  assert.equal(cleanUrl('https://paper.test/story?fbclid=1&srsltid=2'), 'https://paper.test/story');
  assert.equal(cleanUrl('https://paper.test/story?gbraid=a&wbraid=b&gclsrc=c&gad_source=d&mtm_source=e&hsa_acc=f&smid=g&id=7'),
    'https://paper.test/story?id=7');
  assert.equal(cleanUrl('https://paper.test/story?ref=homepage&page=2'), 'https://paper.test/story?ref=homepage&page=2');
  for (const value of ['javascript:alert(1)','https://user:secret@paper.test/story','https://paper.test:8443/story',
    'https://127.0.0.1/story','https://localhost/story','https://router.local/story',
    '', 'x'.repeat(5000), null]) {
    assert.equal(cleanUrl(value), null, String(value));
  }
});

test('snapshotUrl only rewrites Internet Archive snapshot addresses to the raw id_ document', () => {
  assert.equal(snapshotUrl('http://web.archive.org/web/20261217094312/https://paper.test/news/story?id=42'),
    'https://web.archive.org/web/20261217094312id_/https://paper.test/news/story?id=42');
  assert.equal(snapshotUrl('https://web.archive.org/web/20261217094312/https://paper.test/a#part'),
    'https://web.archive.org/web/20261217094312id_/https://paper.test/a');
  for (const value of ['https://evil.test/web/20261217094312/https://paper.test/',
    'https://web.archive.org/web/2026/https://paper.test/', 'https://web.archive.org/web/20261217094312/paper.test/',
    'http://web.archive.org/web/20261217094312/javascript:alert(1)', null]) {
    assert.equal(snapshotUrl(value), null, String(value));
  }
});

test('translateUrl builds the public Google Translate proxy address for the cleaned article', () => {
  assert.equal(translateUrl('https://www.the-atlantic.com/news/story?id=42&utm_source=x#top'),
    'https://www-the--atlantic-com.translate.goog/news/story?id=42&_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en');
  assert.equal(translateUrl('https://paper.test'), 'https://paper-test.translate.goog/?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en');
  assert.equal(translateUrl('javascript:alert(1)'), null);
  assert.equal(translateUrl('https://' + 'a'.repeat(60) + '.test/story'), null);
});

test('Google Translate copies use the public proxy without credentials or referrer', async () => {
  const calls = [];
  const html = '<html><body><article><h1>Story</h1><p>Proxy copy of the article text.</p></article></body></html>';
  const fetcher = async (url, options) => {
    calls.push({url, options});
    return htmlResponse(html);
  };
  const copy = await fetchTranslated('https://paper.test/news/story?id=42&gclid=x#frag', {fetcher});
  assert.deepEqual(copy, {source:'translate', html});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url,
    'https://paper-test.translate.goog/news/story?id=42&_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.redirect, 'error');
  assert.match(calls[0].options.headers.Accept, /text\/html/);
  assert.equal(await fetchTranslated('https://paper.test/story', {fetcher: async () =>
    new Response('no', {status:404, headers:{'content-type':'text/html'}})}), null);
  assert.equal(await fetchTranslated('https://paper.test/story', {fetcher: async () =>
    new Response('{}', {status:200, headers:{'content-type':'application/json'}})}), null);
  assert.equal(await fetchTranslated('https://paper.test/story', {fetcher: async () => {
    throw new Error('timeout');
  }}), null);
  assert.equal(await fetchCopy('translate', 'https://paper.test/story', {fetcher: async () => htmlResponse(html)})
    .then(copy => copy?.source), 'translate');
});

test('archived copies come only from the Internet Archive with no credentials or referrer', async () => {
  const calls = [];
  const archive = '<html><head><title>Archived</title></head><body><article><h1>Story</h1>' +
    '<p>Archived prose from the older copy of the story at the archive.</p></article></body></html>';
  const fetcher = async (url, options) => {
    calls.push({url, options});
    if (url.startsWith('https://archive.org/wayback/available')) {
      assert.equal(new URL(url).searchParams.get('url'), 'https://paper.test/news/story?id=42');
      return jsonResponse({archived_snapshots:{closest:{available:true, status:'200',
        url:'http://web.archive.org/web/20261217094312/https://paper.test/news/story?id=42'}}});
    }
    assert.equal(url, 'https://web.archive.org/web/20261217094312id_/https://paper.test/news/story?id=42');
    return htmlResponse(archive);
  };
  const copy = await fetchArchived('https://paper.test/news/story?id=42&utm_source=share#frag', {fetcher});
  assert.equal(copy.source, 'archive');
  assert.equal(copy.html, archive);
  assert.equal(calls.length, 2);
  for (const {options} of calls) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
  }
  // Missing snapshots, untrusted snapshot addresses, mismatched targets, bad
  // types and oversize responses fail without contacting anything else.
  const none = await fetchArchived('https://paper.test/story', {fetcher: async () => jsonResponse({archived_snapshots:{}})});
  assert.equal(none, null);
  let asked = 0;
  const hostile = await fetchArchived('https://paper.test/story', {fetcher: async url => {
    asked++;
    return jsonResponse({archived_snapshots:{closest:{available:true, status:'200',
      url:'https://evil.test/web/20261217094312/https://paper.test/story'}}});
  }});
  assert.equal(hostile, null);
  assert.equal(asked, 1);
  let otherAsked = 0;
  const other = await fetchArchived('https://paper.test/story', {fetcher: async () => {
    otherAsked++;
    return jsonResponse({archived_snapshots:{closest:{available:true, status:'200',
      url:'http://web.archive.org/web/20261217094312/https://paper.test/other-story'}}});
  }});
  assert.equal(other, null);
  assert.equal(otherAsked, 1);
  const wrongType = await fetchArchived('https://paper.test/story', {fetcher: async () =>
    jsonResponse({archived_snapshots:{closest:{available:true, status:'200',
      url:'http://web.archive.org/web/20261217094312/https://paper.test/story'}}})
  });
  assert.equal(wrongType, null);
  const big = await fetchHtmlRefusal(maxHtml);
  assert.equal(await fetchArchived('https://paper.test/story', {fetcher: big}), null);
  assert.equal(await fetchArchived('https://paper.test/story', {fetcher: async () => {
    throw new Error('network down');
  }}), null);
});

async function fetchHtmlRefusal(size) {
  let call = 0;
  return async () => {
    call++;
    if (call === 1) return jsonResponse({archived_snapshots:{closest:{available:true, status:'200',
      url:'http://web.archive.org/web/20261217094312/https://paper.test/story'}}});
    return htmlResponse('a'.repeat(size + 1));
  };
}

test('anonymous copies strip credentials, referrer and tracking parameters and reject non-HTML', async () => {
  const calls = [];
  const html = '<html><body><p>Anonymous copy.</p></body></html>';
  const fetcher = async (url, options) => {
    calls.push({url, options});
    return htmlResponse(html);
  };
  const copy = await fetchAnonymous('https://paper.test/story?id=42&utm_campaign=x#top', {fetcher});
  assert.deepEqual(copy, {source:'anonymous', html});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://paper.test/story?id=42');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.redirect, 'error');
  assert.match(calls[0].options.headers.Accept, /text\/html/);
  for (const [response] of [
    [new Response('no', {status:404, headers:{'content-type':'text/html'}})],
    [new Response('{}', {status:200, headers:{'content-type':'application/json'}})],
  ]) {
    assert.equal(await fetchAnonymous('https://paper.test/story', {fetcher: async () => response}), null);
  }
  assert.equal(await fetchAnonymous('https://paper.test/story',
    {fetcher: async () => htmlResponse('a'.repeat(maxHtml + 1))}), null);
  assert.equal(await fetchAnonymous('https://paper.test/story', {fetcher: async () => {
    throw new Error('timeout');
  }}), null);
  assert.equal(await fetchAnonymous('https://paper.test/story',
    {fetcher: async () => htmlResponse('a'.repeat(8), {headers:{'content-type':'text/html','content-length':String(maxHtml + 1)}})}), null);
  assert.equal(await fetchAnonymous('javascript:alert(1)', {fetcher}), null);
  assert.equal((await fetchCopy('other', 'https://paper.test/story', {fetcher})), null);
  assert.deepEqual(await fetchCopy('archive', 'https://paper.test/story', {fetcher: async () =>
    jsonResponse({archived_snapshots:{}})}), null);
});

const headline = 'The midnight bus';
const lead = 'The new route begins Friday at the old depot. Riders board at the north gate.';
const wall = '<section class="paywall"><h2>Subscribe to keep reading</h2><a href="/login">Sign in</a></section>';
const prose = (start, count) => Array.from({length:count}, (_, i) =>
  `<p>At stop ${start + i}, the night shift ends and workers walk past the old depot toward the river ` +
  'crossing, where the new timetable promises a bus every fifteen minutes through the winter.</p>').join('');
const story = (body, head = '') => '<!doctype html><meta charset="utf-8"><title>City desk</title>' +
  '<meta property="og:type" content="article"><meta name="author" content="Alex Lee">' + head +
  '<main><article><h1>' + headline + '</h1>' + body + '</article></main>';
const gated = story(`<p>${lead}</p>${wall}`);
const schema = '<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script>';
const articleURL = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123456/?utm_source=share&gclid=abc&id=42#top';

test('gated pages can be read in full without forms, cookies or publisher traces', {timeout:40000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nhi-fulltext-'));
  let context;
  t.after(async () => {
    try {
      await worker.evaluate(() => { if (globalThis.__realFetch) globalThis.fetch = globalThis.__realFetch; });
    } catch { /* The browser may already be closed. */ }
    await context?.close();
    await rm(dir, {recursive:true, force:true, maxRetries:5});
  });
  context = await chromium.launchPersistentContext(join(dir,'profile'), {
    executablePath: process.env.NHI_CHROMIUM_BIN || '/usr/lib/chromium/chromium',
    headless:true, chromiumSandbox:true, ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH, HOME:dir, LANG:'C.UTF-8'},
    args:['--ozone-platform=headless','--disable-gpu','--disable-background-networking',
      '--no-first-run','--load-extension='+resolve('dist')],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  // Any unstubbed worker fetch must fail loudly instead of reaching the network.
  await worker.evaluate(() => {
    globalThis.__realFetch = globalThis.fetch;
    globalThis.__calls = [];
    globalThis.fetch = async input => {
      globalThis.__calls.push({url:String(input)});
      throw new Error('Unexpected network request');
    };
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(4000);
  let html = '', status = 200;
  const requests = [];
  await page.route('**/*', route => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      requests.length = 0;
      return route.fulfill({status, contentType:'text/html', body:html});
    }
    requests.push(request.url());
    return route.abort();
  });
  const send = message => worker.evaluate(async message => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    return chrome.tabs.sendMessage(tab.id,message,{frameId:0});
  }, message);
  async function open(markup, url = articleURL, code = 200) {
    html = markup;
    status = code;
    await page.goto(url);
    let state;
    for (let i = 0; i < 120; i++) {
      state = await send({type:'status'}).catch(() => null);
      if (state?.docId && state.reason === 'access') break;
      await delay(25);
    }
    assert.equal(state?.reason, 'access');
    assert.ok(state.access?.words > 0, 'expected a public preview');
    return state;
  }
  // Replace the worker fetch before any full-text request can leave the browser.
  async function stub(state) {
    await worker.evaluate(state => {
      globalThis.__calls = [];
      globalThis.fetch = async (input, options = {}) => {
        const url = String(input);
        if (url.startsWith('chrome-extension://')) return globalThis.__realFetch(input, options);
        globalThis.__calls.push({url, credentials:options.credentials,
          referrerPolicy:options.referrerPolicy, cache:options.cache, redirect:options.redirect,
          accept:options.headers?.Accept});
        if (url.startsWith('https://archive.org/wayback/available')) {
          const original = new URL(url).searchParams.get('url');
          return Response.json(state.archive ? {archived_snapshots:{closest:{available:true, status:'200',
            url:'http://web.archive.org/web/20261217000000/' + original}}} : {archived_snapshots:{}});
        }
        if (url.startsWith('https://web.archive.org/web/')) {
          return state.archiveHtml == null
            ? new Response('missing', {status:404, headers:{'content-type':'text/html'}})
            : new Response(state.archiveHtml, {status:200, headers:{'content-type':'text/html'}});
        }
        if (new URL(url).hostname.endsWith('.translate.goog')) {
          return state.translateHtml == null
            ? new Response('missing', {status:404, headers:{'content-type':'text/html'}})
            : new Response(state.translateHtml, {status:200, headers:{'content-type':'text/html'}});
        }
        return state.directHtml == null
          ? new Response('missing', {status:403, headers:{'content-type':'text/html'}})
          : new Response(state.directHtml, {status:200, headers:{'content-type':'text/html'}});
      };
    }, state);
  }
  const calls = () => worker.evaluate(() =>
    globalThis.__calls.filter(call => /^https?:/.test(call.url)).map(call => ({...call})));
  const fullRead = (state, source) => send({type:'article', docId:state.docId, url:state.url, action:'full',
    ...(source ? {source} : {}), expectedAccess:state.access});
  const snapshot = async state => {
    const result = await send({type:'article', docId:state.docId, url:state.url, action:'snapshot'});
    if (result?.error) assert.fail(result.error);
    return result.article;
  };

  await t.test('prose already delivered to the page opens without any network request', async () => {
    const state = await open(story(`<p>${lead}</p>${wall}<div hidden>${prose(1, 8)}</div>` +
      '<input type="email" value="private@example.test">', schema),
      'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123455/?utm_source=local&id=41');
    await stub({});
    const result = await fullRead(state);
    assert.equal(result.error, undefined);
    assert.equal(result.active, true);
    assert.deepEqual(result.access, {topic:headline, words:result.access.words, full:'page'});
    assert.ok(result.access.words > state.access.words + 50);
    assert.deepEqual(await calls(), [], 'local prose must not make a request');
    const article = await snapshot(result);
    assert.equal(article.full, 'page');
    assert.equal(article.title, headline);
    assert.match(article.text, /At stop 8/);
    assert.doesNotMatch(article.text, /Subscribe to keep reading/);
    assert.equal(await page.locator('#nhi-reader').count(), 1);
    // The publisher's page, gate and form stay untouched.
    assert.equal(await page.evaluate(() => document.querySelector('input[type=email]').value), 'private@example.test');
    assert.equal(await page.evaluate(() => !!document.querySelector('.paywall')), true);
    assert.equal(await page.evaluate(() => document.querySelector('#nhi-reader').shadowRoot), null);
  });

  await t.test('an archived copy avoids the publisher entirely and never runs its scripts or pixels', async () => {
    const archived = '<!doctype html><title>Archived bus story</title><meta property="og:type" content="article">' +
      '<main><article><h1>' + headline + '</h1><p>' + lead + '</p>' + prose(10, 8) +
      '</article></main><script>window.__archivedScript = true;</script>' +
      '<img src="https://tracker.test/pixel.png" alt="pixel"><form><input name="email"></form>' + wall;
    const state = await open(gated, articleURL);
    await stub({archive:true, archiveHtml:archived});
    const result = await fullRead(state);
    assert.equal(result.error, undefined);
    assert.equal(result.active, true);
    assert.equal(result.access.full, 'archive');
    assert.ok(result.access.words > state.access.words + 50);
    const log = await calls();
    assert.equal(log.length, 2, 'archive route makes one metadata and one snapshot request');
    assert.equal(log[0].url, 'https://archive.org/wayback/available?url=' +
      encodeURIComponent('https://www.theatlantic.com/news/2026/12/the-midnight-bus/123456/?id=42'));
    assert.equal(log[1].url, 'https://web.archive.org/web/20261217000000id_/' +
      'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123456/?id=42');
    for (const call of log) {
      assert.equal(call.credentials, 'omit');
      assert.equal(call.referrerPolicy, 'no-referrer');
      assert.equal(call.cache, 'no-store');
      assert.equal(call.redirect, 'error');
    }
    assert.ok(!log.some(call => /theatlantic\.com/.test(new URL(call.url).hostname)));
    const article = await snapshot(result);
    assert.equal(article.full, 'archive');
    assert.equal(article.title, headline);
    assert.match(article.text, /At stop 17/);
    assert.doesNotMatch(article.text, /Subscribe to keep reading|__archivedScript/);
    assert.equal(await page.evaluate(() => window.__archivedScript), undefined);
    assert.deepEqual(requests.filter(url => url.includes('tracker.test')), []);
    assert.equal(await page.evaluate(() => document.querySelector('input[type=email]')?.value ?? null), null);
  });

  await t.test('a Google Translate copy is fetched only when chosen', async () => {
    const translated = '<!doctype html><title>Proxy story</title><meta property="og:type" content="article">' +
      '<main><article><h1>' + headline + '</h1><p>' + lead + '</p>' + prose(40, 8) +
      '</article></main><script>window.__proxyScript = true;</script>';
    const url = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123463/?utm_source=share&id=49#top';
    const clean = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123463/?id=49';
    const state = await open(gated, url);
    await stub({archive:false, translateHtml:translated});
    const result = await fullRead(state, 'translate');
    assert.equal(result.error, undefined);
    assert.equal(result.active, true);
    assert.equal(result.access.full, 'translate');
    const log = await calls();
    assert.equal(log.length, 1, 'only the chosen Google proxy is contacted');
    const proxy = new URL(log[0].url);
    assert.equal(proxy.protocol, 'https:');
    assert.equal(proxy.hostname, 'www-theatlantic-com.translate.goog');
    assert.equal(proxy.pathname, '/news/2026/12/the-midnight-bus/123463/');
    assert.equal(proxy.searchParams.get('id'), '49');
    assert.equal(proxy.searchParams.get('_x_tr_sl'), 'auto');
    assert.equal(proxy.searchParams.get('_x_tr_tl'), 'en');
    assert.equal(proxy.searchParams.get('_x_tr_hl'), 'en');
    assert.equal(log[0].credentials, 'omit');
    assert.equal(log[0].referrerPolicy, 'no-referrer');
    assert.equal(log[0].cache, 'no-store');
    assert.equal(log[0].redirect, 'error');
    assert.ok(!log.some(call => new URL(call.url).hostname === 'www.theatlantic.com' || call.url.includes('archive.org')),
      'neither the publisher nor the archive is contacted');
    const article = await snapshot(result);
    assert.equal(article.full, 'translate');
    assert.equal(article.title, headline);
    assert.match(article.text, /At stop 47/);
    assert.doesNotMatch(article.text, /Subscribe to keep reading|__proxyScript/);
    assert.equal(await page.evaluate(() => window.__proxyScript), undefined);
  });

  await t.test('a direct copy is fetched only when chosen and sends no cookies or referrer', async () => {
    const direct = '<!doctype html><title>Live copy</title><meta property="og:type" content="article">' +
      '<main><article><h1>' + headline + '</h1><p>' + lead + '</p>' + prose(20, 8) +
      '<div style="display:none">' + prose(30, 2) + '</div></article></main>';
    const url = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123457/?utm_medium=email&id=43#part';
    const clean = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123457/?id=43';
    const state = await open(gated, url);
    await stub({archive:false, directHtml:direct});
    const result = await fullRead(state, 'anonymous');
    assert.equal(result.error, undefined);
    assert.equal(result.active, true);
    assert.equal(result.access.full, 'anonymous');
    const log = await calls();
    assert.equal(log.length, 1, 'only the chosen direct request is made');
    assert.equal(log[0].url, clean);
    assert.equal(log[0].credentials, 'omit');
    assert.equal(log[0].referrerPolicy, 'no-referrer');
    assert.equal(log[0].cache, 'no-store');
    assert.equal(log[0].redirect, 'error');
    const article = await snapshot(result);
    assert.equal(article.full, 'anonymous');
    assert.equal(article.title, headline);
    assert.match(article.text, /At stop 27/);
    assert.match(article.text, /At stop 31/);
    assert.doesNotMatch(article.text, /Subscribe to keep reading/);
  });

  await t.test('the default action stops after the page and archive and a preview-only copy is rejected', async () => {
    const url = 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123458/?id=44';
    const state = await open(gated, url);
    await stub({archive:false, translateHtml:gated, directHtml:gated});
    const result = await fullRead(state);
    assert.match(result.error, /No full-text copy was found in the page or the Internet Archive/);
    assert.equal(result.active, undefined);
    const log = await calls();
    assert.equal(log.length, 1, 'the default action contacts the archive only');
    assert.equal(log[0].url, 'https://archive.org/wayback/available?url=' + encodeURIComponent(url));
    const direct = await fullRead(state, 'anonymous');
    assert.match(direct.error, /No direct copy was found/);
    assert.equal((await calls()).length, 2, 'only the explicitly chosen direct request follows');
    const after = await send({type:'status'});
    assert.equal(after.reason, 'access');
    assert.equal(after.access.full, undefined);
    assert.equal(await page.locator('#nhi-reader').count(), 0);
    assert.equal(await page.evaluate(() => !!document.querySelector('.paywall')), true);
    assert.equal(await page.evaluate(() => document.querySelector('input[type=email]')?.value ?? null), null);
  });

  await t.test('the reader refuses full-text work for a page that has navigated away', async () => {
    const state = await open(gated, 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123459/?id=45');
    await stub({archive:false, directHtml:null});
    const stale = await send({type:'article', docId:'stale-doc', url:state.url, action:'full'});
    assert.match(stale.error, /Page changed/);
  });

  await t.test('full-text work requires the panel access to match the current preview', async () => {
    const state = await open(gated, 'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123460/?id=46');
    await stub({archive:false, directHtml:null});
    const stale = await send({type:'article', docId:state.docId, url:state.url, action:'full',
      expectedAccess:{topic:'An older story', words:3}});
    assert.equal(stale.scopeChanged, true);
    assert.deepEqual(await calls(), []);
  });

  await t.test('an in-page URL change drops the stored copy and returns to the preview', async () => {
    const state = await open(story(`<p>${lead}</p>${wall}<div hidden>${prose(1, 8)}</div>`, schema),
      'https://www.theatlantic.com/news/2026/12/the-midnight-bus/123461/?id=47');
    await stub({});
    const result = await fullRead(state);
    assert.equal(result.active, true);
    assert.equal(await page.locator('#nhi-reader').count(), 1);
    await page.evaluate(() => history.pushState({}, '', '/news/2026/12/the-midnight-bus/123462/?id=48'));
    let after;
    for (let i = 0; i < 80; i++) {
      after = await send({type:'status'});
      if (after.docId !== state.docId && !after.active) break;
      await delay(25);
    }
    assert.notEqual(after?.docId, state.docId);
    assert.equal(after.access?.full, undefined);
    assert.equal(after.active, false);
    assert.equal(await page.locator('#nhi-reader').count(), 0);
  });
});
