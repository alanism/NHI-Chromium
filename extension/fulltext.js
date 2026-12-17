// Fetch a bounded full-text copy without credentials or a referrer. HTML
// parsing stays in the content script; this module only validates URLs,
// cleans tracking parameters and moves response text.

export const maxHtml = 4 * 1024 * 1024;
const maxJson = 256 * 1024;
const htmlType = /^(?:text\/html|application\/xhtml\+xml)\b/i;
const jsonType = /^application\/json\b/i;
const tracking = new Set(['gclid','gclsrc','gbraid','wbraid','gad_source','fbclid','msclkid','dclid','yclid',
  'igshid','mc_cid','mc_eid','srsltid','twclid','ttclid','_ga','_gl','_hsenc','_hsmi','vero_id','wickedid',
  'oly_enc_id','oly_anon_id','rb_clickid','mkt_tok','smid']);
const trackingPrefix = /^(?:utm_[a-z0-9_]+|at_[a-z0-9_]+|pk_[a-z0-9_]+|mtm_[a-z0-9_]+|hsa_[a-z0-9_]+)$/i;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i;
const privateHost = /(?:^|\.)(?:localhost|local|localdomain|internal|home|lan|onion|invalid|home\.arpa|nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|traefik\.me)$/i;

// Keep a public article address, drop fragments and known campaign parameters.
export function cleanUrl(value) {
  try {
    if (typeof value !== 'string' || value.length > 4096) return null;
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/\.$/,'');
    if (host.length > 253 || !domain.test(host) || privateHost.test(host)) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (tracking.has(key.toLowerCase()) || trackingPrefix.test(key)) url.searchParams.delete(key);
    }
    url.hash = '';
    return url.href;
  } catch { return null; }
}

// Accept only an Internet Archive snapshot address from the availability API
// and request the raw archived document with the id_ modifier (no toolbar).
export function snapshotUrl(value) {
  const match = typeof value === 'string' &&
    value.match(/^https?:\/\/(?:www\.)?web\.archive\.org\/web\/(\d{14})\/(https?:\/\/.+)$/i);
  if (!match) return null;
  return 'https://web.archive.org/web/' + match[1] + 'id_/' + match[2].replace(/#.*$/, '');
}

// The archived target inside a snapshot must be the same article that was
// requested. A mismatched target is rejected instead of shown as this story.
function sameArticle(snapshot, requested) {
  try {
    const archived = new URL(snapshot.slice(snapshot.indexOf('id_/') + 4));
    const article = new URL(requested);
    return archived.hostname === article.hostname &&
      archived.pathname.replace(/\/$/,'') === article.pathname.replace(/\/$/,'');
  } catch { return false; }
}

async function readLimited(response, limit) {
  if (!response.body) return null;
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  const decoder = new TextDecoder();
  let text = '', size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) return null;
      text += decoder.decode(chunk, {stream:true});
    }
  } catch { return null; }
  text += decoder.decode();
  return text;
}

async function readHtml(response, limit) {
  if (!htmlType.test((response.headers.get('content-type') || '').trim())) return null;
  return readLimited(response, limit);
}

// The public Google Translate proxy (no account, no key). Google's servers
// fetch the article and return a proxy copy, so the publisher sees Google's
// network instead of this browser. Dots become dashes and dashes double.
export function translateUrl(value) {
  const url = cleanUrl(value);
  if (!url) return null;
  try {
    const target = new URL(url);
    const label = target.hostname.replace(/-/g,'--').replace(/\./g,'-');
    if (label.length > 63) return null;
    const proxy = new URL('https://' + label + '.translate.goog' + target.pathname + target.search);
    proxy.searchParams.set('_x_tr_sl', 'auto');
    proxy.searchParams.set('_x_tr_tl', 'en');
    proxy.searchParams.set('_x_tr_hl', 'en');
    return proxy.href;
  } catch { return null; }
}

// Ask the Internet Archive for the closest snapshot, then fetch its raw HTML.
// The publisher is not contacted on this route. Any failure returns null so
// the caller can fall back.
export async function fetchArchived(value, {fetcher = fetch, timeout = 6000} = {}) {
  const url = cleanUrl(value);
  if (!url) return null;
  try {
    const api = new URL('https://archive.org/wayback/available');
    api.searchParams.set('url', url);
    const meta = await fetcher(api.href, {credentials:'omit', referrerPolicy:'no-referrer',
      cache:'no-store', redirect:'error', signal:AbortSignal.timeout(timeout)});
    if (!meta.ok || !jsonType.test(meta.headers.get('content-type') || '')) return null;
    const text = await readLimited(meta, maxJson);
    if (!text) return null;
    const closest = JSON.parse(text)?.archived_snapshots?.closest;
    if (closest?.available !== true || String(closest.status) !== '200') return null;
    const snapshot = snapshotUrl(closest.url);
    if (!snapshot || !sameArticle(snapshot, url)) return null;
    // Browser extension fetches cannot inspect a manual redirect target, so
    // redirects fail instead of bypassing URL validation.
    const response = await fetcher(snapshot, {credentials:'omit', referrerPolicy:'no-referrer',
      cache:'no-store', redirect:'error', signal:AbortSignal.timeout(timeout)});
    if (!response.ok) return null;
    const html = await readHtml(response, maxHtml);
    return html ? {source:'archive', html} : null;
  } catch { return null; }
}

// Fetch through Google's Translate proxy. Google sees the article address and
// returns the proxy page; nothing is submitted or stored by this extension.
export async function fetchTranslated(value, {fetcher = fetch, timeout = 9000} = {}) {
  const proxy = translateUrl(value);
  if (!proxy) return null;
  try {
    const response = await fetcher(proxy, {credentials:'omit', referrerPolicy:'no-referrer',
      cache:'no-store', redirect:'error',
      headers:{Accept:'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'},
      signal:AbortSignal.timeout(timeout)});
    if (!response.ok) return null;
    const html = await readHtml(response, maxHtml);
    return html ? {source:'translate', html} : null;
  } catch { return null; }
}

// Fetch the article directly once, anonymously: no cookies, no referrer and
// no script execution. The publisher still sees the request's IP address.
export async function fetchAnonymous(value, {fetcher = fetch, timeout = 8000} = {}) {
  const url = cleanUrl(value);
  if (!url) return null;
  try {
    const response = await fetcher(url, {credentials:'omit', referrerPolicy:'no-referrer',
      cache:'no-store', redirect:'error',
      headers:{Accept:'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'},
      signal:AbortSignal.timeout(timeout)});
    if (!response.ok) return null;
    const html = await readHtml(response, maxHtml);
    return html ? {source:'anonymous', html} : null;
  } catch { return null; }
}

export function fetchCopy(route, value, options) {
  if (route === 'archive') return fetchArchived(value, options);
  if (route === 'translate') return fetchTranslated(value, options);
  if (route === 'anonymous') return fetchAnonymous(value, options);
  return Promise.resolve(null);
}
