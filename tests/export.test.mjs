import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/marks.js';
import { formatExport } from '../extension/export.js';

const article = {
  title:'A changing river', siteName:'Field Notes', byline:'Vũ Linh', publishedTime:'2026-10-21',
  url:'https://private-user:password@example.test:8080/news/river?secret=xyz#hidden',
  text:'At dawn 🌊 the river rose.\n\nThe bridge closed at noon. At dawn 🌊 it reopened.',
};

function note(kind, text, reason) {
  const start = article.text.lastIndexOf(text);
  return { kind, text, reason, start, end:start + text.length };
}

const history = [
  { role:'assistant', content:'Orphaned reply' },
  { role:'user', content:'When did it close?', preset:{ lens:'fun_science_guy', depth:'8th Grader', focus:'Executive' } },
  { role:'assistant', content:'At noon.' },
  { role:'user', content:'Was it permanent?' },
  { role:'assistant', content:'It reopened.', preset:{ lens:'contrarian', depth:'MBA', focus:'Expert' } },
  { role:'user', content:'Unanswered draft' },
];

test('full-article provenance appears only for archived and anonymous copies', () => {
  const base = {article:{title:'A changing river', text:'Body text.', siteName:'Field Notes'}};
  for (const format of ['md', 'html']) {
    assert.match(formatExport(format, {...base, article:{...base.article, full:'archive'}}).content, /Archived copy/);
    assert.match(formatExport(format, {...base, article:{...base.article, full:'translate'}}).content, /Google Translate copy/);
    assert.match(formatExport(format, {...base, article:{...base.article, full:'anonymous'}}).content,
      /Direct copy \(publisher saw your IP\)/);
    assert.doesNotMatch(formatExport(format, {...base, article:{...base.article, full:'page'}}).content,
      /Archived copy|Google Translate copy|Direct copy \(publisher saw your IP\)/);
  }
});

test('both formats include attribution, ordered notes, completed exchanges and UCC display names', () => {
  const highlights = [note('when','At dawn 🌊','Time of reopening'), note('what','bridge closed','Key event')];
  for (const format of ['md', 'html']) {
    const { filename, mime, content } = formatExport(format, { article, highlights, history, model:'gpt-test' });
    assert.equal(filename, 'NHI-A-changing-river.' + format);
    assert.equal(mime, 'text/' + (format === 'md' ? 'markdown' : 'html') + ';charset=utf-8');
    for (const text of [
      article.title, article.byline, article.siteName, article.publishedTime, 'https://example.test:8080/news/river',
      'When did it close?', 'At noon.', 'Was it permanent?', 'It reopened.', 'gpt-test',
      'UCC · Fun Science Guy · 8th Grader · Executive', 'UCC · Contrarian · MBA · Expert',
      'Key event', 'Time of reopening', 'What', 'When',
    ]) assert.ok(content.includes(text), text);
    assert.ok(content.indexOf('Key event') < content.indexOf('Time of reopening'));
    assert.doesNotMatch(content, /private-user|password|secret=|#hidden|Unanswered draft|Orphaned reply|Political/);
    if (format === 'md') {
      assert.ok(content.includes(article.text));
      assert.match(content, /^> At dawn 🌊$/m);
    } else {
      assert.match(content, /<article><p>At dawn 🌊 the river rose/);
      assert.match(content, /<mark [^>]*data-ref="2">At dawn 🌊<\/mark> it reopened/);
      assert.match(content, /@media print/);
    }
  }
  assert.equal(highlights[0].kind, 'when');
});

test('answers retain their model even when the highlights used a different one', () => {
  const mixed = history.map(turn => ({...turn}));
  mixed[2].model = 'claude-sonnet-5-5';
  mixed[4].model = 'gpt-6.2-sol';
  mixed.push({role:'user',content:'What was the survey result?'},
    {role:'assistant',content:'The bridge closed.',model:'deepseek-flash'});
  const highlights = [note('what','bridge closed','Key event')];
  for (const format of ['md','html']) {
    const {content} = formatExport(format,{article,highlights,history:mixed,model:'muse-ember-1.1'});
    assert.match(content,/Fun Science Guy · 8th Grader · Executive · claude-sonnet-5-5/);
    assert.match(content,/Contrarian · MBA · Expert · gpt-6.2-sol/);
    assert.match(content,/What was the survey result\?[\s\S]*?deepseek-flash[\s\S]*?The bridge closed\./);
    assert.match(content,/Highlighter model · muse-ember-1.1/);
  }
});

test('HTML annotates overlapping UTF-16 offsets without losing or duplicating text', () => {
  const text = 'A 🌊 & <b>first</b>\nnext line.';
  const highlights = [[2, 10], [2, 4], [5, 14], [6, 14], [14, text.length]].map(([start, end]) =>
    ({ kind:'quote', start, end, text:text.slice(start, end) }));
  const html = formatExport('html', { article:{ text }, highlights }).content;
  const body = html.match(/<article>([\s\S]+)<\/article>/)[1];
  const plain = body.replace(/<\/?(?:mark[^>]*|p)>/g, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  assert.equal(plain, text);
  const references = Array.from(body.matchAll(/data-ref="([^"]+)"/g), m => m[1]).join(',').split(',');
  assert.deepEqual(references.sort(), ['1','2','3','4','5']);
  assert.equal(html.match(/<li id="note-/g).length, 5);
});

test('unmatched quotations stay in the notes without marking unrelated text', () => {
  const start = article.text.indexOf('🌊');
  const highlights = [
    { kind:'who', text:'No match', start:0, end:2 },
    { kind:'quote', text:'Bad offset', start:-1, end:99999 },
    { kind:'data', text:'Split emoji', start, end:start + 1 },
  ];
  const { content } = formatExport('html', { article, highlights });
  assert.equal(content.match(/<article>([\s\S]+)<\/article>/)[1].replace(/<\/?p>/g, ''), article.text);
  for (const h of highlights) assert.ok(content.includes(h.text));
  assert.equal(content.match(/could not be located/g).length, 3);
});

test('section headings preserve offsets and leave prose in separate paragraphs', () => {
  const text = '🌊 First.\nThe river\nSecond.\nThird.';
  const start = text.indexOf('The');
  const headings = [{start, level:3}, {start:text.indexOf('Third'), level:'2 onclick="bad"'}];
  const data = {article:{text, headings}, highlights:[{kind:'where', start, end:start+9, text:'The river'}]};
  const html = formatExport('html', data).content;
  assert.match(html, /<p>🌊 First\.<\/p>\n<h3><mark [^>]+>The river<\/mark><\/h3>\n<p>Second\.<\/p>\n<p>Third\.<\/p>/);
  assert.match(formatExport('md', data).content, /🌊 First\.\n\n### The river\n\nSecond\.\n\nThird\./);
});

test('all palette entries have labels and colors in a single highlight list', () => {
  const kinds = Object.keys(globalThis.NHIMarks);
  const text = kinds.join(' ');
  const highlights = kinds.map(kind => ({ kind, text:kind, start:text.indexOf(kind), end:text.indexOf(kind)+kind.length }));
  const html = formatExport('html', { article:{ text }, highlights }).content;
  for (const { label, color, ink } of Object.values(globalThis.NHIMarks)) {
    assert.ok(html.includes('>' + label + '</mark>'));
    assert.ok(html.includes('background-color:' + color + ';color:' + ink));
  }
  for (const format of ['html','md']) {
    const content = formatExport(format, { article:{ text }, highlights }).content;
    assert.match(content, format === 'html' ? /<h2>Highlights<\/h2>\s*<ol>/ : /## Highlights\n\n### 1 · /);
    assert.doesNotMatch(formatExport(format, { article, model:'unused' }).content, /Political|Highlights|Questions and answers|unused/);
  }
});

test('hostile source text, GPT replies and palette values remain inert', t => {
  const palette = globalThis.NHIMarks;
  t.after(() => { globalThis.NHIMarks = palette; });
  const payload = '"></title><script>alert(1)</script><img src="https://example.test/pixel">';
  globalThis.NHIMarks = { data:{ label:payload, color:'red;background:url(bad)', ink:'" onload="alert()' } };
  const data = {
    article:{ title:payload, byline:payload, siteName:payload, text:payload, url:'javascript:badURL()' },
    highlights:[{ kind:'data', text:payload, start:0, end:payload.length, reason:payload }],
    history:[{ role:'user', content:payload }, { role:'assistant', content:payload, preset:{ lens:payload } }],
    model:payload,
  };
  const html = formatExport('html', data).content;
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script|<img|<iframe|badURL|background:url|" onload="/i);
  const md = formatExport('md', data).content;
  assert.doesNotMatch(md, /<script|<img|badURL/i);
});

test('Markdown embeds and structural syntax are escaped even in multi-line quotations', () => {
  const text = '![pixel](https://example.test/img)\n# Forged heading\n~~~\n[link](javascript:void)\n> quote';
  const highlights = [{ kind:'quote', start:0, end:text.length, text, reason:'*fake*' }];
  const output = formatExport('md', { article:{ text }, highlights }).content;
  assert.doesNotMatch(output, /!\[pixel\]|\[link\]\(|^# Forged|^~~~|^> > quote/m);
  assert.match(output, /^> \\# Forged heading$/m);
  assert.ok(output.includes('\\*fake\\*'));
});

test('filenames are bounded Unicode basenames and long articles are intact', () => {
  const title = '../..\\CON \u0000\u202e ' + '文字'.repeat(200);
  const text = 'a'.repeat(300_000) + ' final sentence.';
  for (const format of ['html', 'md']) {
    const output = formatExport(format, { article:{ title, text } });
    assert.match(output.filename, /^NHI-CON-[文字]+\.(html|md)$/u);
    assert.ok(Buffer.byteLength(output.filename) <= 255);
    assert.ok(output.content.includes(text));
  }
  assert.throws(() => formatExport('exe', { article }), /Markdown or HTML/);
  assert.throws(() => formatExport('md', {}), /Article text/);
});
