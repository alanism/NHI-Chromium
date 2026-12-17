import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/marks.js';
import { formatExport } from '../extension/export.js';

const article = {title:'The river crossing', text:'A bridge spans the river.\nThe town calls it a lifeline.'};
const notes = [
  {kind:'insight',quote:'A bridge spans the river.',note:'A single crossing point'},
  {kind:'social',quote:'The town calls it a lifeline.',note:'Whose needs come first?'},
];
const highlights = [{kind:'what',start:0,end:8,text:'A bridge',reason:'The crossing'}];
const history = [{role:'user',content:'Analyze this page.'},{role:'assistant',content:'A town relies on one bridge.'}];
const exported = (format, data) => formatExport(format,{article,...data}).content;

test('margin notes pair commentary with excerpts without changing article highlights or answers', () => {
  for (const format of ['html','md']) {
    const original = exported(format,{highlights,history});
    const annotated = exported(format,{highlights,history,notes});
    const headings = format === 'md' ? ['## Margin notes','## Highlights'] :
      ['<section><h2>Margin notes','<section><h2>Highlights'];
    const start = annotated.indexOf(headings[0]);
    const end = annotated.indexOf(headings[1]);
    assert.ok(start > 0 && end > start);
    assert.equal(annotated.slice(0,start) + annotated.slice(end),original);
    const section = annotated.slice(start,end);
    assert.match(section, format === 'html' ? /<h2>Margin notes<\/h2>\s*<ol>/ : /^## Margin notes\n\n\*\*Insight\*\*/);
    assert.match(section,/Insight[\s\S]*A single crossing point[\s\S]*A bridge spans the river\./);
    assert.match(section,/Social framing[\s\S]*Whose needs come first\?[\s\S]*The town calls it a lifeline\./);
    if (format === 'md') assert.match(section,/^> The town calls it a lifeline\.$/m);
    else assert.match(section,/<blockquote dir="auto">The town calls it a lifeline\.<\/blockquote>/);
  }
});

test('framing labels match Reader and empty or invalid notes add no markup', () => {
  const kinds = ['political','social','cultural','economic','framing'];
  for (const format of ['md','html']) {
    const content = exported(format,{notes:kinds.map(kind=>({...notes[0],kind}))});
    for (const kind of kinds) {
      const label = kind === 'framing' ? 'Framing' : kind[0].toUpperCase() + kind.slice(1) + ' framing';
      assert.ok(content.includes(format === 'html' ? '<h3>' + label + ' · ' : '**' + label + '** · '));
    }
    for (const empty of [null,[],{},[null,{...notes[0],kind:'constructor'},{...notes[0],quote:' '},
      {...notes[0],note:''},{...notes[0],note:'x'.repeat(141)}]]) {
      assert.equal(exported(format,{notes:empty}),exported(format,{}));
    }
  }
});

test('commentary stays on one line and cannot inject HTML, Markdown or external assets', () => {
  const unsafe = [{kind:'insight',note:'Follow\n# <script>bad()</script> ![pixel](bad)',
    quote:'A bridge\n<img src="remote">\n[link](javascript:bad)'}];
  const html = exported('html',{notes:unsafe});
  assert.match(html,/Follow # &lt;script&gt;/);
  assert.doesNotMatch(html,/<script|<img|<a href|<iframe/i);
  const md = exported('md',{notes:unsafe});
  assert.doesNotMatch(md,/^# <script|<img|<script|!\[pixel\]|\[link\]\(/mi);
  assert.match(md,/^> &lt;img src="remote"&gt;$/m);
});
