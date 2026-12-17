import { PERSONAS } from './presets.js';

const framing = 'Political labels describe possible interpretations of a passage. The author’s own views may differ.';
const string = value => typeof value === 'string' ? value : '';
const line = value => string(value).replace(/\s+/g, ' ').trim();
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const attr = value => escape(value).replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Preserve prose, including line breaks, while keeping page and model content
// out of Markdown links, embedded media, raw HTML, headings and fenced blocks.
function markdown(value) {
  return escape(value.replace(/\r\n?|[\u2028\u2029]/g, '\n'))
    .replace(/[\\`*_[\]{}~!|$^#]/g, '\\$&')
    .replace(/^([ \t]*)([-+=:])/gm, '$1\\$2')
    .replace(/^([ \t]*\d+)([.)])(?=\s|$)/gm, '$1\\$2');
}

function sourceURL(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin + url.pathname;
  } catch { /* Omit malformed source addresses. */ }
  return '';
}

function otherReporting(report) {
  const topic = line(report?.topic);
  if (!topic || !Array.isArray(report.items)) return;
  const items = [], ids = new Map();
  report.items.slice(0, 5).forEach((item, i) => {
    const title = line(item?.title);
    let url;
    try { url = new URL(string(item?.url)); } catch { return; }
    if (!title || url.protocol !== 'https:' || url.username || url.password) return;
    const source = line(item.source), excerpt = line(item.excerpt);
    const meta = [source === url.hostname ? '' : source, url.hostname, line(item.date),
      excerpt ? '' : 'Headline only'].filter(Boolean).join(' · ');
    const id = items.length + 1;
    items.push({id, title, url:url.href, meta, excerpt});
    ids.set(i + 1, id);
  });
  if (!items.length) return;
  const points = [];
  for (const point of Array.isArray(report.points) ? report.points.slice(0, 4) : []) {
    const text = line(point?.text), refs = point?.sources;
    // Drop the entire claim if a cited source is missing. Renumber the
    // surviving citations together with their source links.
    if (!text || !Array.isArray(refs) || !refs.length || refs.length > 5) continue;
    const sources = [...new Set(refs)].map(id => ids.get(id));
    if (sources.every(Boolean)) points.push({text, sources});
  }
  return {topic, items, points, label:line(report.label)};
}

function htmlReport({topic, items, points, label}) {
  const summary = points.map(point => {
    const refs = point.sources.map(id => `<a href="#source-${id}">[${id}]</a>`).join(' ');
    return `<p>${escape(point.text)} ${refs}</p>`;
  }).join('\n');
  const links = items.map(item => `<li id="source-${item.id}">
<h3>[${item.id}] <a href="${attr(item.url)}" rel="noreferrer">${escape(item.title)}</a></h3>
${item.meta ? `<p class="meta">${escape(item.meta)}</p>` : ''}
${item.excerpt ? `<blockquote>${escape(item.excerpt)}</blockquote>` : ''}</li>`).join('\n');
  return `<section><h2>Other reporting</h2>
<p dir="auto">${escape(topic)}</p>
${summary ? `<h4>AI summary of public excerpts${label ? ' · ' + escape(label) : ''}</h4>\n${summary}` : ''}
<ol>${links}</ol></section>\n`;
}

function mdReport({topic, items, points, label}) {
  const parts = ['## Other reporting', markdown(topic)];
  if (points.length) parts.push('### AI summary of public excerpts' + (label ? ' · ' + markdown(label) : ''));
  for (const point of points) {
    parts.push(markdown(point.text) + ' ' + point.sources.map(id => `[${id}]`).join(' '));
  }
  for (const item of items) {
    const url = escape(item.url).replaceAll('\\', '%5C');
    parts.push(`### [${item.id}] [${markdown(item.title)}](<${url}>)`);
    if (item.meta) parts.push(markdown(item.meta));
    if (item.excerpt) parts.push('> ' + markdown(item.excerpt));
  }
  return parts;
}

function conversations(history) {
  const pairs = [];
  for (let i = 1; i < history.length; i++) {
    const q = history[i - 1], a = history[i];
    if (q?.role !== 'user' || a?.role !== 'assistant' ||
        !line(q.content) || !line(a.content)) continue;
    const preset = q.preset ?? a.preset;
    let setting = '';
    if (preset && preset.enabled !== false) {
      const lens = PERSONAS.find(p => p.persona_id === preset.lens)?.display_name || line(preset.lens);
      setting = ['UCC', lens, line(preset.depth), line(preset.focus)].filter(Boolean).join(' · ');
    }
    const model = line(a.model || q.model);
    pairs.push({ question:q.content, answer:a.content, setting:[setting, model].filter(Boolean).join(' · ') });
  }
  return pairs;
}

const marginLabels = {
  insight:'Insight', political:'Possible political framing', social:'Possible social framing',
  cultural:'Possible cultural framing', economic:'Possible economic framing', framing:'Possible framing',
};

// Keep model commentary separate from the article and numbered highlights.
function marginNotes(items) {
  const margins = [];
  if (!Array.isArray(items)) return margins;
  for (const item of items) {
    const kind = string(item?.kind);
    const note = line(item?.note);
    const quote = string(item?.quote).trim();
    if (!Object.hasOwn(marginLabels, kind) || !quote || !note || Array.from(note).length > 140) continue;
    margins.push({label:marginLabels[kind], note, quote});
  }
  return margins;
}

const marginIntro = 'These AI notes offer one interpretation of each quoted passage.';

const hex = (color, fallback) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(string(color)) ? color : fallback;
const splitsPair = (text, i) => /[\uD800-\uDBFF]/.test(text[i - 1]) && /[\uDC00-\uDFFF]/.test(text[i]);

function annotations(text, highlights) {
  const notes = [];
  for (const mark of highlights) {
    if (!mark) continue;
    const { kind, start, end } = mark;
    const palette = globalThis.NHIMarks;
    const paint = palette && Object.hasOwn(palette, kind) ? palette[kind] : null;
    const range = Number.isInteger(start) && Number.isInteger(end) && start >= 0 &&
      start < end && end <= text.length && !splitsPair(text, start) && !splitsPair(text, end);
    const passage = range ? text.slice(start, end) : '';
    const quote = string(mark.text) || passage;
    if (!quote.trim()) continue;
    // An unmatched quotation still belongs in the notes, never on a guessed span.
    const matched = range && line(passage) === line(quote);
    notes.push({
      start, end, matched, quote:matched ? passage : quote, reason:string(mark.reason),
      label:line(paint?.label) || 'Highlight',
      political:/^(left|right)_(social|economic)$/.test(kind),
      style:`background-color:${hex(paint?.color, '#eee')};color:${hex(paint?.ink, '#222')}`,
    });
  }
  notes.sort((a, b) => Number(b.matched) - Number(a.matched) || (a.matched ? a.start - b.start : 0));
  return notes.map((note, index) => ({ ...note, id:index + 1 }));
}

// Sweep the original UTF-16 offsets before escaping. Even overlapping excerpts
// render the source text exactly once. Every ending has its own note reference.
function markedText(text, notes) {
  const edges = new Map();
  for (const note of notes) {
    if (!note.matched) continue;
    for (const offset of [note.start, note.end]) {
      if (!edges.has(offset)) edges.set(offset, []);
      edges.get(offset).push(note);
    }
  }
  const active = new Set();
  const parts = [];
  let cursor = 0;
  for (const offset of [...edges.keys()].sort((a, b) => a - b)) {
    const changes = edges.get(offset);
    const segment = escape(text.slice(cursor, offset));
    if (active.size) {
      const ends = changes.filter(n => n.end === offset && !n.continued);
      const note = ends[0] || active.values().next().value;
      const refs = ends.length ? ends : [note];
      const ids = refs.map(n => 'note-' + n.id).join(' ');
      const title = refs.map(n => n.id + ' · ' + n.label).join(' / ');
      const ref = ends.length ? ` data-ref="${ends.map(n => n.id).join(',')}"` : '';
      parts.push(`<mark style="${note.style}" title="${attr(title)}" aria-describedby="${ids}"${ref}>${segment}</mark>`);
    } else {
      parts.push(segment);
    }
    for (const note of changes) {
      if (note.start === offset) active.add(note);
      else active.delete(note);
    }
    cursor = offset;
  }
  return parts.join('') + escape(text.slice(cursor));
}

// Rebuild the reader's paragraph and heading structure from plain text.
// Ignore page markup, retaining only known heading levels and text offsets.
function articleBlocks({text, headings = []}) {
  const levels = new Map();
  for (const {start, level} of headings) {
    if (Number.isInteger(level) && level >= 2 && level <= 6) levels.set(start, level);
  }
  let offset = 0;
  return text.split('\n').map(line => {
    const start = offset, end = start + line.length;
    offset = end + 1;
    return {line, start, end, level:levels.get(start)};
  });
}

function htmlArticle(blocks, notes) {
  return blocks.map(({line, start, end, level}) => {
    if (!line) return '';
    const tag = level ? 'h' + level : 'p';
    const marks = notes.filter(n => n.matched && n.start < end && n.end > start).map(n => ({
      ...n, start:Math.max(0, n.start - start), end:Math.min(end, n.end) - start, continued:n.end > end,
    }));
    return '<' + tag + '>' + markedText(line, marks) + '</' + tag + '>';
  }).join('\n');
}

const css = `
* { box-sizing:border-box }
body { margin:0; background:#fcfbf8; color:#202328; font:17px/1.7 "IBM Plex Sans",system-ui,sans-serif }
main { max-width:46rem; margin:auto; padding:clamp(24px,6vw,80px) 24px; overflow-wrap:anywhere }
header { border-bottom:1px solid #ced2d8; padding-bottom:1.5rem; margin-bottom:2rem }
h1,h2,h3,h4 { font-weight:600; line-height:1.25; margin:0 0 .75rem; break-after:avoid }
h1 { font-size:clamp(1.9rem,5.2vw,2.85rem); letter-spacing:-.035em }
h2 { font-size:1.65rem; letter-spacing:-.025em }
h3,h4 { font-size:1rem }
p,blockquote { margin:.5rem 0 0 }
.meta,footer { color:#505d70; font-size:.875rem }
.kicker,h4 { font:600 .79rem/1.5 "IBM Plex Mono",monospace; letter-spacing:.06em; color:#174eac; text-transform:uppercase }
.kicker { margin:0 0 1rem }
article p,.text,blockquote { white-space:pre-wrap; unicode-bidi:plaintext; orphans:3; widows:3 }
article { font-size:1.12rem; line-height:1.8 }
article p { margin:0 0 1.1em }
article :is(h2,h3,h4,h5,h6) { margin-top:1.5em; break-after:avoid }
article h3 { font-size:1.28rem }
mark { border-radius:2px; box-decoration-break:clone; -webkit-print-color-adjust:exact; print-color-adjust:exact }
article mark { border-bottom:1px solid currentColor }
mark[data-ref]::after { content:attr(data-ref); vertical-align:super; font:600 .72em/1 monospace; padding:0 .22em }
section,footer { border-top:1px solid #ced2d8; margin-top:2.7rem; padding-top:1.5rem }
ol { list-style:none; margin:0; padding:0 }
li,.turn { margin-top:1.6rem }
li { break-inside:avoid }
li mark { padding:.12rem .44rem }
blockquote { font-family:"IBM Plex Serif",Georgia,serif; padding-left:1rem; border-left:2px solid #c8cdd7 }
h4 { margin-top:1rem }
@media print {
  @page { margin:18mm }
  body { color:#111; background:white; font-size:10.5pt }
  main { max-width:none; padding:0 }
  article { font-size:11.5pt; line-height:1.6 }
  header { break-inside:avoid }
  h1 { font-size:24pt }
  h2 { font-size:17pt }
}
`;

function html({ title, meta, url, blocks, notes, margins, pairs, model, political, report }) {
  const commentary = margins.map(n => `<li><h3>${n.label} · <span dir="auto">${escape(n.note)}</span></h3>
<blockquote dir="auto">${escape(n.quote)}</blockquote></li>`).join('\n');
  const highlights = notes.map(n => `<li id="note-${n.id}">
<h3>${n.id} · <mark style="${n.style}">${escape(n.label)}</mark></h3>
<blockquote>${escape(n.quote)}</blockquote>
${n.reason ? `<p class="text">${escape(n.reason)}</p>` : ''}
${n.matched ? '' : '<p class="meta">This quotation could not be located in this version.</p>'}</li>`).join('\n');
  const qa = pairs.map((pair, i) => `<div class="turn">
<h3>Question ${i + 1}</h3>
<p class="text">${escape(pair.question)}</p>
${pair.setting ? `<p class="meta">${escape(pair.setting)}</p>` : ''}
<h4>Answer</h4><p class="text">${escape(pair.answer)}</p></div>`).join('\n');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title><style>${css}</style></head>
<body><main>
<header><p class="kicker">NHI Chromium · Reader</p>
<h1 dir="auto">${escape(title)}</h1>
${meta ? `<p class="meta">${escape(meta)}</p>` : ''}
${url ? `<p class="meta">${escape(url)}</p>` : ''}</header>
${report && !blocks.some(b => b.line) ? '' : `<article>${htmlArticle(blocks, notes)}</article>`}
${commentary ? `<section><h2>Margin notes</h2>
<p class="meta">${marginIntro}</p>
<ol>${commentary}</ol></section>\n` : ''}${highlights ? `<section><h2>Highlights</h2>
${political ? `<p class="meta">${framing}</p>` : ''}
<ol>${highlights}</ol></section>` : ''}
${qa ? `<section><h2>Questions and answers</h2>${qa}</section>` : ''}
${report ? htmlReport(report) : ''}${model ? `<footer>${notes.length ? 'Highlighter' : 'AI'} model · ${escape(model)}</footer>` : ''}
</main></body></html>\n`;
}

function md({ title, meta, url, blocks, notes, margins, pairs, model, political, report }) {
  const parts = ['# ' + markdown(title)];
  if (meta) parts.push(markdown(meta));
  if (url) parts.push('`' + url.replaceAll('`', '%60') + '`');
  for (const {line, level} of blocks) {
    if (line) parts.push((level ? '#'.repeat(level) + ' ' : '') + markdown(line));
  }
  if (margins.length) parts.push('## Margin notes', marginIntro);
  for (const n of margins) {
    parts.push(`**${n.label}** · ${markdown(n.note)}`, markdown(n.quote).replace(/^/gm, '> '));
  }
  if (notes.length) parts.push('## Highlights');
  if (political) parts.push(framing);
  for (const n of notes) {
    parts.push(`### ${n.id} · ${markdown(n.label)}`, markdown(n.quote).replace(/^/gm, '> '));
    if (n.reason) parts.push(markdown(n.reason));
    if (!n.matched) parts.push('_This quotation could not be located in this version._');
  }
  if (pairs.length) parts.push('## Questions and answers');
  pairs.forEach((pair, i) => {
    parts.push('### Question ' + (i + 1), markdown(pair.question));
    if (pair.setting) parts.push(markdown(pair.setting));
    parts.push('**Answer**', markdown(pair.answer));
  });
  if (report) parts.push(...mdReport(report));
  if (model) parts.push('---', (notes.length ? 'Highlighter' : 'AI') + ' model · ' + markdown(model));
  return parts.join('\n\n') + '\n';
}

export function formatExport(format, data) {
  if (format !== 'md' && format !== 'html') throw new Error('Choose Markdown or HTML.');
  const { article, highlights = [], history = [] } = data;
  if (typeof article?.text !== 'string') throw new Error('Article text is unavailable.');
  const title = line(article.title) || 'Untitled article';
  const slug = Array.from(title.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-'))
    .slice(0, 52).join('').replace(/^-|-$/g, '');
  const notes = annotations(article.text, highlights);
  const pairs = conversations(history);
  const doc = {
    title, blocks:articleBlocks(article), url:sourceURL(article.url),
    meta:[article.preview && 'Public preview', article.byline, article.siteName, article.publishedTime]
      .map(line).filter(Boolean).join(' · '),
    report:otherReporting(data.report),
    notes, margins:marginNotes(data.notes), pairs, political:notes.some(n => n.political),
    model:notes.length || pairs.length ? line(data.model) : '',
  };
  return {
    filename:`NHI-${slug || 'article'}.${format}`,
    mime:format === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8',
    content:format === 'html' ? html(doc) : md(doc),
  };
}
