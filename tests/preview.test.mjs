import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

let browser;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium'});
});
after(async () => browser?.close());

const headline = 'The midnight bus';
const lead = 'The new route begins Friday.';
const wall = '<section class="paywall"><h2>Subscribe to keep reading</h2><a href="/login">Sign in</a></section>';
const story = (body,head='') => '<!doctype html><meta charset="utf-8"><title>City desk</title>' +
  '<meta property="og:type" content="article">' + head +
  '<main><article><h1>' + headline + '</h1>' + body + '</article></main>';
const schema = parts => '<script type="application/ld+json">' + JSON.stringify({
  '@type':'NewsArticle', isAccessibleForFree:false, articleBody:'Never use metadata as prose.', hasPart:parts,
}) + '</script>';

async function fixture(t) {
  const page = await browser.newPage();
  t.after(()=>page.close());
  let body, status;
  const requests = [];
  await page.route('**/*',route=>{
    if (route.request().isNavigationRequest()) return route.fulfill({body,status,contentType:'text/html'});
    requests.push(route.request().url());
    return route.abort();
  });
  return async (html,code=200)=>{
    body=html;
    status=code;
    await page.goto('https://www.paper.test/news/route?subscriber=private');
    for (const path of ['extension/detection.js','extension/preview.js']) await page.addScriptTag({path});
    const result = await page.evaluate(()=>{
      const observer = new MutationObserver(()=>{});
      observer.observe(document,{attributes:true,childList:true,subtree:true,characterData:true});
      const preview=NHIPreview.read();
      return {preview,mutations:observer.takeRecords().length};
    });
    assert.equal(result.mutations,0);
    assert.deepEqual(requests,[]);
    return result.preview;
  };
}

test('restricted pages produce only plain visible lead paragraphs and keep the prompt intact',async t=>{
  const read=await fixture(t);
  const html=story('<p>The <strong>new</strong> route begins Friday.</p><aside><p>Other news</p></aside>' +
    '<p hidden>Dismissed</p><form><p>Email:</p><input value="private"></form>' +
    '<p>Riders &lt;expect&gt; <a href="/later">more</a> stops.</p>' +
    wall + '<p>After the gate</p>');
  const {article,topic}=await read(html);
  assert.equal(topic,headline);
  assert.equal(article.preview,true);
  assert.equal(article.title,headline);
  assert.equal(article.siteName,'paper.test');
  assert.equal(article.textContent,lead+'\nRiders <expect> more stops.');
  assert.equal(article.length,article.textContent.length);
  assert.equal(article.content,'<p>'+lead+'</p><p>Riders &lt;expect&gt; more stops.</p>');
  const paragraphs=Array.from({length:9},(_,i)=>'<p>Public update '+i+'</p>').join('');
  assert.equal((await read(story(paragraphs+'<p>Sign in to continue</p><p>Locked</p>'))).article.textContent.split('\n').length,9);
});

test('subscriber metadata only establishes boundaries and cannot supply the story',async t=>{
  const read=await fixture(t);
  const body='<p>'+lead+'</p><div class="paid"><p>Unavailable</p></div><p>After the paid section</p>';
  const part=cssSelector=>schema({cssSelector,isAccessibleForFree:false});
  const {article}=await read(story(body,part('.paid')));
  assert.equal(article.textContent,lead);
  assert.deepEqual(await read(story(body,part(':not(:broken)'))),{topic:headline,article:null});
  assert.deepEqual(await read(story(body,schema([]))),{topic:headline,article:null});
  const explicit=await read(story('<p class="standfirst">'+lead+'</p><p>Unmarked body</p>',schema([])));
  assert.equal(explicit.article.textContent,lead);
});

test('blurred, clipped, faded, masked or covered prose cannot become the preview',async t=>{
  const read=await fixture(t);
  for(const style of ['filter:blur(5px)','height:10px;overflow:hidden','opacity:.4',
    'mask-image:linear-gradient(black,transparent)','color:transparent']) {
    const {article}=await read(story('<p>'+lead+'</p><div style="'+style+'"><p>Unavailable</p></div>'+wall));
    assert.equal(article.textContent,lead,style);
  }
  const covered = story('<p>'+lead+'</p><div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:white">'+wall+'</div>');
  assert.equal((await read(covered)).article,null);
  assert.equal((await read(covered.replace('position:fixed','pointer-events:none;position:fixed'))).article,null);
  const partial = await read(story('<p>A <span style="filter:blur(3px)">partial</span> line.</p>'+wall));
  assert.equal(partial.article,null);
});

test('HTTP denial and verification have no story, unrelated pages keep normal handling',async t=>{
  const read=await fixture(t);
  const open=story('<p>'+lead+'</p>');
  for (const status of [401,403,407,429]) assert.deepEqual(await read(open,status),{topic:'',article:null});
  assert.deepEqual(await read(open+'<p>Verify that you are human</p>'),{topic:'',article:null});
  assert.equal((await read('<p>No headline</p>'+wall)).article,null);
  assert.equal((await read(open+wall+'<div role="feed"></div>')).article.textContent,lead);
  assert.equal(await read(open),null);
  assert.equal(await read(open+'<input type="password">'),null);
  assert.equal(await read('<main><h1>Log in</h1><input type="password"></main>'),null);
  assert.equal(await read('<main role="application"><h1>Orders</h1>'+wall+'</main>'),null);
});
