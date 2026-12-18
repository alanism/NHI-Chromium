// Only the panel imports this module. Neither an article nor a search result
// can add a publisher, authorize a new host, or grant NHI reuse rights.
import { editionLinks } from './coverage.js';
import directory from './licensed-editions.json' with {type:'json'};

const clean = value => typeof value === 'string' ? value.replace(/\s+/gu,' ').trim() : '';
const key = s => clean(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const day = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) ? s : '';
const pathKey = url => url.hostname.replace(/^www\./,'') + url.pathname.replace(/\/$/,'');
const nameKey = s => key(clean(s).replace(/^(?:by|por|par) /i,'').replace(/\s+(?:and|y|et|&)\s+/gi,' '));
const label = {full:'Full edition', excerpt:'Excerpt', unknown:'Unverified'};
const languages = {Spanish:'es',French:'fr',Greek:'el',Japanese:'ja',Italian:'it',Chinese:'zh',
  Korean:'ko',Portuguese:'pt',Arabic:'ar',German:'de',Dutch:'nl'};

// Reject suspect fields in their entirety. Never reconstruct a headline from
// location, the tab title, a search suggestion, a form or the public preview.
function publicField(value, page, max) {
  const text = clean(value).normalize('NFKC');
  if (!text || text.length > max || /[<>=@\\#%\u0000-\u001f\u202a-\u202e\u2066-\u2069]|:\/\/|www\.|\b[\w-]+\.[a-z]{2,}\b|[\w-]{32,}/iu.test(text)) return '';
  const privateParts = [...page.searchParams.values(),page.hash.slice(1),page.username,page.password];
  if (privateParts.some(s => s.length >= 3 && key(s) && key(text).includes(key(s)))) return '';
  return text;
}

export function editionPlan({url,headline,author,date}, map = directory) {
  const page = new URL(url);
  const site = NHISites.match(page.hostname);
  const record = site?.mode === 'reader' && map.sources[site.domain];
  if (!record) return {reason:'No verified match found. No partner is listed for this publisher.'};
  headline = publicField(headline,page,240);
  author = publicField(author,page,100);
  if (!headline) return {reason:'Search unavailable. No shareable article headline.'};
  const story = {headline,author,date:day(date),localKey:pathKey(page)};
  const pinned = [], live = [];
  for (const partner of record.partners) {
    if (!partner.enabled || !partner.domainChecked || !partner.domainEvidence ||
        new URL(partner.domainEvidence).origin !== 'https://'+partner.domain ||
        partner.domainEvidence===partner.evidence) continue;
    for (const pair of partner.editions || []) {
      if (pathKey(new URL(pair.original)) !== story.localKey || key(pair.headline) !== key(headline) ||
          (story.date && pair.date && story.date !== pair.date) ||
          (author && pair.author && nameKey(author) !== nameKey(pair.author) &&
           !record.credits.some(c=>key(c)===key(author)))) continue;
      const dest = approvedURL(new URL(pair.url),partner);
      if (dest) pinned.push({partner,url:dest,pair});
    }
    if (partner.scope === 'ongoing' && partner.paths?.length &&
        !pinned.some(p=>p.partner===partner)) live.push(partner);
  }
  if (!live.length && !pinned.length) return {reason:'No verified match found. No eligible partner for this story.'};
  const hosts = [...new Set([...pinned.map(p=>p.partner),...live].map(p=>p.domain))];
  return {story,credits:record.credits,pinned,live,hosts,query:live.length ? [headline,author].filter(Boolean).join(' ') : ''};
}

// Exact HTTPS origins, reviewed article paths only. Discard query strings
// (including tracking and grants), fragments, redirects and shorteners.
function approvedURL(url, partner) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      url.hostname !== partner.domain || /%2f|%5c|%25|%00|;|\/\//i.test(url.pathname)) return;
  const direct = url.origin + url.pathname;
  if (partner.scope === 'article') return direct === partner.evidence ? direct : undefined;
  if (partner.scope !== 'ongoing' || !partner.paths?.some(prefix=>url.pathname.startsWith(prefix))) return;
  if (!/\/[\p{L}\w%.-]{5,}\/?$/u.test(url.pathname) ||
      /\/(?:login|logout|signin|search|redirect|share|gift|subscribe|auth|account|api|settings)(?:\/|$)/i.test(url.pathname)) return;
  return direct;
}

async function partnerHTML(url, signal) {
  const response = await fetch(url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  const limit = 2500000;
  if (!response.ok || !response.body || !/^text\/html\b/i.test(response.headers.get('content-type')) ||
      Number(response.headers.get('content-length')) > limit) throw Error('Unavailable');
  let size = 0, html = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    if ((size += chunk.length) > limit) throw Error('Unavailable');
    html += decoder.decode(chunk,{stream:true});
  }
  // Template contents are inert, including images, frames, styles and scripts.
  // Never attach the fragment, resolve its <base>, or render remote markup.
  const template = document.createElement('template');
  template.innerHTML = html + decoder.decode();
  const lang = /<html\s[^>]*?\blang\s*=\s*["']?([a-z]{2,3})\b/i.exec(html)?.[1];
  return {root:template.content,lang};
}

function metadata(root,pair) {
  const get = selector => clean(root.querySelector(selector)?.getAttribute('content'));
  const meta = name => get('meta[name="'+name+'" i],meta[property="'+name+'" i]');
  const text = selector => clean(root.querySelector(selector)?.textContent);
  const articles = [];
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(script.textContent);
      for (const obj of [parsed].flat()) {
        for (const node of [obj,...(Array.isArray(obj?.['@graph']) ? obj['@graph'] : [])]) {
          if ([node?.['@type']].flat().some(t=>/^(?:Article|NewsArticle|ReportageNewsArticle|BlogPosting)$/i.test(t))) articles.push(node);
        }
      }
    } catch { /* use HTML metadata only */ }
  }
  const article = articles.length === 1 ? articles[0] : {};
  const original = article.translationOfWork || {};
  const title = text('article h1') || text('h1') || clean(article.headline) || meta('og:title').split(' | ')[0];
  if (!title || /^(?:just a moment|security verification|access denied|captcha|checking your browser)/i.test(title)) throw Error('Unavailable');
  const author = meta('author') || [article.author].flat().map(a=>clean(a?.name || a)).filter(Boolean).join(' and ') ||
    text('article [rel="author"],article .byline,.author__name').replace(/^(?:by|por|par)\s*:?\s*/i,'');
  const language = clean(article.inLanguage) || meta('og:locale');
  const date = day((meta('article:published_time') || clean(article.datePublished) ||
    root.querySelector('time[datetime]')?.getAttribute('datetime') || '').slice(0,10));
  const credit = clean(original.publisher?.name) || meta('original-publisher') || meta('dcterms.source') ||
    text('[itemprop="sourceOrganization"],.source-credit,.article-source')
      .replace(/^(?:source|fuente)\s*:\s*/i,'').replace(/\s+traduit de .+$/i,'');
  const originalUrl = clean(original.url || original['@id']) || meta('original-source') ||
    root.querySelector('link[rel="original"],a[rel="original"]')?.getAttribute('href');
  const originalTitle = clean(original.headline || original.name) || meta('original-title');
  const flags = articles.flatMap(a=>[a,...[a.hasPart].flat()]).map(part=>part?.isAccessibleForFree);
  for (const el of root.querySelectorAll('[itemprop="isAccessibleForFree"],meta[name="isAccessibleForFree" i],meta[property="isAccessibleForFree" i]')) {
    flags.push(clean(el.getAttribute('content')));
  }
  const gated = flags.some(f=>String(f).toLowerCase()==='false') ||
    root.querySelector('[class*="paywall" i],[id*="paywall" i],[data-paywall],[data-subscriber-only],.subscriber-only,.premium-content,[data-access="paid"],[class*="regwall" i]') ||
    [...root.querySelectorAll('p,h2,aside,dialog,[role="dialog"],div,span')].some(node =>
      node.childElementCount < 6 && /subscribe to (?:read|continue|unlock|keep reading)|subscribers only|suscr[ií]bete para|exclusivo para suscriptores|réservé aux abonnés/i.test(node.textContent));
  const uncertain = root.querySelector('dialog,[role="dialog"],[aria-modal="true"],[class*="overlay" i],[id*="overlay" i],input[type="password"],[style*="fixed" i],[style*="blur(" i]');
  const open = [article.isAccessibleForFree,get('[itemprop="isAccessibleForFree"]'),meta('isAccessibleForFree')]
    .some(f=>String(f).toLowerCase()==='true') || (pair?.openStatement &&
      [...root.querySelectorAll('article p,main p,article .kg-callout-text')].some(p=>!p.closest('[hidden],[aria-hidden=true]') &&
        clean(p.textContent).includes(pair.openStatement)));
  const access = gated ? 'Subscription required' : !uncertain && open ? 'Open' : 'Unknown';
  const declarations = [meta('translation-type'),text('.edition-type')].map(s=>s.toLowerCase());
  const excerpt = declarations.some(s=>/^(excerpt|extract|excerpted translation|extracto|extrait|abridged)$/.test(s));
  const full = declarations.some(s=>/^(full translation|full edition|traducción íntegra|traduction intégrale)$/.test(s));
  const extent = excerpt===full ? 'unknown' : excerpt ? 'excerpt' : 'full';
  return {title,author,date,credit,originalTitle,originalUrl,access,extent,language};
}

// Check identity before making any completeness claim. Explicit conflicts
// disqualify the candidate. Shared names, similar keywords or length never match.
export function identifyEdition(plan, candidate, facts) {
  const {story,credits} = plan, {partner,pair,url} = candidate;
  if (facts.language && facts.language.toLowerCase().split(/[-_]/)[0]!==languages[partner.language]) return;
  // For an indexed pair the reviewed evidence can be a prose credit, e.g.
  // the translator's footnote. Never override a contrary live credit.
  const credit = facts.credit || pair?.credit;
  const origin = credits.find(c=>key(c)===key(credit));
  if (!origin || (pair && key(pair.credit)!==key(origin))) return;
  if (facts.originalUrl) {
    try { if (pathKey(new URL(facts.originalUrl)) !== story.localKey) return; }
    catch { return; }
  }
  if (facts.originalTitle && key(facts.originalTitle)!==key(story.headline)) return;
  if (pair ? key(facts.title)!==key(pair.title) :
      key(facts.originalTitle || facts.title)!==key(story.headline)) return;
  const expected = pair?.byline || pair?.author || story.author;
  const actual = facts.author;
  if (expected && actual && nameKey(expected)!==nameKey(actual)) return;
  const date = pair?.published || story.date;
  if (date && facts.date && facts.date !== date) return;
  const confirmed = !!(date && facts.date && expected && actual && (story.date || pair?.date));
  const extent = confirmed ? facts.extent : 'unknown';
  return {url,title:facts.title,publisher:partner.publisher,language:partner.language,credit:origin,
    author:actual,date:facts.date,access:facts.access,confirmed,extent:label[extent]};
}

// Reading and translation are separate editorial grants for a reviewed URL.
// No positive permissions are inferred from syndication or schema alone.
function readingCopy(root, item, pair) {
  const rights = pair?.rights;
  if (!item.confirmed || item.access !== 'Open' || rights?.read!==true || !rights.evidence || !rights.checked) return;
  const body = root.querySelector('article [itemprop="articleBody"]');
  if (!body || body.closest('[hidden],[inert],[style],[aria-hidden=true]') ||
      body.querySelector('[hidden],[inert],[style],[aria-hidden=true],form,iframe,script') ||
      root.querySelector('script:not([type="application/ld+json"]),style,link[rel~="stylesheet"],iframe,object,embed')) return;
  // Only the public, static paragraphs, never a schema body or hidden backup.
  const paragraphs = [...body.querySelectorAll(':scope > p')].map(p=>clean(p.textContent)).filter(Boolean);
  if (!paragraphs.length) return;
  return {paragraphs,translate:rights.translate === true,license:rights.evidence,original:pair.original};
}

export async function findEditions(plan, signal) {
  let unavailable = false;
  const candidates = new Map(plan.pinned.map(entry=>[entry.url,entry]));
  if (plan.query) {
    try {
      const links = await editionLinks(plan.query,signal);
      for (const partner of plan.live) {
        let count = 0;
        for (const link of links) {
          const url = approvedURL(link,partner);
          if (!url || candidates.has(url)) continue;
          candidates.set(url,{url,partner});
          if (++count === 3) break;
        }
      }
    } catch { signal.throwIfAborted(); unavailable = true; }
  }
  const rows = [];
  for (const candidate of candidates.values()) {
    signal.throwIfAborted();
    try {
      const {root,lang} = await partnerHTML(candidate.url,signal);
      const facts = metadata(root,candidate.pair);
      // Some multilingual sites retain the shell language on translated
      // pages. An audited title can override that shell, never inLanguage.
      if (lang!==candidate.pair?.documentLanguage) facts.language ||= lang;
      const item = identifyEdition(plan,candidate,facts);
      if (item) rows.push({...item,copy:readingCopy(root,item,candidate.pair)});
    } catch {
      signal.throwIfAborted();
      unavailable = true;
      // A separately reviewed direct link is still useful offline. Never
      // reuse an old access classification or offer a stored reading copy.
      const {pair,partner,url} = candidate;
      if (pair) rows.push({url,title:pair.title,credit:pair.credit,date:pair.published,
        publisher:partner.publisher,language:partner.language,confirmed:false,
        extent:label.unknown,access:'Unknown',offline:true});
    }
  }
  const rank = item => item.extent==='Full edition' ? 0 : item.extent==='Excerpt' ? 1 : item.confirmed ? 2 : 3;
  return {rows:rows.sort((a,b)=>rank(a)-rank(b)),unavailable};
}
