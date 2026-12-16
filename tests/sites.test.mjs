import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import '../extension/sites.js';

const { additions, assign, categories, clean, defaults, match, normalize, resolve, upgrade } = globalThis.NHISites;
const previous = [
  'apnews.com', 'bbc.co.uk', 'bbc.com', 'bloomberg.com', 'cnn.com',
  'economist.com', 'ft.com', 'npr.com', 'npr.org', 'nytimes.com',
  'reuters.com', 'substack.com', 'theatlantic.com', 'theguardian.com',
  'washingtonpost.com', 'wired.com', 'wsj.com',
];

test('100 distinct publisher domains in seven categories include all previous publishers', () => {
  assert.equal(new Set(defaults.reader).size, 100);
  assert.deepEqual(Object.keys(categories).sort(), defaults.reader);
  assert.deepEqual(Object.values(Object.groupBy(defaults.reader, host => categories[host])).map(
    group => group.length).sort((a, b) => a - b), [5, 10, 10, 15, 15, 20, 25]);
  for (const domain of defaults.reader) assert.equal(normalize(domain), domain);
  for (const domain of [...previous, 'thehill.com', 'newsnationnow.com', 'vnexpress.net']) {
    assert.equal(resolve('www.' + domain), 'reader');
    assert.equal(resolve('fake' + domain), null);
  }
  assert.equal(resolve('mail.google.com'), null);
  assert.equal(resolve('amazon.com'), null);
});

test('upgrades preserve Original rules and explicit removals, including after another restart', () => {
  const legacy = { original:['reddit.com'], reader:previous };
  assert.deepEqual(clean(legacy), defaults);
  const original = ['thehill.com', 'www.newsnationnow.com', 'go.com', 'bbc.com'];
  const expanded = clean({ ...legacy, original });
  for (const host of [...original, 'news.thehill.com', 'abcnews.go.com']) assert.equal(resolve(host, expanded), 'original');
  assert.equal(resolve('newsnationnow.com', expanded), 'reader');
  const edited = clean({ original:['thehill.com'], reader:[...previous.slice(1), 'added.test'] });
  assert.equal(resolve('newsnationnow.com', edited), null);
  assert.equal(additions(edited).length, 82);
  const merged = upgrade(edited);
  assert.equal(resolve('thehill.com', merged), 'original');
  assert.equal(resolve('added.test', merged), 'reader');
  assert.equal(resolve('apnews.com', merged), null);
  assert.equal(resolve('newsnationnow.com', merged), 'reader');
  assert.deepEqual(upgrade(merged), merged);
  assert.deepEqual(additions(clean({ original:[], reader:[] })), []);
  // Removing all the new sites must not make a saved list look like legacy defaults.
  assert.deepEqual(clean({ ...defaults, reader:previous }).reader, previous);
});

test('starter rules use whole domain labels and keep explicit empty lists', () => {
  for (const host of ['reddit.com', 'old.reddit.com', 'WWW.Reddit.Com.']) {
    assert.equal(resolve(host), 'original');
  }
  for (const host of ['cnn.com', 'npr.com', 'www.npr.org', 'news.substack.com', 'bbc.co.uk', 'nytimes.com']) {
    assert.equal(resolve(host), 'reader');
  }
  for (const host of ['notreddit.com', 'reddit.com.example.test', 'substack.company', 'other.test', '']) {
    assert.equal(resolve(host), null);
  }
  assert.deepEqual(clean(), defaults);
  assert.equal(resolve('cnn.com', { original:[], reader:[] }), null);
  assert.equal(resolve('reddit.com', { original:[], reader:[] }), null);
});

test('domain validation stores only a canonical hostname', () => {
  for (const [input, expected] of [
    ['  ExAmPle.COM.  ', 'example.com'],
    ['HTTPS://News.Example.com:8443/a/path?token=private#fragment', 'news.example.com'],
    ['café.example/test', 'xn--caf-dma.example'],
    ['localhost:8000', 'localhost'], ['127.0.0.1:8080', '127.0.0.1'], ['[::1]:1234', '[::1]'],
  ]) assert.equal(normalize(input), expected);
  for (const invalid of [
    null, {}, '', 'com', 'two words.com', 'bad..example', 'a'.repeat(64) + '.org',
    '-bad.example', 'bad-.example', '*.example.com', 'example.com:99999', '@example.com',
    'file:///tmp/report', 'chrome://settings', 'javascript:alert(1)', '127.1', '0x7f000001',
    'https://user:secret@example.com', 'https:///example.com', '#example.com', 'example.com\\fake',
    'https://example.com\n.other.test', '<script>bad()</script>', '__proto__',
  ]) assert.equal(normalize(invalid), null, String(invalid));
});

test('specific exceptions win, edits move domains, and removal reveals the parent rule', () => {
  const initial = { original:['Substack.com','substack.com',null], reader:['substack.com','bad host'] };
  assert.deepEqual(clean(initial), { original:['substack.com'], reader:[], publisherVersion:1 });
  const child = assign(initial, 'news.substack.com', 'reader');
  const grandchild = assign(child, 'app.news.substack.com', 'original');
  assert.equal(resolve('substack.com', grandchild), 'original');
  assert.equal(resolve('news.substack.com', grandchild), 'reader');
  assert.deepEqual(match('old.app.news.substack.com', grandchild), {
    mode:'original', domain:'app.news.substack.com',
  });
  assert.deepEqual(assign(grandchild, 'app.news.substack.com', null), child);
  assert.deepEqual(assign(child, 'NEWS.substack.com', 'original'), {
    original:['news.substack.com', 'substack.com'], reader:[], publisherVersion:1,
  });
  assert.throws(() => assign(child, 'javascript:bad', 'reader'), /Invalid/);
  assert.throws(() => assign(child, 'site.test', 'unknown'), /Invalid/);
  assert.deepEqual(child.reader, ['news.substack.com']);
});

test('site editor handles active hosts, URL entry, moves, removal, undo and reset', async t => {
  const browser = await chromium.launch({ executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{ width:320, height:620 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const files = new Map();
  for (const name of ['panel.css', 'sites.css', 'sites.js', 'sites-panel.js']) {
    files.set('/' + name, await readFile(new URL('../extension/' + name, import.meta.url), 'utf8'));
  }
  files.set('/', `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="/panel.css"><link rel="stylesheet" href="/sites.css">
    <script src="/sites.js"></script></head><body><main id="sites"></main>
    <script type="module">
      import { setupSites } from '/sites-panel.js';
      const listeners = [];
      globalThis.chrome.storage = { local: {
        onChanged:{ addListener(fn) { listeners.push(fn); } },
        async get() { return { siteRules:window.rules }; },
        async set({ siteRules }) {
          if (window.fail) throw new Error('storage unavailable');
          window.rules = structuredClone(siteRules);
          listeners.forEach(fn => fn({ siteRules:{ newValue:window.rules } }));
        },
      }};
      window.host = 'old.reddit.com';
      window.update = setupSites(document.querySelector('#sites'), () => window.host);
    </script></body></html>`);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (!files.has(path)) return route.abort();
    const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
    return route.fulfill({ contentType, body:files.get(path) });
  });
  await page.goto('https://sites.test/');
  const current = page.locator('#site-current');
  const settled = () => page.waitForFunction(() => document.querySelector('#sites').ariaBusy !== 'true');
  const click = async name => {
    await page.getByRole('button', { name, exact:true }).click();
    await settled();
  };
  const value = () => page.evaluate(() => window.rules);
  await page.locator('#sites-original li').first().waitFor();
  assert.match(await current.innerText(), /Original from reddit.com/);
  const search = page.getByLabel('Search both site lists');
  const category = page.getByLabel('Filter by category');
  const domains = () => page.locator('#sites-reader li span').allTextContents();
  assert.deepEqual(await domains(), defaults.reader);
  await category.selectOption('Technology & AI');
  assert.equal((await domains()).length, 15);
  await search.fill('The Hill');
  assert.deepEqual(await domains(), []);
  await category.selectOption('');
  assert.deepEqual(await domains(), ['thehill.com']);
  await click('Move thehill.com to Original');
  assert.equal(resolve('thehill.com', await value()), 'original');
  assert.deepEqual(await domains(), []);
  await click('Undo');
  assert.deepEqual(await domains(), ['thehill.com']);
  await search.clear();
  await page.evaluate(reader => chrome.storage.local.set({ siteRules:{ original:['reddit.com', 'thehill.com'], reader } }),
    previous.slice(1));
  await click('Add 82 new publishers');
  assert.equal(resolve('newsnationnow.com', await value()), 'reader');
  assert.equal(resolve('apnews.com', await value()), null);
  assert.equal(resolve('thehill.com', await value()), 'original');
  await click('Undo');
  assert.deepEqual(await domains(), previous.slice(1));
  await click('Restore defaults');
  await current.getByRole('button', { name:'AI Reader' }).click();
  await settled();
  await page.waitForFunction(() => window.rules?.reader.includes('old.reddit.com'));
  assert.equal(resolve('old.reddit.com', await value()), 'reader');
  await click('Inherit');
  assert.equal(resolve('old.reddit.com', await value()), 'original');
  await click('Undo');
  assert.equal(resolve('old.reddit.com', await value()), 'reader');
  const input = page.getByLabel('Add a domain');
  await input.fill('*.bad host');
  await click('Add');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  await input.fill('https://REDDIT.com/some/article?token=secret');
  await page.getByLabel('Add to list').selectOption('reader');
  await input.press('Enter');
  await settled();
  await page.getByRole('button', { name:'Move reddit.com to Original', exact:true }).waitFor();
  assert.deepEqual((await value()).original, []);
  assert.doesNotMatch(JSON.stringify(await value()), /secret/);
  await click('Move reddit.com to Original');
  await click('Remove reddit.com from Original');
  assert.equal(resolve('reddit.com', await value()), null);
  await click('Restore defaults');
  assert.deepEqual(await value(), defaults);
  await page.evaluate(() => {
    window.host = 'long'.repeat(14) + '.example.org';
    update();
    return chrome.storage.local.set({ siteRules:{ original:[], reader:[] } });
  });
  assert.match(await current.innerText(), /example.org/);
  assert.equal(await page.locator('#sites-original button').count(), 0);
  for (const width of [260, 320, 410]) {
    await page.setViewportSize({ width, height:620 });
    assert.ok(await page.locator('#sites').evaluate(e => e.scrollWidth === e.clientWidth));
  }
  await page.evaluate(() => { window.host = ''; update(); window.fail = true; });
  assert.equal(await current.isVisible(), false);
  await input.fill('news.example.org');
  await click('Add');
  assert.match(await page.getByRole('status').innerText(), /Could not save/);
  assert.equal(await input.inputValue(), 'news.example.org');
  assert.deepEqual(errors, []);
});
