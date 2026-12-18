// Only the query in the review field goes to Bing. The original page URL
// stays local so we can omit the same publisher from the results.
const endpoint = 'https://www.bing.com/news/search';
const limit = 256 * 1024;
const unavailable = 'Bing News is unavailable. Please try again later.';
const segmenter = new Intl.Segmenter(undefined,{granularity:'word'});
const stop = new Set(('a an and are as at be by for from has how in is it its of on or that the this to was ' +
  'what when where which who why will with about after before into over says news report live updates').split(' '));

function terms(text) {
  const words = new Set();
  for (const {segment,isWordLike} of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (isWordLike && !stop.has(segment)) words.add(segment);
  }
  return words;
}

// Group regional subdomains of a publication, including common country-code
// suffixes such as co.uk and com.au. This is a dedupe heuristic, not a trust check.
function publication(host) {
  const labels = host.replace(/\.$/,'').split('.');
  const cc = labels.at(-1).length === 2 && /^(?:co|com|net|org|gov|edu)$/.test(labels.at(-2));
  return labels.slice(cc ? -3 : -2).join('.');
}

function destination(value) {
  if (!value || value.length > 5000) return;
  try {
    let url = new URL(value);
    // RSS uses http://www.bing.com/news/apiclick.aspx?...&url=https%3a...
    // Read the destination locally. Never fetch the tracking redirect.
    if (['www.bing.com','bing.com'].includes(url.hostname) && url.pathname === '/news/apiclick.aspx' &&
        /^https?:$/.test(url.protocol)) url = new URL(url.searchParams.get('url'));
    const host = url.hostname.replace(/\.$/,'');
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i.test(host) ||
        /(?:^|\.)(?:bing\.com|localhost|local|internal|home|lan|onion|invalid|home\.arpa)$/.test(host)) return;
    url.hash = '';
    return url;
  } catch { return; }
}

function plain(value, max) {
  // XML text may still contain literal HTML from a CDATA snippet. Do not
  // create an HTML document or allow remote resources to load.
  return value.slice(0,max*8).replace(/<[^<>]*>/g,' ').replace(/&(?:amp|quot|apos|nbsp|#39);/gi,s =>
    ({'&amp;':'&','&quot;':'"','&apos;':"'",'&#39;':"'",'&nbsp;':' '})[s.toLowerCase()])
    .replace(/[<>\u202a-\u202e\u2066-\u2069]/gu,'').replace(/\s+/gu,' ').trim().slice(0,max);
}

async function readFeed(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit)
    throw Error(unavailable);
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > limit) throw Error(unavailable);
    text += decoder.decode(bytes,{stream:true});
  }
  text += decoder.decode();
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error(unavailable);
  const xml = new DOMParser().parseFromString(text,'application/xml');
  if (xml.querySelector('parsererror') || !xml.querySelector('rss > channel')) throw Error(unavailable);
  return [...xml.querySelectorAll('rss > channel > item')].slice(0,40);
}

// Suggest short terms once. The reader sees and can change every word sent.
export function suggestedTopic(headline) {
  const text = headline.replace(/\s+/gu,' ').trim().slice(0,240);
  const keys = terms(text);
  return keys.size > 8 ? [...keys].slice(0,8).join(' ') : text;
}

async function newsFeed(query, signal) {
  const url = new URL(endpoint);
  url.searchParams.set('q',query);
  url.searchParams.set('format','rss');
  const timeout = AbortSignal.timeout(10000);
  let items;
  try {
    signal?.throwIfAborted();
    const response = await fetch(url,{
      credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', cache:'no-store',
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
    });
    items = await readFeed(response);
  } catch {
    signal?.throwIfAborted();
    throw Error(unavailable);
  }
  return items;
}

// Licensed editions must check each candidate independently. Do not collapse
// results by outlet, require English keywords or use RSS snippets as evidence.
export async function editionLinks(query, signal) {
  const items = await newsFeed(query, signal);
  return items.map(item => destination(item.querySelector('link')?.textContent.trim())).filter(Boolean);
}

export async function findCoverage(topic, sourceURL, signal) {
  const query = String(topic ?? '').replace(/\s+/gu,' ').trim();
  if (!query || query.length > 240) throw Error('Enter a topic of up to 240 characters.');
  const keys = terms(query);
  if (!keys.size) throw Error('Try a name, place or more specific topic.');
  const original = publication(new URL(sourceURL).hostname);
  const items = await newsFeed(query, signal);
  const rows = [], titles = new Set(), sources = new Set(), domains = new Set([original]);
  // Require both words in a two-word name, but allow some variation for a headline.
  const required = keys.size <= 2 ? keys.size : Math.min(4,Math.ceil(keys.size/2));
  for (const item of items) {
    const field = name => [...item.children].find(el=>el.localName.toLowerCase()===name)?.textContent.trim() || '';
    const target = destination(field('link'));
    if (!target) continue;
    const domain = publication(target.hostname);
    const title = plain(field('title'),220);
    const source = plain(field('source'),100) || domain;
    const key = source.toLowerCase().replace(/ on msn$/,'');
    const headline = title.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    if (!headline || domains.has(domain) || titles.has(headline) || sources.has(key)) continue;
    const excerpt = plain(field('description'),500);
    const found = terms(title + ' ' + excerpt);
    const matches = [...keys].filter(k=>found.has(k)).length;
    if (matches < required) continue;
    const timestamp = Date.parse(field('pubdate'));
    rows.push({title,source,url:target.href,excerpt,date:Number.isFinite(timestamp) ?
      new Date(timestamp).toISOString().slice(0,10) : ''});
    domains.add(domain);
    titles.add(headline);
    sources.add(key);
    if (rows.length === 5) break;
  }
  return rows;
}
