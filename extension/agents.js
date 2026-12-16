// Only the native host dispatches these commands. Keep script arguments as data.
function webURL(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function tabInfo({ id, windowId, active, title, url, pendingUrl }) {
  return { id, windowId, active, title, url: pendingUrl || url };
}

function number(value, min, max) {
  const n = Number(value);
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`Expected an integer from ${min} to ${max}.`);
  }
  return n;
}

export async function runAgent({ command, args }) {
  const arity = { tabs: 0, open: 1, focus: 1, read: 1, reader: 2, links: 1, controls: 1, click: 2, fill: 3, scroll: 2 };
  const paged = command === 'links' || command === 'controls';
  if (!Object.hasOwn(arity, command) || !Array.isArray(args) || !args.every(a => typeof a === 'string') ||
      !(args.length === arity[command] || (paged && args.length === 2))) {
    throw new Error('Invalid arguments. See nhi-ctl --help.');
  }
  const [first, param, text] = args;
  if (command === 'tabs') {
    const tabs = await chrome.tabs.query({});
    return tabs.filter(t => !t.incognito && webURL(t.pendingUrl || t.url)).map(tabInfo);
  }
  if (command === 'open') {
    if (!webURL(first)) throw new Error('Use an HTTP(S) URL without embedded credentials.');
    return tabInfo(await chrome.tabs.create({ url: new URL(first).href }));
  }

  const tab = await chrome.tabs.get(number(first, 0, 2147483647));
  if (tab.incognito || !webURL(tab.pendingUrl || tab.url)) throw new Error('Select a regular web tab.');
  if (command === 'focus') {
    const updated = await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return tabInfo(updated);
  }
  if (tab.pendingUrl || tab.status === 'loading') throw new Error('Page is loading. Retry when ready.');
  if (command === 'read' || command === 'reader') {
    if (command === 'reader' && !['on', 'off'].includes(param)) throw new Error('Use reader TAB on|off.');
    const message = command === 'read' ? { type: 'capture' } : { type: 'reader', enabled: param === 'on' };
    return chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
  }

  let arg = param;
  if (paged) arg = number(param ?? '0', 0, 1_000_000);
  if (command === 'scroll') arg = number(param, -1_000_000, 1_000_000);
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, world: 'ISOLATED',
    func: pageAction, args: [tab.url, command, arg, text ?? ''],
  });
  if (!frame?.result) throw new Error('Page unavailable. List tabs again.');
  if (frame.result.error) throw new Error(frame.result.error);
  return frame.result;
}

// This self-contained function runs in the top frame's isolated world. Handles
// are scoped to the current document and expire on relisting or navigation.
function pageAction(url, command, arg, text) {
  if (location.href !== url) return { error: 'Page changed. List tabs again.' };
  const reader = globalThis.NHIReader?.scroller();
  const root = reader || document;
  if (command === 'scroll') {
    const target = reader || document.scrollingElement;
    target.scrollBy({ top: arg, behavior: 'instant' });
    return { top: target.scrollTop, height: target.scrollHeight, reader: !!reader };
  }

  function describe(el) {
    if (!el?.isConnected || !root.contains(el) ||
        el.closest('[inert], [hidden], [aria-hidden="true"], [aria-disabled="true"], [data-nhi-ui]') ||
        el.matches(':disabled') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    const name = (el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
      (el.matches('button, a') ? el.innerText : el.placeholder) || el.title || el.name || '')
      .trim().replace(/\s+/g, ' ').slice(0, 160);
    if (el instanceof HTMLAnchorElement) {
      if (['http:', 'https:'].includes(el.protocol) && !el.username && !el.password && !el.hasAttribute('download')) {
        return { kind: 'link', name, url: el.href };
      }
      return;
    }
    if (reader) return;
    if (el.matches('button, input[type="button"], input[type="submit"]')) return { kind: 'button', name };
    if (!['text', 'search', 'textarea'].includes(el.type) || el.readOnly ||
        getComputedStyle(el).webkitTextSecurity !== 'none') return;
    const hints = [el.autocomplete, el.name, el.id, el.placeholder, name].join(' ');
    if (/pass(w|code)|passwd|secret|token|one.?time|\botp\b|\bpin\b|cc-|card|cv[vn]|cvc|security.?code|api.?key/i.test(hints)) return;
    return { kind: 'field', name };
  }

  const cache = globalThis.__nhiAgentHandles ??= { links: new Map(), controls: new Map() };
  if (command === 'links' || command === 'controls') {
    if (reader && command === 'controls') return { error: 'Use reader TAB off to access site controls.' };
    const selector = command === 'links' ? 'a[href]' : 'button, input, textarea';
    const handles = cache[command];
    handles.clear();
    const items = [];
    let count = 0;
    for (const el of root.querySelectorAll(selector)) {
      const info = describe(el);
      if (!info || count++ < arg) continue;
      if (items.length === 100) return { items, next: arg + 100 };
      const handle = crypto.getRandomValues(new Uint32Array(4)).join('-');
      handles.set(handle, { el, info, url });
      items.push({ handle, ...info });
    }
    return { items, next: null };
  }

  const saved = cache.links.get(arg) || cache.controls.get(arg);
  if (!saved || saved.url !== url || JSON.stringify(describe(saved.el)) !== JSON.stringify(saved.info)) {
    return { error: 'Stale or unknown handle. List links or controls again.' };
  }
  const { el, info } = saved;
  if (command === 'click') {
    el.click();
  } else if (command === 'fill' && info.kind === 'field') {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    return { error: 'Only ordinary text fields support fill.' };
  }
  return { ok: true };
}
