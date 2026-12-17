import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

let browser;
before(async()=>{
  browser = await chromium.launch({executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium'});
});
after(()=>browser?.close());

const feed = (...items) => '<rss xmlns:News="urn:bing"><channel>' + items.join('') + '</channel></rss>';
function item(id,{url='https://source'+id+'.com/article',source='Paper '+id,title='River bridge '+id,
    excerpt='Funding for construction',date='Wed, 16 Dec 2026 22:00:00 GMT'}={}) {
  return '<item><title>'+title+'</title><description>'+excerpt+'</description><News:Source>'+source+
    '</News:Source><pubDate>'+date+'</pubDate><link>'+url+'</link></item>';
}

async function fixture(t,body) {
  const page=await browser.newPage();
  t.after(()=>page.close());
  const calls=[];
  const module=await readFile('extension/coverage.js','utf8');
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='query.test') return route.fulfill({contentType:'text/html',body:'<title>News search</title>'});
    calls.push(url);
    if(url.hostname!=='www.bing.com')return route.abort();
    return route.fulfill({contentType:'application/xml',headers:{'Access-Control-Allow-Origin':'*'},body});
  });
  await page.goto('https://query.test/?token=private');
  await page.addScriptTag({type:'module',content:module+'\nObject.assign(window,{findCoverage,suggestedTopic});'});
  await page.evaluate(()=>{
    const original=fetch;
    window.fetch=(url,opts)=>{
      window.options={credentials:opts.credentials,referrer:opts.referrerPolicy,redirect:opts.redirect,cache:opts.cache};
      return original(url,opts);
    };
  });
  const search=topic=>page.evaluate(q=>findCoverage(q,'https://region.paper.co.uk/story?key=private'),topic);
  return {page,calls,search};
}

test('coverage sends only the reviewed topic and reads public links and plain text without following results',async t=>{
  const link='http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url='+
    encodeURIComponent('https://other.co.uk/river?story=3#tracking');
  const {page,search,calls}=await fixture(t,feed(
    item(1,{title:'River &amp; bridge',url:link,excerpt:'<![CDATA[<img src="https://tracking.test">A <b>new</b> design]]>'}),
    item(2,{url:'https://other.co.uk/duplicate'}),item(3,{title:'RIVER &amp; BRIDGE!'}),
    item(4,{source:'Paper 1 on MSN'}),item(5,{url:'https://www.paper.co.uk/blocked'}),
    item(6,{title:'Unrelated stocks report'}),item(7,{title:'Floodplain update',excerpt:'River bridge closed',date:''})
  ));
  assert.deepEqual(await search('River & bridge'),[
    {title:'River & bridge',source:'Paper 1',date:'2026-12-16',url:'https://other.co.uk/river?story=3',excerpt:'A new design'},
    {title:'Floodplain update',source:'Paper 7',date:'',url:'https://source7.com/article',excerpt:'River bridge closed'},
  ]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].href,'https://www.bing.com/news/search?q=River+%26+bridge&format=rss');
  assert.deepEqual(await page.evaluate(()=>window.options),{
    credentials:'omit',referrer:'no-referrer',redirect:'error',cache:'no-store',
  });
});

test('coverage removes unusable targets and limits results to five outlets',async t=>{
  const invalid=['http://other.com/','javascript:alert(1)','data:text/html,unsafe','https://private@other.com/',
    'https://127.0.0.1/','https://[::1]/','https://router.local/','https://localserver/','https://source.com:456/path',
    'https://bing.com/redirect','https://www.bing.com/news/apiclick.aspx?url=javascript%3Atest'];
  const {search,calls}=await fixture(t,feed(...invalid.map((url,i)=>item(i,{url})),
    ...Array.from({length:9},(_,i)=>item(i+20))));
  const result=await search('river bridge');
  assert.deepEqual(result.map(r=>r.source),[20,21,22,23,24].map(id=>'Paper '+id));
  assert.equal(calls.length,1);
});

test('coverage suggests keywords locally and keeps all terms in the final search',async t=>{
  const {search,calls,page}=await fixture(t,feed(item(1,{title:'Khởi công cầu vượt sông ở Cần Thơ'})));
  assert.equal((await search('Cần Thơ cầu vượt sông')).length,1);
  const query='River bridge project in Harbor City receives new funding for safer roads';
  assert.equal(await page.evaluate(q=>window.suggestedTopic(q),query),'river bridge project harbor city receives new funding');
  assert.deepEqual(await search(query),[]);
  assert.equal(calls[1].searchParams.get('q'),query);
  await assert.rejects(search('   '),/Enter a topic/);
  await assert.rejects(search('z'.repeat(241)),/240/);
  assert.equal(calls.length,2);
});

test('coverage rejects invalid XML, oversized feeds and cancelled searches',async t=>{
  const {search,calls,page}=await fixture(t,'<!DOCTYPE html><html>invalid</html>');
  await assert.rejects(search('river bridge'),/Bing News is unavailable/);
  await assert.rejects(page.evaluate(()=>findCoverage('river bridge','https://paper.com',AbortSignal.abort())),/AbortError|aborted/i);
  assert.equal(calls.length,1);
  const huge=await fixture(t,feed(item(1,{excerpt:'z'.repeat(270000)})));
  await assert.rejects(huge.search('river bridge'),/Bing News is unavailable/);
});
