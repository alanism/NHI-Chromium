import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium' });
});
after(async () => browser?.close());

async function pageFor(t) {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  t.after(() => page.close());
  await page.setContent('<title>Original</title><article><p>Original page</p></article>');
  for (const path of ['node_modules/dompurify/dist/purify.min.js', 'extension/reader.js',
    'extension/marks.js', 'extension/annotations.js']) await page.addScriptTag({ path });
  await page.evaluate(() => {
    window.NHIFonts = { family: () => 'sans-serif', load() {} };
  });
  return page;
}

test('snapshot and export offsets survive inline markup, whitespace and reader toggles', async t => {
  const page = await pageFor(t);
  const result = await page.evaluate(() => {
    const r = NHIReader, a = NHIAnnotations;
    const original = document.body.innerHTML;
    const article = {
      title: 'A vote', byline: 'Sam', publishedTime: '2026-11-05', siteName: 'The Post',
      content: `<article><p>🗳️   Dr. <a href="https://example.test/"><b>Ana</b> Díaz</a>
        in São&nbsp;Paulo <i>voted</i> today.</p>
        <p>First line<br>Second line.</p><p>The <mark>final</mark> result was 52%.</p>
        <table><tr><td>Yes</td><td>158</td></tr></table></article>`,
    };
    const closed = a.snapshot(article);
    const items = [
      { kind: 'data', text: '52%', reason: 'Result' },
      { kind: 'who', text: ' Dr.   Ana\nDíaz ', reason: '<img src=x onerror=alert(1)>' },
      { kind: 'where', text: 'São Paulo', start: 0, end: 1 },
      { kind: 'what', text: 'voted today. First line\nSecond line.' },
      { kind: 'how', text: 'Yes  158' },
    ];
    const off = a.paint(items);
    r.mount(article);
    const paper = r.scroller();
    const originalHTML = paper.innerHTML;
    const link = paper.querySelector('a');
    const first = a.paint(items);
    const painted = a.snapshot(article);
    const labels = [...paper.querySelectorAll('mark[data-kind="who"]')].map(m => m.title);
    const values = first.map((_, i) => [...paper.querySelectorAll('mark[data-nhi-mark="' + i + '"]')]
      .map(m => m.textContent).join(''));
    const preserved = link === paper.querySelector('a') &&
      link.href === 'https://example.test/' && !!link.querySelector('b mark') &&
      !paper.querySelector('img') && !paper.querySelector('header mark');
    const again = a.paint(first);
    a.clear();
    const restored = originalHTML === paper.innerHTML && link === paper.querySelector('a');
    r.unmount();
    const after = a.snapshot(article);
    r.mount(article);
    const remounted = a.paint(first);
    return { closed, off, first, painted, labels, values, preserved, again, restored, after, remounted,
      untouched: original === document.body.innerHTML };
  });
  assert.deepEqual(result.closed, {
    title: 'A vote', byline: 'Sam', publishedTime: '2026-11-05', siteName: 'The Post',
    headings: [],
    text: '🗳️ Dr. Ana Díaz in São Paulo voted today.\nFirst line\nSecond line.\nThe final result was 52%.\nYes\n158',
  });
  assert.deepEqual(result.off, []);
  assert.deepEqual(result.painted, result.closed);
  assert.deepEqual(result.after, result.closed);
  assert.deepEqual(result.first.map(item => item.kind), ['who', 'where', 'what', 'data', 'how']);
  assert.deepEqual(result.first.map(item => item.text), [
    'Dr. Ana Díaz', 'São Paulo', 'voted today.\nFirst line\nSecond line.', '52%', 'Yes\n158',
  ]);
  for (const [i, { start, end, text }] of result.first.entries()) {
    assert.equal(result.closed.text.slice(start, end), text);
    assert.equal(result.values[i].replace(/\s+/g, ''), text.replace(/\s+/g, ''));
  }
  assert.ok(result.labels.length >= 3);
  assert.ok(result.labels.every(label => label === 'Who · <img src=x onerror=alert(1)>'));
  assert.ok(result.preserved && result.restored && result.untouched);
  assert.deepEqual(result.again, result.first);
  assert.deepEqual(result.remounted, result.first);
});

test('only unique exact passages are painted, with deterministic overlap handling', async t => {
  const page = await pageFor(t);
  const result = await page.evaluate(() => {
    NHIReader.mount({ content: '<p>This vote and that vote. A loaded term in a quote. The total is 7.</p>' });
    const a = NHIAnnotations;
    const paper = NHIReader.scroller();
    const items = a.paint([
      { kind: 'who', text: 'vote' }, { kind: 'when', text: 'invented date' },
      { kind: 'where', text: 'THIS' }, { kind: 'how', text: '   ' },
      { kind: 'constructor', text: 'This' }, { kind: '__proto__', text: 'This' },
      null, { kind: 'what', text: 7 }, { kind: 'fake', text: 'This' },
      { kind: 'quote', text: 'A loaded term in a quote.' },
      { kind: 'left_social', text: 'loaded term', reason: 'Quoted wording' },
      { kind: 'right_social', text: 'loaded term', reason: 'Conflicting judgment' },
      { kind: 'what', text: 'The total is 7.' }, { kind: 'data', text: '7' },
    ]);
    const count = paper.querySelectorAll('mark').length;
    const removed = a.paint([{ kind: 'quote', text: 'different page' }]);
    return { items, count, removed, remaining: paper.querySelectorAll('mark').length };
  });
  assert.equal(result.count, 2);
  assert.deepEqual(result.items.map(i => [i.kind, i.text, i.reason]), [
    ['left_social', 'loaded term', 'Quoted wording'], ['data', '7', ''],
  ]);
  assert.deepEqual(result.removed, []);
  assert.equal(result.remaining, 0);
});

test('all palette entries paint adjacent substrings and remain legible on dark backgrounds', async t => {
  const page = await pageFor(t);
  const result = await page.evaluate(() => {
    const kinds = Object.keys(NHIMarks);
    const input = kinds.map((kind, i) => ({ kind, text: 'v' + i + ';' }));
    const source = input.map(i => i.text).join('');
    NHIReader.mount({ content: '<p>' + source + '</p>' }, { theme: 'dark' });
    const items = NHIAnnotations.paint(input.toReversed());
    const paper = NHIReader.scroller();
    const marks = [...paper.querySelectorAll('mark[data-nhi-mark]')];
    const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(n => parseInt(n, 16)).join(', ') + ')';
    const colors = marks.every((m, i) => {
      const expected = NHIMarks[kinds[i]], actual = getComputedStyle(m);
      return m.title === expected.label && m.textContent === input[i].text &&
        actual.backgroundColor === rgb(expected.color) && actual.color === rgb(expected.ink);
    });
    NHIAnnotations.clear();
    return { colors, count: marks.length, actual: items.map(i => i.kind), kinds,
      clean: paper.querySelector('p').innerHTML === source };
  });
  assert.equal(result.count, 12);
  assert.deepEqual(result.actual, result.kinds);
  assert.ok(result.colors && result.clean);
});

test('jump scrolls the reader only and ignores invalid, cleared and stale indices', async t => {
  const page = await pageFor(t);
  const result = await page.evaluate(() => {
    const a = NHIAnnotations;
    NHIReader.mount({ content: '<p>Content</p>'.repeat(120) + '<p>Last item here.</p>' });
    a.paint([{ kind: 'what', text: 'Last item' }]);
    const scroller = NHIReader.scroller();
    const invalid = [-1, '0', null, 0.5, 1].map(a.jump);
    const start = scroller.scrollTop;
    const jumped = a.jump(0);
    const end = scroller.scrollTop;
    const top = scroller.querySelector('mark').getBoundingClientRect().top;
    a.clear();
    const cleared = a.jump(0);
    NHIReader.unmount();
    return { invalid, jumped, start, end, top, cleared, off: a.jump(0), pageScroll: scrollY };
  });
  assert.deepEqual(result.invalid, Array(5).fill(false));
  assert.ok(result.jumped && result.end > result.start);
  assert.ok(result.top > 0 && result.top < 600);
  assert.equal(result.cleared, false);
  assert.equal(result.off, false);
  assert.equal(result.pageScroll, 0);
});

test('host styles, forced colors and theme changes preserve the color of each inline category', async t => {
  const page = await pageFor(t);
  await page.addStyleTag({ content: `
    html { -webkit-text-fill-color: #fff !important; }
    article mark, mark { color: inherit !important; background: transparent !important; opacity: 0 !important; }
  ` });
  const render = () => page.evaluate(() => {
    const article = { content: '<p>On <a href="https://example.test/">Tuesday</a>, they found 37 books.</p>' };
    const source = NHIAnnotations.snapshot(article);
    NHIReader.mount(article, { theme: 'dark' }, () => {}, () => {});
    NHIReader.setHighlighter({ count: 2, shown: true });
    const painted = NHIAnnotations.paint([
      { kind: 'when', text: 'Tuesday' }, { kind: 'data', text: '37 books' },
    ]);
    return { count: painted.length, same: source.text === NHIAnnotations.snapshot(article).text };
  });
  for (const forcedColors of ['none', 'active']) {
    await page.emulateMedia({ forcedColors });
    assert.deepEqual(await render(), { count: 2, same: true });
    for (const theme of ['dark', 'light', 'sepia']) {
      const visible = await page.evaluate(theme => {
        NHIReader.update({ theme });
        const paper = NHIReader.scroller();
        return [...paper.querySelectorAll('mark')].map(mark => {
          const style = getComputedStyle(mark);
          return [style.opacity, style.backgroundColor, style.webkitTextFillColor, mark.checkVisibility()];
        });
      }, theme);
      assert.deepEqual(visible, [
        ['1', 'rgb(255, 235, 121)', 'rgb(32, 35, 40)', true],
        ['1', 'rgb(150, 237, 183)', 'rgb(32, 35, 40)', true],
      ]);
    }
  }
});

test('initial jump reveals a distant passage without moving or pulsing an already visible passage', async t => {
  const page = await pageFor(t);
  const result = await page.evaluate(() => {
    NHIReader.mount({ title: 'Brief', content: '<p>First <b>observation</b>.</p>' +
      '<p>Another paragraph.</p>'.repeat(70) + '<p>Last detail.</p>' });
    const paper = NHIReader.scroller();
    NHIAnnotations.paint([{ kind: 'what', text: 'First observation' }, { kind: 'why', text: 'Last detail' }]);
    const first = NHIAnnotations.jump(0, true);
    const scroll = paper.scrollTop;
    const pulse = paper.querySelector('mark').getAnimations().length;
    const last = NHIAnnotations.jump(1, true);
    const top = paper.querySelector('[data-nhi-mark="1"]').getBoundingClientRect().top;
    return { first, scroll, pulse, last, top, end: paper.scrollTop };
  });
  assert.deepEqual([result.first, result.scroll, result.pulse], [true, 0, 0]);
  assert.ok(result.last && result.end > 0 && result.top >= 0 && result.top < 600);
});
