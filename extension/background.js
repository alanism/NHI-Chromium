import { fonts, handwriting } from './catalogue.js';
import { runAgent } from './agents.js';
import { showMode, openPanel, switchMode } from './toolbar.js';
import { restorePrivacy } from './privacy.js';
import { fetchCopy } from './fulltext.js';

const pending = new Map();
const fetchingFulltext = new Set();
const standalone = Boolean(chrome.runtime.getManifest().chrome_url_overrides?.newtab);
const hostError = standalone
  ? 'NHI disconnected. Close this browser and restart it with nhi-chromium.'
  : 'The NHI helper is unavailable. Run node scripts/install-extension.mjs in your NHI folder, then reopen this panel.';
let channel;
function connect() {
  if (channel) return channel;
  const port = chrome.runtime.connectNative('org.nhi.chromium');
  channel = port;
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    channel = null;
    for (const resolve of pending.values()) resolve({error:hostError});
    pending.clear();
  });
  port.onMessage.addListener(async message => {
    const {type, id} = message;
    if (type === 'agent') {
      const reply = {type:'agent-result', id};
      try { reply.result = await runAgent(message); }
      catch (e) { reply.error = e.message; }
      if (port === channel) port.postMessage(reply);
    } else if (type === 'reply') {
      pending.get(id)?.(message);
      pending.delete(id);
    }
  });
  return port;
}

async function fontData(id) {
  const faces = id === 'handwriting' ? handwriting : fonts.find(f => f.id === id)?.faces;
  if (!faces) return [];
  return Promise.all(faces.map(async ({file, weight, style, unicodeRange}) => {
    const response = await fetch(chrome.runtime.getURL('fonts/' + file));
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return {weight,style,unicodeRange,data:btoa(binary)};
  }));
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (msg.type === 'font') {
    fontData(msg.id).then(reply).catch(() => reply(null));
    return true;
  }
  if (msg.type === 'open-panel' && sender.tab) {
    openPanel(sender.tab).then(reply);
    return true;
  }
  if (msg.type === 'reader-shortcuts' && sender.tab) {
    chrome.commands.getAll().then(commands => reply(commands
      .filter(c => !c.shortcut && ['panel','reader'].includes(c.name))
      .map(c => c.name)));
    return true;
  }
  if (msg.type === 'reader-state' && sender.tab && sender.frameId === 0) {
    showMode(sender.tab.id, msg.active).catch(()=>{});
    return;
  }
  // Only the top-level content script can request a structural page check.
  // All general AI requests, credentials and cancellation remain panel-only.
  if (msg.type === 'decide' && sender.tab && sender.frameId === 0 &&
      /^https?:/.test(sender.url) && !sender.tab.incognito) {
    const id = crypto.randomUUID();
    pending.set(id,reply);
    try { connect().postMessage({type:'decide',id,signals:msg.signals}); }
    catch {
      pending.delete(id);
      reply({result:{decision:'original'}});
    }
    return true;
  }
  // A gated top-level page may request a credential-free full-text copy.
  // The background worker is the only place with cross-origin fetch access.
  if (msg.type === 'fulltext' && sender.tab && sender.frameId === 0 && /^https?:/.test(sender.url)) {
    let allowed = ['archive','translate','anonymous'].includes(msg.route);
    try { allowed = allowed && new URL(msg.url).host === new URL(sender.url).host; }
    catch { allowed = false; }
    if (!allowed) return reply({error:'No copy available.'});
    // Key by document and route so a slow fetch on one page cannot block the
    // next page or the fallback route after navigation.
    const key = [sender.tab.id, sender.documentId ?? sender.url, msg.route].join('\n');
    if (fetchingFulltext.has(key)) return reply({error:'No copy available.'});
    fetchingFulltext.add(key);
    fetchCopy(msg.route, msg.url).then(copy =>
      reply(copy ? {source:copy.source, html:copy.html} : {error:'No copy available.'}))
      .catch(() => reply({error:'No copy available.'}))
      .finally(() => fetchingFulltext.delete(key));
    return true;
  }
  if (sender.url !== chrome.runtime.getURL('panel.html')) return;
  if (msg.type === 'cancel') {
    if (pending.has(msg.id)) channel?.postMessage(msg);
    return;
  }
  if (!['status','configure','ask','highlight','coverage','translate'].includes(msg.type)) return;
  const id = msg.id || crypto.randomUUID();
  if (pending.has(id)) return;
  try {
    pending.set(id, reply);
    connect().postMessage({...msg,id});
  } catch {
    pending.delete(id);
    reply({error:hostError});
  }
  return true;
});
chrome.action.onClicked.addListener(switchMode);
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'reader') switchMode(tab);
  if (command === 'panel' && tab?.id) openPanel(tab);
});

// On a fresh profile the first URL can finish loading before Chromium has
// registered our declarative scripts. Repair only ordinary, loaded web tabs
// with no listener. The content script guards against duplicate registration.
const checking = new Set();
async function ensureReader(tab) {
  if (tab.status !== 'complete' || tab.discarded || tab.incognito ||
      !/^https?:\/\//.test(tab.url) || checking.has(tab.id)) return;
  checking.add(tab.id);
  try {
    const state = await chrome.tabs.sendMessage(tab.id, {type:'status'}, {frameId:0}).catch(() => null);
    if (state) return showMode(tab.id, state.active).catch(()=>{});
    await chrome.scripting.executeScript({
      target: {tabId:tab.id, frameIds:[0]}, world:'ISOLATED',
      files: chrome.runtime.getManifest().content_scripts.flatMap(group => group.js),
    });
  } catch {
    // The tab may have closed, navigated, or contain a restricted browser page.
  } finally {
    checking.delete(tab.id);
  }
}
chrome.tabs.onUpdated.addListener((_, change, tab) => {
  if (change.status === 'complete') void ensureReader(tab);
});
chrome.tabs.query({status:'complete', url:['http://*/*', 'https://*/*']})
  .then(tabs => tabs.forEach(ensureReader));

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:false});
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onInstalled.addListener(restorePrivacy);
connect();

// A fresh profile can finish its initial Chromium new tab before the unpacked
// extension is installed. Only replace that single, untouched startup page.
chrome.runtime.onInstalled.addListener(async ({reason}) => {
  if (!standalone || reason !== 'install') return;
  const tabs = await chrome.tabs.query({windowType:'normal'});
  if (tabs.length !== 1) return;
  const [tab] = tabs;
  if (tab.url !== 'chrome://newtab/' || tab.pendingUrl || tab.incognito) return;
  await chrome.tabs.update(tab.id, {url:'chrome://newtab/'}).catch(()=>{});
});
