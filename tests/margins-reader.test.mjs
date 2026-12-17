import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

let browser;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium'});
});
after(async () => browser?.close());

async function fixture(t) {
  const page = await browser.newPage({viewport:{width:1220,height:800}});
  t.after(() => page.close());
  await page.setContent('<title>Night bus</title><p>Original page</p>');
  for (const path of ['node_modules/dompurify/dist/purify.min.js','extension/reader.js',
    'extension/marks.js','extension/annotations.js','extension/margins.js']) {
    await page.addScriptTag({path});
  }
  await page.evaluate(() => {
    window.NHIFonts = {family:()=> 'sans-serif', load:async()=>{}};
    const article = {title:'Night bus',content:
      '<p>We took the <em>night bus</em> across town after the last train.</p>' +
      '<p>The report described a “wasteful expense” without asking the riders.</p>' +
      '<p>They still need the night bus after a long shift.</p>'};
    NHIReader.mount(article);
    const text = NHIAnnotations.snapshot(article).text;
    const items = NHIMargins.match([
      {kind:'economic',quote:'wasteful expense',note:'Cost outweighs access?'},
      {kind:'social',quote:'night bus',note:'Repeated phrase'},
      {kind:'insight',quote:'took the night bus',note:'An essential late connection'},
      {kind:'political',quote:'invented passage',note:'No matching text'},
      {kind:'constructor',quote:'long shift',note:'Unknown kind'},
      {kind:'insight',quote:'long shift',note:'x'.repeat(141)},
      {kind:'insight',quote:'long shift',note:'Two\nlines'},
      {kind:'insight',quote:'after the last train',note:'An essential late connection'},
    ], text);
    const paper = NHIReader.scroller();
    window.fixture = {paper, text, items, story:paper.querySelector('article'),
      buttons:()=>[...paper.querySelectorAll('[data-nhi-note]')]};
    NHIMargins.show(items);
  });
  return page;
}

test('notes flank the source and hover or keyboard focus traces the exact cited words', async t => {
  const page = await fixture(t);
  const point = await page.evaluate(() => {
    const {buttons,story,items} = fixture;
    const [left,right] = buttons().map(b=>b.getBoundingClientRect());
    const article = story.getBoundingClientRect();
    return {kinds:items.map(n=>n.kind),left:left.right<article.left,right:right.left>article.right,
      hint:buttons()[1].ariaLabel, x:left.left+10,y:left.top+10};
  });
  assert.deepEqual(point.kinds,['insight','economic']);
  assert.ok(point.left && point.right);
  assert.match(point.hint,/Possible economic framing.*wasteful expense/);
  await page.mouse.move(point.x,point.y);
  const traced = i => page.evaluate(i=>{
    const {paper,items} = fixture;
    const rects = [...NHIAnnotations.noteRanges(items)[i].getClientRects()];
    const lines = [...paper.querySelectorAll('.note-line')].map(n=>n.getBoundingClientRect());
    return !!lines.length && lines.length === rects.length && lines.every((line,j)=>
      Math.abs(line.left-rects[j].left)<1 && Math.abs(line.width-rects[j].width)<1 &&
      Math.abs(line.top-rects[j].bottom)<1);
  }, i);
  assert.ok(await traced(0));
  await page.mouse.move(0,0);
  await page.evaluate(()=>fixture.buttons()[1].focus());
  assert.ok(await traced(1));
  await page.evaluate(()=>fixture.buttons()[1].blur());
  assert.equal(await page.evaluate(()=>fixture.paper.querySelectorAll('.note-line').length),0);
});

test('compact notes follow their paragraphs without changing source offsets or Highlighter',async t=>{
  const page = await fixture(t);
  await page.setViewportSize({width:390,height:740});
  await page.waitForFunction(()=>fixture.paper.dataset.notes==='compact');
  const compact = await page.evaluate(()=>{
    const {paper,items,buttons} = fixture;
    const marks = NHIAnnotations.paint([{kind:'quote',text:'night bus across town'},
      {kind:'who',text:'An essential late connection'}]);
    NHIMargins.show(items);
    const [a,b] = buttons();
    return {marks:marks.map(m=>m.text), matches:NHIAnnotations.noteRanges(items).map(r=>r.toString()),
      previous:[a,b].map(el=>el.previousElementSibling?.tagName),fits:paper.scrollWidth<=paper.clientWidth};
  });
  assert.deepEqual(compact,{marks:['night bus across town'], matches:['took the night bus','wasteful expense'],
    previous:['P','P'],fits:true});
  await page.setViewportSize({width:910,height:740});
  await page.waitForFunction(()=>fixture.paper.dataset.notes==='wide');
  const result = await page.evaluate(()=>{
    const {paper,story,items,buttons} = fixture;
    NHIAnnotations.clear();
    NHIReader.update({theme:'dark',size:24});
    NHIMargins.show(items);
    const wide = buttons().every(b=>b.parentNode===paper) && !!buttons().length;
    const ink = getComputedStyle(buttons()[0]).color;
    NHIMargins.clear();
    return {wide,ink,clean:!paper.dataset.notes && !buttons().length && !story.querySelector('mark') &&
      story.querySelector('em').textContent==='night bus' && paper.getRootNode().adoptedStyleSheets.length===1};
  });
  assert.ok(result.wide && result.clean);
  assert.equal(result.ink,'rgb(153, 197, 255)');
});

test('crowded notes avoid collisions and displaced arrows never point at unrelated lines', async t=>{
  const page = await fixture(t);
  const stacked = await page.evaluate(()=>{
    const {text,buttons} = fixture;
    const dense = ['took the night','bus across','town after','last train'].map((quote,i)=>({
      kind:'insight',quote,note:'A longer observation about the night service ' + i}));
    NHIMargins.show(NHIMargins.match(dense, text));
    const rect = buttons().map(b=>b.getBoundingClientRect());
    return {count:rect.length,fits:rect[0].bottom < rect[2].top && rect[1].bottom < rect[3].top,
      arrow:getComputedStyle(buttons()[2].querySelector('svg')).visibility};
  });
  assert.deepEqual(stacked,{count:4,fits:true,arrow:'hidden'});
});
