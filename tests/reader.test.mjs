import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { formatExport } from '../extension/export.js';

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium' });
});
after(async () => browser?.close());

const prose = 'The records show a river changing course. A survey followed the high water line for many miles, past villages and old mills. ';
const fixture = `<!doctype html><html lang="en"><head>
  <title>Listening to the river</title>
  <style>.secret{display:none} h1{color:red!important} body{margin:0}</style>
  </head><body><nav>Site navigation</nav>
  <div class="ad-slot">Advertisement</div>
  <article><h1>Listening to the river</h1>
    <p>${prose.repeat(3)}</p><p>${prose.repeat(4)}</p>
    <img alt="Map of the river" src="/map.jpg" onerror="void 0">
    <a href="/next" onclick="void 0">Read the next chapter</a>
    <pre><code>let river = 7;</code></pre>
    <table><thead><tr><th>Month</th><th>Rainfall</th></tr></thead><tbody>
      <tr><td>June</td><td>21mm</td></tr></tbody></table>
    <a href="#note">See note</a>
    <p class="secret">SECRET hidden by stylesheet</p>
    <p>${prose.repeat(30)}</p>
    <p id="note">Note: This survey took place in May.</p>
  </article>
  <aside>Visible related story</aside><footer>Last item on the page</footer>
  </body></html>`;

async function pageFor(t, html, path = '/river') {
  const page = await browser.newPage({ viewport: { width: 920, height: 650 } });
  t.after(() => page.close());
  const url = 'https://example.test' + path;
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto(url);
  for (const file of ['node_modules/@mozilla/readability/Readability.js',
    'node_modules/dompurify/dist/purify.js', 'extension/reader.js']) {
    await page.addScriptTag({ path: file });
  }
  await page.evaluate(() => {
    window.fontLoads = [];
    window.NHIFonts = {
      family: id => id === 'custom' ? 'serif' : '"IBM Plex Sans", sans-serif',
      load: async id => window.fontLoads.push(id),
    };
  });
  return page;
}

test('reader preserves article structure and restores scrolling and full-page context', async t => {
  const page = await pageFor(t, fixture);
  const result = await page.evaluate(() => {
    const reader = window.NHIReader;
    scrollTo(0, 144);
    const before = reader.capture();
    const article = reader.extract();
    reader.mount(article, { fontId: 'plex', size: 19, width: 680 });
    const scroller = reader.scroller();
    const mounted = reader.capture();
    const title = scroller.querySelector('h1');
    const details = {
      title: title.textContent, titleColor: getComputedStyle(title).color,
      width: scroller.querySelector('article').clientWidth,
      link: scroller.querySelector('a').href,
      image: scroller.querySelector('img').src,
      table: scroller.querySelector('table').textContent,
      code: scroller.querySelector('code').textContent,
      clean: article.content, roots: document.querySelectorAll('#nhi-reader').length,
    };
    scroller.querySelector('a[href$="#note"]').click();
    const footnoteScroll = scroller.scrollTop;
    reader.update({ fontId: 'custom', size: 23, theme: 'dark' });
    reader.update({ lineHeight: 1.8 });
    const style = getComputedStyle(scroller);
    const updated = [style.fontSize, style.fontFamily, style.colorScheme, style.lineHeight];
    reader.unmount();
    return { before, mounted, details, footnoteScroll, updated,
      loads: window.fontLoads, active: reader.active(), scroll: scrollY };
  });
  assert.equal(result.before.text, result.mounted.text);
  assert.match(result.before.text, /Site navigation/);
  assert.match(result.before.text, /Visible related story/);
  assert.match(result.before.text, /Last item on the page/);
  assert.doesNotMatch(result.before.text, /SECRET|Advertisement/);
  assert.equal(result.details.title, 'Listening to the river');
  assert.notEqual(result.details.titleColor, 'rgb(255, 0, 0)');
  assert.equal(result.details.width, 680);
  assert.equal(result.details.link, 'https://example.test/next');
  assert.equal(result.details.image, 'https://example.test/map.jpg');
  assert.match(result.details.table, /June/);
  assert.equal(result.details.code, 'let river = 7;');
  assert.doesNotMatch(result.details.clean, /onclick|onerror|SECRET|navigation|related story/);
  assert.equal(result.details.roots, 1);
  assert.ok(result.footnoteScroll > 0);
  assert.deepEqual(result.updated, ['23px', 'serif', 'dark', '41.4px']);
  assert.deepEqual(result.loads, ['plex', 'custom']);
  assert.equal(result.active, false);
  assert.equal(result.scroll, 144);
});

test('full-page capture reads live content, ignores private fields and has no length cap', async t => {
  const page = await pageFor(t, `
    <p>Visible <b>words</b> here.</p><input value="SECRET">
    <textarea>SECRET</textarea><select><option>SECRET</option></select>
    <div contenteditable><span>SECRET</span></div><div role="textbox">SECRET</div>
    <div style="opacity:0">SECRET</div><div aria-hidden="true">SECRET</div>
    <div hidden>SECRET</div><div style="visibility:hidden">SECRET</div>
    <details><summary>Summary</summary>SECRET</details>
    <div data-nhi-ui>SECRET</div><span style="-webkit-text-security:disc">SECRET</span>
    <div id="custom"><span>Slotted contents</span></div>
    <iframe srcdoc="<body>Frame body<textarea>SECRET</textarea></body>"></iframe>
    <p>${'x'.repeat(180000)}</p>`);
  const result = await page.evaluate(() => {
    document.querySelector('#custom').attachShadow({ mode: 'open' }).innerHTML =
      '<p>Shadow text</p><slot></slot>';
    const end = document.createElement('p');
    end.textContent = 'Final sentence';
    document.body.append(end);
    return window.NHIReader.capture();
  });
  assert.match(result.text, /Visible words here\./);
  assert.match(result.text, /Summary/);
  assert.match(result.text, /Frame body/);
  assert.match(result.text, /Shadow text/);
  assert.match(result.text, /Slotted contents/);
  assert.doesNotMatch(result.text, /SECRET/);
  assert.ok(result.text.length > 180000);
  assert.ok(result.text.endsWith('Final sentence'));
});

test('feeds, editors, search pages and short forms remain interactive', async t => {
  for (const [html, path] of [
    [`<article><p>${prose.repeat(5)}</p></article>`.repeat(4), '/'],
    [`<main contenteditable><p>${prose.repeat(20)}</p></main>`, '/edit'],
    [fixture, '/search?q=river'],
    ['<form><input type="password"><button>Log in</button></form>', '/login'],
  ]) {
    const page = await pageFor(t, html, path);
    assert.equal(await page.evaluate(() => window.NHIReader.extract()), null);
  }
});

test('preferred publishers allow short articles while feeds, editors, and sign-in forms remain interactive', async t => {
  const short = '<p>' + prose + '</p>';
  const declared = '<meta property="og:type" content="article">';
  const page = await pageFor(t, '<article><div itemprop="articleBody">' + short + '</div></article>');
  assert.equal(await page.evaluate(() => NHIReader.extract()), null);
  assert.match(await page.evaluate(() => NHIReader.extract(true).textContent), /river changing course/);
  await page.setContent(declared + '<main>' + short + '</main>');
  assert.match(await page.evaluate(() => NHIReader.extract(true).textContent), /river changing course/);
  for (const html of [
    '<main>' + short + '</main>',
    '<div role="feed"><article>' + short + '</article></div>',
    '<article contenteditable>' + short + '</article>',
    declared + '<main>' + short + '<form><input type="password"></form></main>',
  ]) {
    await page.setContent(html);
    assert.equal(await page.evaluate(() => NHIReader.extract(true)), null);
  }
});

test('responsive article copies are deduplicated without dropping repeated passages or nested bodies', async t => {
  const story = '<article><section itemprop="articleBody"><h1>Wetlands</h1>' +
    '<p>' + prose + '</p><p>One central finding. ' + prose + '</p><p>' + prose + '</p></section></article>';
  const page = await pageFor(t, '<title>Wetlands</title>' + story + story);
  const text = await page.evaluate(() => NHIReader.extract()?.textContent);
  assert.equal(text.match(/One central finding/g)?.length, 1);
  assert.equal(text.match(/river changing course/g)?.length, 3);
});

// A long, nested body wins Readability's scoring over the article header.
// A rule after the preamble makes Readability discard that sibling as well.
const riverParagraphs = Array.from({ length: 7 }, (_, i) =>
  `<p>At marker ${i + 1}. ${prose.repeat(2)}</p>`).join('');
const riverBody = `<div class="body markup">${riverParagraphs}</div>`;
const preamble = 'Before our walk, the team gathered in the town square to compare their maps.';

test('Reader, Highlighter and both exports keep the subtitle and preamble in reading order', async t => {
  const subtitle = 'The story starts before dawn on the northwest bank.';
  const page = await pageFor(t, `<title>River notes</title><main><article>
    <header><h1>River notes</h1>
      <p class="dt-post-header-subtitle subtitle-oXROqy">The story starts <em>before dawn</em> on the northwest bank.</p>
    </header>
    <div class="available-content">
      <div class="preamble"><p>${preamble}</p><hr></div>${riverBody}
    </div>
  </article></main>`, '/p/river-notes');
  for (const path of ['extension/marks.js', 'extension/annotations.js']) await page.addScriptTag({ path });
  const { snapshot, shown, marks } = await page.evaluate(passages => {
    const article = NHIReader.extract(true);
    const snapshot = NHIAnnotations.snapshot(article);
    NHIReader.mount(article);
    const shown = NHIReader.scroller().innerText.replace(/\s+/gu, ' ');
    const marks = NHIAnnotations.paint(passages.map(text => ({ kind: 'quote', text })));
    return { snapshot, shown, marks };
  }, [subtitle, preamble]);
  assert.ok(shown.includes([subtitle, preamble, 'At marker 1.'].join(' ')));
  assert.deepEqual(snapshot.text.split('\n').slice(0, 2), [subtitle, preamble]);
  assert.deepEqual(marks.map(({ start, end }) => snapshot.text.slice(start, end)), [subtitle, preamble]);
  for (const format of ['md', 'html']) {
    const { content } = formatExport(format, { article: snapshot });
    assert.ok(content.indexOf(subtitle) >= 0 && content.indexOf(subtitle) < content.indexOf(preamble));
    assert.ok(content.indexOf(preamble) < content.indexOf('At marker 1.'));
    assert.equal(content.match(/At marker \d\./g).length, 7);
  }
});

test('a visible article dek is restored safely without adding other stories or duplicating surviving prose', async t => {
  const page = await pageFor(t, `<title>River notes</title>
    <nav><p class="dek">UNRELATED navigation text</p></nav>
    <main><article>
      <header><h1>River notes</h1>
        <p class="dek" hidden>UNRELATED hidden introduction</p>
        <p class="dek">A walk along <a href="javascript:void(0)" onclick="void 0">Willow Bridge</a>
          <span style="display:none">UNRELATED private text</span>at sunrise.</p>
        <div class="promo"><p class="dek">UNRELATED subscription offer</p></div>
      </header>
      <div class="available-content"><div class="preamble"><p>${preamble}</p></div>${riverBody}</div>
      <aside class="related"><p class="dek">UNRELATED next article</p></aside>
    </article>
    <article><header><h2>More stories</h2><p class="dek">UNRELATED second story</p></header></article>
    </main>`);
  const article = await page.evaluate(() => NHIReader.extract());
  const text = article.textContent.replace(/\s+/gu, ' ');
  assert.equal(text.match(/A walk along Willow Bridge at sunrise\./g)?.length, 1);
  assert.equal(text.split(preamble).length - 1, 1);
  assert.ok(text.indexOf('Willow Bridge') < text.indexOf(preamble));
  assert.doesNotMatch(article.content, /UNRELATED|javascript:|onclick/);
});

test('subscription preambles and other post previews stay out of the story', async t => {
  const page = await pageFor(t, `<title>River notes</title><main><article>
    <header><h1>River notes</h1></header>
    <div class="available-content">
      <div class="subscription-widget">
        <div class="preamble"><p>Please support this publication with a donation or by subscribing.</p></div>
        <button>Subscribe</button>
      </div>
      ${riverBody}
    </div>
    <div class="post-preview"><p class="dt-post-preview-subtitle">Another journey into the mountains.</p></div>
  </article></main>`, '/p/river-notes');
  const text = await page.evaluate(() => NHIReader.extract(true).textContent);
  assert.match(text, /At marker 7\./);
  assert.doesNotMatch(text, /Please support|Subscribe|Another journey/);
});

test('publisher corrections follow the story exactly once in block and inline layouts', async t => {
  const correction = 'An earlier version of this article misstated the river’s length.';
  for (const notice of [
    `<div class="correction"><h2>Correction</h2><time datetime="2026-11-03">November 3, 2026</time>
      <p>${correction}</p></div>`,
    `<div class="correction"><time>November 3, 2026</time> Correction: ${correction}</div>`,
    `<p class="vossi-correction_elevate correction-elevate inline-placeholder">
      <strong>Correction:</strong> ${correction}</p>`,
  ]) {
    const page = await pageFor(t, `<meta charset="utf-8"><title>River notes</title><main><article>
      <header><h1>River notes</h1></header>${riverBody}${notice}
    </article></main>`);
    const text = await page.evaluate(() => NHIReader.extract(true).textContent);
    assert.equal(text.match(/Correction/g)?.length, 1, notice);
    if (notice.includes('<time')) assert.match(text, /November 3, 2026/);
    assert.equal(text.split(correction).length - 1, 1, notice);
    assert.ok(text.includes('At marker 7.') && text.indexOf('At marker 7.') < text.indexOf(correction));
  }
});

test('a heading outside the main article still identifies its introduction', async t => {
  const page = await pageFor(t, `<title>River notes</title><main class="commentary">
    <h1>River notes</h1><article class="post-preview">
      <header><p class="subtitle">River or road?</p></header>
      <div class="preamble"><p>${preamble}</p><hr></div>
      ${riverBody}
    </article></main>`);
  const text = await page.evaluate(() => NHIReader.extract(true)?.textContent);
  assert.ok(text.includes('River or road?'));
  assert.ok(text.indexOf('River or road?') < text.indexOf(preamble));
  assert.ok(text.indexOf(preamble) < text.indexOf('At marker 1.'));
});

test('newsletter section titles and captioned figures stay between their original paragraphs', async t => {
  const page = await pageFor(t, `<title>River notes</title><article><h1>River notes</h1>
    <div class="body markup"><p>Start of the walk. ${prose.repeat(3)}</p>
      <h2 class="header-anchor-post"><strong>Crossing the bridge</strong>
        <div class="header-anchor-parent"><button>Copy link</button></div></h2>
      <div class="captioned-image-container"><figure>
        <a href="/map"><img src="/bridge.jpg" alt="Bridge"></a>
        <figcaption>Photo by <a href="/credit">A. Photographer</a></figcaption>
      </figure></div>
      ${riverParagraphs}
    </div></article>`);
  const article = await page.evaluate(() => NHIReader.extract(true));
  assert.match(article.content, /<h2[ >][\s\S]*Crossing the bridge[\s\S]*<\/h2>/);
  assert.match(article.content, /<figure>[\s\S]*<img [\s\S]*<figcaption>Photo by/);
  assert.doesNotMatch(article.content, /Copy link/);
  const text = article.textContent;
  assert.ok(text.indexOf('Start of the walk.') < text.indexOf('Crossing the bridge'));
  assert.ok(text.indexOf('Crossing the bridge') < text.indexOf('Photo by'));
  assert.ok(text.indexOf('Photo by') < text.indexOf('At marker 1.'));
});

test('media captions stay with the story when the headline is outside the article', async t => {
  const page = await pageFor(t, `<title>River notes</title><h1>River notes</h1>
    <article><div class="article__content">
      <p>Start of the walk. ${prose.repeat(3)}</p>
      <div class="image_large-elevate"><img src="/bridge.jpg">
        <div class="media__metadata"><span data-editable="metaCaption">The old bridge</span>
          <figcaption>By A. Photographer</figcaption></div>
      </div>
      <div class="interactive-video-elevate"><video></video>
        <div class="media__metadata"><figcaption>Town archive</figcaption></div>
      </div>
      ${riverParagraphs}
    </div></article>`);
  const article = await page.evaluate(() => NHIReader.extract(true));
  assert.match(article.content, /<figcaption>The old bridge By A\. Photographer<\/figcaption>/);
  assert.match(article.content, /<figcaption>Video credit: Town archive<\/figcaption>/);
  assert.doesNotMatch(article.content, /<video/);
  assert.ok(article.textContent.indexOf('Town archive') < article.textContent.indexOf('At marker 1.'));
});

test('article actions are keyboard accessible, trusted only, and reflect busy and visible state', async t => {
  const page = await pageFor(t, fixture);
  await page.evaluate(() => {
    window.actions = [];
    NHIReader.mount(NHIReader.extract(), {}, () => actions.push('highlight'), () => actions.push('ask'));
    const paper = NHIReader.scroller();
    for (const button of paper.querySelectorAll('button')) button.click();
  });
  assert.deepEqual(await page.evaluate(() => actions), []);
  const click = async name => {
    const point = await page.evaluate(name => {
      const button = NHIReader.scroller().querySelector('header [data-nhi-action="' + name + '"]');
      const rect = button.getBoundingClientRect();
      return [rect.x + rect.width / 2, rect.y + rect.height / 2];
    }, name);
    await page.mouse.click(...point);
  };
  const state = values => page.evaluate(values => {
    NHIReader.setHighlighter(values);
    const button = NHIReader.scroller().querySelector('[data-nhi-action="highlight"]');
    return [button.disabled, button.ariaBusy, button.ariaPressed, button.title];
  }, values);
  assert.deepEqual(await state({ busy: true }), [true, 'true', 'false', 'Finding key passages…']);
  await click('highlight');
  await click('ask');
  assert.deepEqual(await page.evaluate(() => actions), ['ask']);
  assert.deepEqual(await state({ shown: true, count: 4 }), [false, 'false', 'true', 'Hide 4 highlights']);
  await click('highlight');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => actions), ['ask', 'highlight', 'ask']);
  assert.deepEqual(await state({ shown: false, count: 1 }), [false, 'false', 'false', 'Show 1 highlight']);
  await page.setViewportSize({ width: 360, height: 540 });
  assert.equal(await page.evaluate(() => {
    const paper = NHIReader.scroller();
    paper.scrollTop = 400;
    const top = paper.querySelector('[data-nhi-action="ask"]').getBoundingClientRect().top;
    return top < 0 && paper.scrollWidth === paper.clientWidth;
  }), true);
  await page.evaluate(() => {
    NHIReader.unmount();
    NHIReader.setHighlighter({ busy: true });
  });
});
