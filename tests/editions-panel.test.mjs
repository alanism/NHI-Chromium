import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {attachPanel} from './panel-driver.mjs';

const brin = 'https://www.ft.com/content/7ec715e0-e1f3-42d4-89d1-d5ee9f63baa0';
const spanish = 'https://www.df.cl/internacional/ft/la-transformacion-de-google-de-la-mano-de-sergey-brin';
const spanishTitle = 'La transformación de Google de la mano de Sergey Brin';
const title = 'Sergey Brin’s remaking of Google';
const date = '2026-12-17';
const byline = 'Alex Rivera';
const privateQuery = '?gift=NEVER_SHARE&account=PRIVATE_USER#HISTORY_STAYS_HERE';
const story = 'A new crossing for the river';
const original = 'https://www.ft.com/content/river';
const example = 'https://editions.test/articles/';
const live = process.env.NHI_LIVE_DF === '1';
const gate = '<div class="paywall">Subscribe to unlock this article</div>';
const source = (heading,author) => '<!doctype html><meta charset="utf-8"><title>Subscribe to read</title>' +
  '<meta property="article:published_time" content="'+date+'"><meta name="author" content="'+author+'">' +
  '<main><article><h1><blockquote>'+heading+'</blockquote></h1>'+gate+'<input value="PRIVATE_USER"></article></main>';
const options = ['excerpt','full','overlay','fixed','unknown','permission'];
const name = id => 'Un nuevo puente para el río · '+id;
const partner = {
  publisher:'Ediciones',domain:'editions.test',scope:'ongoing',language:'Spanish',
  enabled:true,paths:['/articles/'],domainEvidence:'https://editions.test/about',domainChecked:date,
  editions:options.map(id=>({original,headline:story,author:byline,date,url:example+id,title:name(id),
    published:date,credit:'Financial Times',...(id==='permission'? {} :
      {rights:{read:true,translate:id!=='excerpt',checked:date,evidence:'https://editions.test/license'}})}))
};
function edition(id) {
  const metadata = {'@type':'NewsArticle',datePublished:date,author:{name:byline},
    translationOfWork:{headline:story,publisher:{name:'Financial Times'}}};
  if (id!=='unknown') metadata.isAccessibleForFree = true;
  if (id==='unrelated') metadata.translationOfWork.headline = 'A different story from the same writer';
  return '<meta name="translation-type" content="'+(id==='excerpt'?'excerpt':id==='unknown'?'unspecified':'full translation')+'">' +
    '<script type="application/ld+json">'+JSON.stringify(metadata)+'</script><article><h1>'+name(id)+'</h1>' +
    '<div itemprop="articleBody"><p>El puente abre mañana.</p>'+(id==='excerpt'?'':'<p>El primer tren llega a las nueve.</p>')+'</div></article>'+
    (id==='overlay'?gate+'<img src="https://tracker.test/NEVER_SHARE"><iframe src="https://tracker.test/spy"></iframe>':'')+
    (id==='fixed'?'<div style="position:fixed"><span>Subscribe to read</span></div>':'');
}

test('installed extension · gated page → consent → licensed edition → Reader and translation', {timeout:55000}, async t=>{
  const dir = await mkdtemp(join(tmpdir(),'nhi-licensed-'));
  let context;
  t.after(async()=>{await context?.close();await rm(dir,{recursive:true,force:true,maxRetries:5});});
  const profile=join(dir,'profile'), dist=join(dir,'dist-extension');
  await mkdir(join(dir,'scripts'));
  await cp('scripts/build.mjs',join(dir,'scripts/build.mjs'));
  await cp('extension',join(dir,'extension'),{recursive:true});
  await symlink(resolve('node_modules'),join(dir,'node_modules'),'junction');
  execFileSync(process.execPath,['scripts/build.mjs','--extension','--plex-only'],{cwd:dir});
  // Keep the real FT route unchanged. Additional grants exist only in this
  // disposable copy, for an isolated .test partner on a different story.
  const file = join(dist,'licensed-editions.json');
  const map = JSON.parse(await readFile(file,'utf8'));
  const openPair=map.sources['404media.co'].partners[0].editions[0];
  for (const pair of partner.editions) map.sources['ft.com'].partners.push({
    ...partner,scope:'article',evidence:pair.url,editions:[pair]});
  await writeFile(file,JSON.stringify(map));
  const host = join(dir,'offline.mjs');
  await writeFile(host,`#!/usr/bin/env node
globalThis.fetch = async (url,options) => {
  const body=JSON.parse(options.body);
  if (body.text?.format?.name !== 'article_translation' || /NEVER_SHARE|PRIVATE_USER|https:|HISTORY_STAYS_HERE/.test(options.body)) throw Error('Unexpected request');
  const {segments}=JSON.parse(body.input[0].content);
  const translations=segments.map(({id,text})=>({id,text:'English '+text}));
  return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({translations})}]}]});
};
await import(${JSON.stringify(pathToFileURL(resolve('host/native.mjs')).href)});
`,{mode:0o700});
  execFileSync(process.execPath,['scripts/register.mjs',profile,host]);
  context = await chromium.launchPersistentContext(profile,{
    executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/lib/chromium/chromium',
    headless:true,chromiumSandbox:true,viewport:null,ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',DEEPSEEK_API_KEY:'sk-offline'},
    args:['--ozone-platform=headless','--disable-gpu','--window-size=1350,960','--force-device-scale-factor=1',
      '--disable-background-networking','--no-first-run','--load-extension='+dist]
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
  await worker.evaluate(()=>chrome.storage.local.set({askProvider:'deepseek',readerSettings:{decisions:false}}));
  const page = context.pages()[0];
  const start = 'https://example.test/welcome';
  const body = new Map([[start,'<title>Welcome</title><main>Welcome</main>'],[brin,source(title,'')],[original,source(story,byline)]]);
  await page.route('**/*',r=> {
    const url = new URL(r.request().url());
    const html = body.get(url.origin+url.pathname);
    return html ? r.fulfill({contentType:'text/html',body:html}) : r.abort();
  });
  await page.goto(start);
  await page.keyboard.press('Alt+Shift+a');
  const {run,log,on,send} = await attachPanel(context,page);
  const click = sel=>run('document.querySelector('+JSON.stringify(sel)+').click()');
  const value = sel=>run('document.querySelector('+JSON.stringify(sel)+').innerText');
  const until = async expr=>{
    for(let i=0;i<170;i++) {
      if (await run(expr)) return;
      await delay(65);
    }
    assert.fail(expr+' timed out. '+await value('#coverage')+' '+JSON.stringify(log).slice(0,500));
  };
  const requests = [];
  let mode = 'found';
  on('Fetch.requestPaused',async({requestId,request})=>{
    requests.push(request);
    const u=new URL(request.url);
    const respond=(s,type='text/html')=>send('Fetch.fulfillRequest',{requestId,responseCode:200,
      responseHeaders:[{name:'Content-Type',value:type}],body:Buffer.from(s).toString('base64')});
    if (request.url===spanish) {
      if (mode==='unavailable') return send('Fetch.failRequest',{requestId,errorReason:'Failed'});
      if (live) return send('Fetch.continueRequest',{requestId});
      return respond('<meta name="author" content="Financial Times"><h1>'+spanishTitle+'</h1>'+
        '<script type="application/ld+json">{"@type":"NewsArticle","datePublished":"'+date+'T11:54:13Z","isAccessibleForFree":false}</script>');
    }
    if (request.url===openPair.url) {
      if (process.env.NHI_LIVE_404==='1') return send('Fetch.continueRequest',{requestId});
      return respond('<html lang="en"><meta name="author" content="'+openPair.author+'"><meta property="article:published_time" content="'+openPair.published+'">'+
        '<article><h1>'+openPair.title+'</h1><p>'+openPair.openStatement+'</p></article></html>');
    }
    if (u.hostname==='www.courrierinternational.com') {
      const pair=map.sources['scmp.com'].partners[0].editions[0];
      return respond('<html lang="fr"><meta name="author" content="'+pair.author+'"><meta property="article:published_time" content="'+pair.published+'">'+
        '<h1>'+pair.title+'</h1><div>Source : <a>South China Morning Post</a> Traduit de l’anglais</div><div>Réservé aux abonnés</div></html>');
    }
    if (u.hostname==='www.bing.com' && mode!=='unavailable') {
      const links = mode==='found'?['unrelated','confirmed']:[];
      return respond('<rss><channel>'+links.map(id=>'<item><link>https://www.df.cl/internacional/ft/'+id+'?gift=REMOVE_ME</link></item>').join('')+
        '<item><link>https://www.df.cl.fake.test/internacional/ft/attack</link></item>'+
        '<item><link>https://www.df.cl/account/settings</link></item></channel></rss>','application/xml');
    }
    if (u.hostname==='www.df.cl' || u.hostname==='editions.test') return respond(edition(u.pathname.split('/').pop()));
    return send('Fetch.failRequest',{requestId,errorReason:'Failed'});
  });
  await send('Fetch.enable',{patterns:[{urlPattern:'https://*/*'}]});
  await context.addCookies(['www.df.cl','www.bing.com','editions.test'].map(domain=>({
    name:'testcookie',value:'PRIVATE_USER',url:'https://'+domain})));
  await page.goto(brin+privateQuery);
  await until('!document.querySelector("#full-options").hidden');
  await click('#full-options summary');
  assert.deepEqual(requests,[]);
  await click('#edition-find');
  await until('!document.querySelector("#edition-review").hidden');
  assert.match(await value('#edition-review'),/www\.df\.cl/);
  assert.doesNotMatch(await value('#edition-review'),/bing|gift|private_user/i);
  assert.deepEqual(requests,[]);
  await click('#edition-cancel');
  assert.deepEqual(requests,[]);
  const search = async()=>{
    await click('#edition-find');
    await until('!document.querySelector("#edition-review").hidden');
    await click('#edition-confirm');
    await until('document.querySelector("#edition-find").textContent==="Find licensed editions"');
  };
  await search();
  assert.deepEqual(requests.map(r=>r.url),[spanish]);
  const result = await value('#edition-list');
  assert.ok(result.includes(spanishTitle),result+' '+await value('#edition-status'));
  assert.match(result,/Diario Financiero · Spanish\s*Credit · Financial Times[\s\S]*Unverified\s*Subscription required/);
  assert.equal(await run('document.querySelector("#edition-list a").href'),spanish);
  assert.equal(await run('document.querySelectorAll("#edition-list button").length'),0);
  if (process.env.NHI_PANEL_SHOT) {
    const {data}=await send('Page.captureScreenshot',{format:'png'});
    await writeFile(process.env.NHI_PANEL_SHOT,Buffer.from(data,'base64'));
  }
  async function navigate(url,headline,author=byline) {
    body.set(url,source(headline,author));
    await page.goto(url+privateQuery);
    await until('!document.querySelector("#full-options").open && document.querySelector("#coverage-topic").value==='+JSON.stringify(headline));
    await click('#full-options summary');
    assert.equal(await value('#edition-list'),'');
  }
  await navigate(original,story);
  await search();
  const rows = await run('[...document.querySelectorAll("#edition-list li")].map(n=>({text:n.innerText,actions:[...n.querySelectorAll("button")].map(b=>b.textContent)}))');
  assert.equal(rows.length,7,JSON.stringify(rows));
  assert.ok(rows[0].text.includes('Full edition'));
  assert.match(rows.at(-1).text,/Unverified\s*Unknown/);
  assert.match(rows.at(-2).text,/Excerpt\s*Open/);
  assert.deepEqual(rows.find(r=>r.text.includes('· full')).actions,['Read in NHI','Translate']);
  assert.deepEqual(rows.at(-2).actions,['Read in NHI']);
  for (const id of ['overlay','fixed','unknown','permission','confirmed']) assert.deepEqual(rows.find(r=>r.text.includes('· '+id)).actions,[]);
  assert.ok(!rows.some(r=>r.text.includes('unrelated')));
  assert.ok(rows.find(r=>r.text.includes('overlay')).text.includes('Subscription required'));
  assert.ok(rows.find(r=>r.text.includes('fixed')).text.includes('Subscription required'));
  assert.equal(await run('document.querySelector("#edition-list a").rel'),'noopener noreferrer');
  const query = new URL(requests[1].url);
  assert.deepEqual([...query.searchParams],[['q',story+' '+byline],['format','rss']]);
  assert.equal(query.hostname,'www.bing.com');
  assert.equal(requests.length,10);
  assert.doesNotMatch(JSON.stringify(requests),/NEVER_SHARE|PRIVATE_USER|HISTORY_STAYS_HERE|REMOVE_ME|tracker.test|www.ft.com|fake.test|account\/settings/i);
  for (const req of requests) {
    assert.equal(req.method,'GET');
    assert.doesNotMatch(Object.keys(req.headers).join(' '),/cookie|referer|authorization/i);
  }
  await click('#edition-list li:first-child button');
  assert.match(await value('.edition-reader'),/El primer tren/);
  await click('.edition-reader button');
  await click('#edition-list li:first-child button:last-of-type');
  await until('document.querySelector(".edition-reader").open');
  assert.match(await value('.edition-reader'),/English · AI translation/);
  assert.match(await value('.edition-reader'),/Financial Times/);
  assert.equal(await run('document.querySelector(".edition-reader a").href'),example+'full');
  await click('.edition-reader button');
  mode='empty';
  await navigate(original+'-empty','No matching edition');
  await search();
  assert.equal(await value('#edition-status'),'No verified match found.');
  mode='unavailable';
  await search();
  assert.match(await value('#edition-status'),/^Search unavailable/);
  await navigate(brin,title,'');
  await search();
  assert.match(await value('#edition-status'),/^Search unavailable/);
  assert.equal(await run('document.querySelector("#edition-list a").href'),spanish);
  assert.equal(await run('document.querySelectorAll("#edition-list button").length'),0);
  const french = map.sources['scmp.com'].partners[0].editions[0];
  // A reviewed publication lag is valid, even across different months.
  body.set(french.original,source(french.headline,french.author).replace(date,french.date));
  await page.goto(french.original+privateQuery);
  await until('!document.querySelector("#full-options").open && !document.querySelector("#full-options").hidden');
  await click('#full-options summary');
  await search();
  assert.match(await value('#edition-list'),/South China Morning Post[\s\S]*Subscription required/);
  assert.equal(requests.at(-1).url,french.url);
  body.set(openPair.original,source(openPair.headline,openPair.author).replace(date,openPair.date));
  await page.goto(openPair.original+privateQuery);
  await until('!document.querySelector("#full-options").open && !document.querySelector("#full-options").hidden');
  await click('#full-options summary');
  await search();
  assert.match(await value('#edition-list'),/404 Media[\s\S]*Unverified\s*Open\s+Open source/);
  assert.equal(await run('document.querySelectorAll("#edition-list button").length'),0);
  assert.equal(requests.at(-1).url,openPair.url);
  const before=requests.length;
  await navigate(original+'-private','Gift NEVER_SHARE','PRIVATE_USER');
  await click('#edition-find');
  await until('document.querySelector("#edition-status").textContent.includes("No shareable")');
  assert.equal(requests.length,before);
});
