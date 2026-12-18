import { setupSites } from './sites-panel.js';
import { setupModels } from './models.js';
import { setupCoverage } from './coverage-panel.js';
import { setupEditions } from './editions-panel.js';
import { setupPrivacy } from './privacy.js';
import { fonts } from './catalogue.js';
import { displayPassages, saveArticle } from './article-tools.js';
import { translationBatches } from './translation-batches.js';
import { PERSONAS, EXPLANATION_DEPTH_INSTRUCTIONS, ANALYSIS_FOCUS_INSTRUCTIONS, defaults } from './presets.js';
const $ = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const el = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};

const paths = {
  translate:'M2 5h12M8 2v3M5 8c1 4 4 6 7 8M12 5c-1 6-5 10-9 12M12 21l5-12 5 12M14 17h6',
  pen:'M4 20l1-5L17 3l4 4L9 19l-5 1zm10-14 4 4M12 21h9',
  marker:'M15 3l6 6-9 9-6-6zM7 13l-4 5h6l2-2', download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  down:'M5 9l7 7 7-7', refresh:'M20 4v6h-6M20 10a8 8 0 1 0-1 7',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7',
  chat:'M3 4h18v13H9l-6 4zM7 9h10M7 12h6', type:'M3 7V4h18v3M12 4v16m-4 0h8',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  page:'M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h4',
  globe:'M2 12a10 10 0 1 1 20 0 10 10 0 1 1-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  send:'M12 20V4M5 11l7-7 7 7', check:'M4 12l5 5L20 6', stop:'M6 6h12v12H6z',
  spark:'M10 4c1 6 2 7 8 9-6 1-7 2-8 8-1-6-2-7-8-8 6-2 7-3 8-9ZM19 2v6m-3-3h6'
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(svg.namespaceURI,'path');
  for (const [k,v] of Object.entries({fill:name === 'stop'?'currentColor':'none',stroke:'currentColor',
    'stroke-linecap':'round','stroke-linejoin':'round','stroke-width':1.7,d:paths[name]})) path.setAttribute(k,v);
  svg.append(path);
  return svg;
}
all('i[data-icon]').forEach(i => i.append(icon(i.dataset.icon)));
let pendingSetup;
function view(id, task) {
  all('main').forEach(m => m.hidden = m.id !== id);
  all('[data-view]').forEach(b => b.ariaPressed = String(b.dataset.view === id));
  pendingSetup = task;
  if (id === 'settings') models.openSettings(task);
  else models.closeKey();
}
all('[data-view]').forEach(button => button.onclick = () => view(button.dataset.view));
const system = {fontId:'sans', size:20, width:700, lineHeight:1.7, theme:'light', auto:true, decisions:true};
const saved = await chrome.storage.local.get(['readerSettings','preset','askProvider','highlightProvider']);
let style = {...system,...saved.readerSettings};
let preset = {...defaults, enabled:true,...saved.preset};
const tabWindow = (await chrome.windows.getCurrent()).id;
let source, generation = 0, request, history = [];
let highlighting = false, exporting = false, readingFull = null;
let translation;
const input = $('textarea');
setupPrivacy();
const updateSites = setupSites($('#sites'), () => source?.url ? new URL(source.url).hostname : '');
const models = setupModels(saved, () => {
  error();
  render();
});
const coverage = setupCoverage({$,el,render,readyModel,stillCurrent:async target=>{
  const tab = await activeTab();
  return sameSource(target) && target.tab === tab?.id && target.url === tab.url && !tab.pendingUrl;
}});
const editions = setupEditions({$,el,articleAction,readyModel,model:()=>models.current('ask')});
function readyModel(task) {
  const selected = models.current(task);
  if (selected?.configured) return selected;
  view('settings', task);
  return null;
}

function displayFaces() {
  const term = $('#filter').value.trim().toLowerCase();
  const faces = fonts.filter(face => face.name.toLowerCase().includes(term));
  const box = $('#faces');
  box.replaceChildren();
  $('#count').textContent = faces.length + ' faces';
  if (!faces.length) box.append(el('p','No matching typefaces.'));
  let localHeader = false;
  for (const {name, id, local} of faces) {
    if (local && !localHeader) {
      box.append(el('h2','Local fonts'));
      localHeader = true;
    }
    const option = el('button');
    option.dataset.font = id;
    option.ariaPressed = String(style.fontId === id);
    option.setAttribute('aria-label', name);
    const sample = el('span','Aa','sample');
    sample.style.fontFamily = 'NHI-' + id;
    option.append(sample, name);
    const check = el('i');
    check.hidden = style.fontId !== id;
    check.append(icon('check'));
    option.append(check);
    option.onclick = () => saveStyle({fontId:id});
    box.append(option);
  }
}
$('#filter').oninput = displayFaces;
for (const [prop,name,min,max,step] of [
  ['size','Size',14,32,1],['lineHeight','Spacing',1.2,2.2,0.1],['width','Width',460,940,20]
]) {
  const label = el('label',name), range = el('input');
  Object.assign(range,{type:'range',id:prop,min,max,step});
  range.oninput=()=>saveStyle({[prop]:Number(range.value)});
  label.append(range,el('output'));
  $('#ranges').append(label);
}
function syncStyle() {
  $('#preview').style.fontFamily = 'NHI-' + style.fontId;
  $('#preview').style.fontSize = style.size + 'px';
  $('#preview').style.lineHeight = style.lineHeight;
  $('#preview').dataset.theme = style.theme;
  all('#ranges input').forEach(range=>{
    range.value = style[range.id];
    range.nextElementSibling.textContent = range.value + (range.id === 'lineHeight' ? '×' : ' px');
  });
  all('[data-theme]:is(button)').forEach(btn=>btn.ariaPressed = String(btn.dataset.theme === style.theme));
  all('[data-font]').forEach(btn=>{
    const active = btn.dataset.font === style.fontId;
    btn.ariaPressed = String(active);
    btn.lastElementChild.hidden = !active;
  });
  $('#auto').checked = style.auto !== false;
  $('#decisions').checked = style.decisions !== false;
}
function saveStyle(changes) {
  Object.assign(style,changes);
  syncStyle();
  chrome.storage.local.set({readerSettings:style});
}
$('#auto').onchange = e => saveStyle({auto:e.target.checked});
$('#decisions').onchange = e => saveStyle({decisions:e.target.checked});
$('#reset').onclick = () => {
  $('#filter').value = '';
  displayFaces();
  saveStyle({...system,auto:style.auto,decisions:style.decisions});
};
all('button[data-theme]').forEach(btn => btn.onclick = () => saveStyle({theme:btn.dataset.theme}));
displayFaces();
syncStyle();

const focusDescription = {
  Expert:'Lead with the strongest insight and explain it in depth.',
  Executive:'Build a ten-slide briefing with headlines and action points.',
  Storyteller:'Trace the narrative arc and map the forces in conflict.',
  Educator:'Create a teaching rubric and three learner questions.',
  Reels:'Write a 60-second script with a hook, an insight and a close.'
};
const currentLens = () => PERSONAS.find(p=>p.persona_id === preset.lens);
for (const persona of PERSONAS) $('#lens').add(new Option(persona.display_name, persona.persona_id));
for (const focus of Object.keys(ANALYSIS_FOCUS_INSTRUCTIONS)) $('#focus').add(new Option(focus, focus));
for (const depth of Object.keys(EXPLANATION_DEPTH_INSTRUCTIONS)) {
  const button = el('button',depth);
  button.onclick = ()=>savePreset({depth});
  $('#depth').append(button);
}
function syncPreset() {
  $('#ucc').checked = preset.enabled;
  $('#presets').hidden = !preset.enabled;
  $('#note-hint').hidden = !preset.enabled;
  $('#lens').value = preset.lens;
  $('#focus').value = preset.focus;
  $('#thesis').textContent = currentLens().identity.core_thesis;
  $('#format').textContent = focusDescription[preset.focus];
  all('#depth button').forEach(btn=>btn.ariaPressed = String(btn.textContent === preset.depth));
}
function savePreset(change) {
  Object.assign(preset, change);
  syncPreset();
  chrome.storage.local.set({preset});
}
$('#lens').onchange = e=>savePreset({lens:e.target.value});
$('#focus').onchange = e=>savePreset({focus:e.target.value});
$('#ucc').onchange = e=>savePreset({enabled:e.target.checked});
syncPreset();
chrome.storage.local.onChanged.addListener(changes=>{
  if (changes.preset) { preset = changes.preset.newValue; syncPreset(); }
  if (changes.readerSettings) { style = {...system,...changes.readerSettings.newValue}; syncStyle(); }
});

function error(message='') {
  $('#error').hidden = !message;
  $('#error').textContent = message;
}
const percent = new Intl.NumberFormat('en', {style:'percent', roundingMode:'floor'});
function viewReason(page) {
  if (!page?.docId) return 'Open a web page to ask questions or highlight passages.';
  if (page.pending) return 'Waiting for new page text. Reload the tab if the site only changed its address.';
  switch (page.reason) {
    case 'publisher': return 'Known publisher · Article detected';
    case 'ai': {
      const score = page.probability;
      if (!Number.isFinite(score) || score < 0 || score > 1) return 'OpenAI Decisions';
      // Keep a sub-threshold score from rounding up to the 90% cutoff.
      return 'OpenAI · ' + percent.format(score) + ' article score' + (score < 0.90 ? ', below 90%' : '');
    }
    case 'local': return page.active ? 'On-device check · Article detected' : 'On-device check · No clear article';
    case 'manual': return page.active ?
      (page.access ? (page.access.full ? 'Reading the full article' : 'Reading the public preview') : 'You chose AI Reader') :
      'You chose Original';
    case 'original': return 'Site rule · Keep Original';
    case 'home': return 'Homepage · Keep Original';
    case 'section': return 'Section or feed · Keep Original';
    case 'media': return 'Media page · No transcript detected';
    case 'access': return 'Access prompt · Keep Original';
    case 'ineligible': return 'No standalone article detected';
    case 'checking': return 'Checking for an article…';
    case 'interrupted': return 'Automatic switch stopped';
    case 'unavailable': return 'Automatic check unavailable';
    case 'disabled': return 'Automatic Reader off for unlisted sites';
    default: return '';
  }
}
function render() {
  const live = !!source?.docId;
  const gated = !!source?.access && !source.access.full;
  const unavailable = !!source?.access && !source.access.words;
  const locked = !!request || exporting || readingFull;
  coverage.sync(source,locked,models.current('ask'));
  const busy = locked || coverage.busy;
  editions.sync(gated && live ? source : null, busy);
  $('#ask').toggleAttribute('data-no-preview',unavailable);
  $('#tools').toggleAttribute('data-report',!!coverage.data);
  $('#formats h2').textContent = unavailable ? 'Save other reporting' : gated ? 'Save preview' : 'Save article';
  input.placeholder = gated ? 'Ask about this preview…' : 'Ask about this page…';
  $('#reader').textContent = gated ? 'Read preview' : 'AI Reader';
  $('#analyze span').textContent = gated ? 'Analyze preview' : 'Analyze page';
  $('#full-read').hidden = $('#full-explain').hidden = $('#full-options').hidden = !gated;
  $('#full-read').disabled = $('#full-translate').disabled = $('#full-direct').disabled = busy || !live;
  $('#full-read').textContent = readingFull === 'safe' ? 'Finding the article…' : 'Read full article';
  $('#full-translate').textContent = readingFull === 'translate' ? 'Contacting Google…' : 'Google Translate copy';
  $('#full-direct').textContent = readingFull === 'anonymous' ? 'Fetching directly…' : 'Direct copy · shows your IP';
  $('#full-status').textContent = readingFull === 'safe' ? 'Checking the page and the Internet Archive…' :
    readingFull === 'translate' ? 'Requesting a copy through Google Translate…' :
    readingFull === 'anonymous' ? 'Requesting the article directly…' : '';
  $('#mode').hidden = !live;
  $('#original').ariaPressed = String(!source?.active);
  $('#original').disabled = !live || !!source?.pending;
  $('#reader').disabled = $('#original').disabled || unavailable;
  $('#reader').ariaPressed = String(!!source?.active);
  $('#domain').textContent = live ? new URL(source.url).hostname : 'Current page';
  $('#title').textContent = live ? source.translatedTitle || source.title || source.url : 'Open a web page';
  const hint = $('#hint'), reason = viewReason(source);
  // Avoid repeating a live announcement on every keystroke in the composer.
  if (hint.textContent !== reason) hint.textContent = reason;
  $('#scope').textContent = !live ? 'No page attached' :
    source.translated ? 'English translation' :
    source.access?.full ? 'Full article' :
    gated || source.reason === 'access' ? 'Available text only'
    : source.reason === 'media' ? 'Page text only' : 'Full page';
  models.lock(busy);
  const translate = $('#translate'), askModel = models.current('ask');
  translate.hidden = !source?.active || unavailable;
  translate.disabled = !translation && (busy || !source?.active);
  translate.toggleAttribute('data-english', !!source?.translated);
  $('#translate span').textContent = translation ? 'Stop translation' : source?.translated ? 'Show original text' :
    source?.cachedTranslation ? 'Show English' : 'Translate to English';
  $('#translation-status').textContent = translation ? translation.progress :
    source?.translated ? 'AI translation' : source?.cachedTranslation ? 'Saved in tab' : askModel?.service || '';
  translate.title = translation ? 'Stop and keep the original text' : source?.cachedTranslation ?
    'Switch languages without another AI request' : askModel ?
    'Send Reader text to ' + askModel.service + ' · ' + askModel.label : 'Choose an Ask AI model in Settings';
  $('#analyze').disabled = $('#highlighter').disabled = busy || !live || unavailable;
  $('#export').disabled = busy || !live || (unavailable && !coverage.data);
  $('#highlighter').ariaPressed = String(!!source?.shown);
  $('#margin-tools').hidden = !source?.noteCount;
  $('#toggle-notes').disabled = $('#clear-notes').disabled = busy;
  $('#toggle-notes').ariaPressed = String(!!source?.notesShown);
  $('#toggle-notes span').textContent = (source?.notesShown ? 'Hide' : 'Show') +
    ' margin notes (' + (source?.noteCount || 0) + ')' + (source?.active ? '' : ' in Reader');
  const highlighter = models.current('highlight');
  const runLabel = highlighter ? 'Run Highlighter with ' + highlighter.service + ' · ' + highlighter.label :
    'Choose a Highlighter model in Settings';
  $('#highlight-service').textContent = source?.highlights ? '' : highlighter?.service || '';
  $('#highlighter').title = source?.shown ? 'Hide highlights without deleting them' :
    source?.highlights ? 'Show saved highlights' : runLabel;
  $('#refresh-highlights').title = $('#refresh-highlights').ariaLabel = runLabel;
  if (highlighting) $('#highlight-progress').textContent = 'Finding key passages with ' + highlighter.label + '…';
  $('#highlight-progress').hidden = !highlighting;
  $('#highlights').hidden = !source?.shown || highlighting;
  $('#refresh-highlights').disabled = $('#clear-highlights').disabled = busy;
  const parts = [];
  if (source?.highlights?.length) parts.push('highlights');
  if (source?.noteCount) parts.push('margin notes');
  if (history.length) parts.push('AI conversation');
  if (coverage.data) parts.push('other reporting');
  $('#export-info').textContent = parts.length ? 'Includes ' + new Intl.ListFormat('en').format(parts) + '.' :
    gated ? 'Includes the public preview.' : 'Article only. Run Highlighter or ask a question to include analysis.';
  $('#send').disabled = exporting || coverage.busy || unavailable || !live || (!request && !input.value.trim());
  $('#send').replaceChildren(icon(request ? 'stop' : 'send'));
  $('#send').title = $('#send').ariaLabel = request ? 'Stop' : 'Send';
  $('#actions').hidden = !history.length || !!request;
  input.disabled = !live || unavailable;
}
function clearChat() {
  if (request) chrome.runtime.sendMessage({type:'cancel',id:request}).catch(()=>{});
  translation = null;
  request = null;
  highlighting = false;
  history = [];
  input.value = '';
  $('#chat').replaceChildren();
  $('#analysis').hidden = false;
  error();
  render();
}
const activeTab = async () => (await chrome.tabs.query({active:true,windowId:tabWindow}))[0];
const toTab = (id,msg) => chrome.tabs.sendMessage(id,msg,{frameId:0});
async function updateSource() {
  const ticket = ++generation;
  const tab = await activeTab();
  let state;
  if (tab && /^https?:/.test(tab.url) && !tab.pendingUrl) {
    state = await toTab(tab.id,{type:'status'}).catch(()=>null);
  }
  if (ticket !== generation) return;
  const previous = source;
  source = state ? {...state,tab:tab.id,title:tab.title} : null;
  if (translation && !source?.translated && source?.readerId !== translation.readerId) stopTranslation();
  if (previous?.docId !== source?.docId || previous?.tab !== source?.tab ||
      JSON.stringify(previous?.access) !== JSON.stringify(source?.access)) {
    $('#formats').hidePopover();
    $('#full-options').open = false;
    $('#messages').scrollTop = 0;
    clearChat();
  } else render();
  updateSites();
  displayPassages($('#passages'), source?.highlights, index => changeMarks('jump',index));
  if (source?.intent) {
    const target = source;
    const claim = await articleAction(target,'claim',{token:target.intent}).catch(()=>null);
    if (!claim?.claimed || !sameSource(target)) return;
    view('ask');
    if (request || exporting || coverage.busy || readingFull) error('Wait for the current action to finish and try again.');
    else if (claim.task === 'translate') translateReader();
    else highlight();
  }
}
chrome.tabs.onActivated.addListener(info=>{ if (info.windowId === tabWindow) updateSource(); });
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if (tab.windowId === tabWindow && tab.active && (change.status || change.url || change.title)) updateSource();
});
chrome.runtime.onMessage.addListener((message,sender)=>{
  if (sender.tab?.windowId !== tabWindow || !sender.tab.active) return;
  if (message.type === 'open-panel') view('ask');
  if (message.type === 'reader-state') updateSource();
});
for (const id of ['reader','original']) {
  $('#' + id).onclick = async () => {
    const enabled = id === 'reader';
    if (!source || enabled === source.active) return;
    const result = await toTab(source.tab,{type:'reader',enabled}).catch(()=>null);
    error(enabled && !result?.active ? 'No readable text is available yet.' : '');
    updateSource();
  };
}
// A gated page keeps its preview until the reader chooses a source. Local
// prose and the Internet Archive are the default action (the publisher is not
// contacted). Google Translate and the direct copy are separate, labelled
// choices because each contacts a third party. No route signs in or submits a
// form.
async function requestFull(route) {
  if (!source || readingFull || request || exporting || coverage.busy) return;
  const target = source;
  readingFull = route;
  error();
  render();
  try {
    await articleAction(target,'full',{source:route});
    await updateSource();
    if (sameSource(target)) $('#messages').scrollTop = 0;
  } catch (e) {
    if (sameSource(target)) {
      error(e.message);
      if (route === 'safe') $('#full-options').open = true;
    }
  } finally {
    readingFull = null;
    render();
  }
}
$('#full-read').onclick = () => requestFull('safe');
$('#full-translate').onclick = () => requestFull('translate');
$('#full-direct').onclick = () => requestFull('anonymous');

// Guard the active tab both before and after an async trip to the native
// host. The content script also verifies the exact article text on apply.
function sameSource(target) {
  return target && source?.docId === target.docId && source.tab === target.tab && source.url === target.url;
}
async function articleAction(target, action, options = {}) {
  const tab = await activeTab();
  if (!sameSource(target) || tab?.id !== target.tab || tab.url !== target.url || tab.pendingUrl) {
    throw new Error('Page changed. Review the current page and try again.');
  }
  const result = await toTab(target.tab,{type:'article', docId:target.docId, url:target.url, action,
    expectedAccess:target.access, ...options});
  if (result?.error) throw new Error(result.error);
  if (!sameSource(target) || result?.docId !== target.docId) throw new Error('Page changed. Please try again.');
  if (result.scopeChanged || (action === 'check-source' && JSON.stringify(target.access) !== JSON.stringify(result.access))) {
    await scopeChanged(target);
  }
  return result;
}
async function scopeChanged(target) {
  // Signing in, signing out or hitting a gate may replace text at the same URL.
  // Require a fresh action before sending a different scope to a model.
  await updateSource();
  const message = 'Available text changed. Review the current page and try again.';
  if (sameSource(target)) error(message);
  throw new Error(message);
}

function stopTranslation() {
  if (!translation) return;
  chrome.runtime.sendMessage({type:'cancel',id:request}).catch(()=>{});
  const {tab, docId, url} = translation.target;
  toTab(tab,{type:'article',docId,url,action:'idle',requestId:request}).catch(()=>{});
  translation = request = null;
  render();
}
window.addEventListener('pagehide', stopTranslation);
$('#translate').onclick = () => translation ? stopTranslation() : translateReader();

async function translateReader() {
  if (!source?.active || request || exporting || coverage.busy || readingFull) return;
  const target = source, readerId = target.readerId;
  error();
  if (target.cachedTranslation) {
    try {
      await articleAction(target, 'switch-language', {readerId});
      await updateSource();
    } catch (e) {
      if (sameSource(target)) error(e.message);
    }
    return;
  }
  const selected = readyModel('ask');
  if (!selected) return;
  const id = request = crypto.randomUUID();
  const options = {requestId:id, readerId};
  translation = {target, readerId, progress:'Preparing…'};
  render();
  try {
    // Only the mounted Reader can supply these segments. Never use the
    // general page capture, current prompt, chat history or UCC presets.
    const {segments} = await articleAction(target,'translation-source',options);
    if (request !== id) return;
    const {batches, join} = translationBatches(segments);
    const replies = [];
    for (const [index, batch] of batches.entries()) {
      if (index) await articleAction(target,'translation-check',options);
      const tab = await activeTab();
      if (request !== id) return;
      if (!sameSource(target) || source.readerId !== readerId || tab?.id !== target.tab ||
          tab.url !== target.url || tab.pendingUrl) throw new Error('Reader changed. Please try again.');
      translation.progress = batches.length > 1 ? 'Part ' + (index + 1) + ' of ' + batches.length : 'Translating…';
      render();
      const response = await chrome.runtime.sendMessage({type:'translate',id,provider:selected.id,segments:batch});
      if (request !== id) return;
      if (!Array.isArray(response?.result)) throw new Error(response?.error || 'Could not translate the article.');
      replies.push(response.result);
    }
    await articleAction(target,'translation-apply',{...options,values:join(replies)});
    await updateSource();
  } catch (e) {
    if (request === id && sameSource(target)) error(e.message);
  } finally {
    toTab(target.tab,{type:'article',docId:target.docId,url:target.url,action:'idle',requestId:id}).catch(()=>{});
    if (request === id) {
      translation = request = null;
      render();
    }
  }
}
async function changeMarks(action, index) {
  const target = source;
  error();
  try {
    await articleAction(target,action,{index});
    if (action !== 'jump') {
      await updateSource();
      if (!action.endsWith('-notes')) $('#messages').scrollTop = 0;
    }
  } catch (e) {
    if (sameSource(target)) error(e.message);
  }
}
async function highlight() {
  if (!source || request || exporting || coverage.busy || (source.access && !source.access.words)) return;
  const selected = readyModel('highlight');
  if (!selected) return;
  const {id:provider, model} = selected;
  error();
  const id = request = crypto.randomUUID(), target = source;
  highlighting = true;
  render();
  $('#messages').scrollTop = 0;
  try {
    const {article} = await articleAction(target,'snapshot',{requestId:id});
    const tab = await activeTab();
    if (request !== id) return;
    if (!sameSource(target) || tab?.id !== target.tab || tab.pendingUrl || tab.url !== target.url) {
      throw new Error('Page changed. Please try again.');
    }
    const response = await chrome.runtime.sendMessage({type:'highlight',id,page:article,provider});
    if (request !== id) return;
    if (!Array.isArray(response?.result)) throw new Error(response?.error || 'Could not get highlights from the selected model.');
    await articleAction(target,'apply',{requestId:id,items:response.result, text:article.text, model});
    await updateSource();
  } catch (e) {
    if (request === id && sameSource(target)) error(e.message);
  } finally {
    toTab(target.tab,{type:'article',docId:target.docId,url:target.url,action:'idle',requestId:id}).catch(()=>{});
    if (request === id) { request = null; highlighting = false; render(); }
  }
}
$('#highlighter').onclick = ()=>{
  if (!source?.highlights) highlight();
  else changeMarks(source.shown ? 'hide' : 'show');
};
$('#refresh-highlights').onclick = () => highlight();
$('#clear-highlights').onclick = () => changeMarks('clear');
$('#toggle-notes').onclick = () => changeMarks(source?.notesShown ? 'hide-notes' : 'show-notes');
$('#clear-notes').onclick = () => changeMarks('clear-notes');
all('[data-export]').forEach(button=>button.onclick = async ()=>{
  $('#formats').hidePopover();
  if (!source || request || exporting || coverage.busy) return;
  const target = source;
  exporting = true;
  error();
  render();
  try {
    const report = coverage.data;
    if (target.access && !target.access.words && report) {
      await articleAction(target,'check-source');
      saveArticle(button.dataset.export,{article:{title:report.topic,text:'',siteName:'Public sources only'},report});
    } else {
      const {article,highlights,notes,model} = await articleAction(target,'snapshot');
      saveArticle(button.dataset.export,{article,highlights:highlights || [],notes,history,model,report});
    }
  } catch (e) {
    if (sameSource(target)) error(e.message);
  } finally {
    exporting = false;
    render();
  }
});

$('#connection').onclick = () => view('settings', 'ask');
window.addEventListener('pagehide', () => models.closeKey());
$('#key-form').onsubmit = async event=>{
  event.preventDefault();
  const key = $('#key').value.trim();
  if (key && await models.connect({key}) && pendingSetup) view('ask');
};
$('#forget').onclick = () => models.connect({key:''});
$('#clear').onclick = clearChat;
$('#show-presets').onclick = () => {
  $('#analysis').hidden = !$('#analysis').hidden;
  if ($('#analysis').hidden) $('#messages').scrollTop = $('#messages').scrollHeight;
  else $('#analysis').scrollIntoView({block:'start'});
};
input.oninput = render;
input.onkeydown = e=>{
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!request) $('#composer').requestSubmit();
  }
};
$('#composer').onsubmit = e=>{
  e.preventDefault();
  if (translation) return stopTranslation();
  if (request) {
    chrome.runtime.sendMessage({type:'cancel',id:request}).catch(()=>{});
    request = null;
    if (highlighting) {
      highlighting = false;
      error('Highlighter stopped.');
      render();
      return;
    }
    const waiting = $('#chat .waiting');
    waiting?.previousElementSibling?.remove();
    waiting?.remove();
    $('#analysis').hidden = !!history.length;
    error('Stopped.');
    render();
  } else if (input.value.trim()) ask(input.value.trim());
};
$('#analyze').onclick = () => ask(!!source?.access && !source.access.full ? 'Analyze this public preview.' : 'Analyze this page.',preset.enabled);
async function ask(prompt, analysis = false) {
  if (!source || request || exporting || coverage.busy || (source.access && !source.access.words)) return;
  const selected = readyModel('ask');
  if (!selected) return;
  const {id:provider, model, label} = selected;
  error();
  const id = request = crypto.randomUUID(), target = source;
  const selection = preset.enabled ? {...preset} : null;
  const question = el('div',prompt,'question');
  if (selection) question.append(el('span',[currentLens().display_name,selection.depth,selection.focus].join(' · ')));
  const answer = el('div','Reading the page…','waiting');
  $('#chat').append(question,answer);
  $('#analysis').hidden = true;
  $('#messages').scrollTop = $('#messages').scrollHeight;
  const typed = prompt === input.value.trim();
  if (typed) input.value = '';
  render();
  try {
    // This snapshot stays local. The model receives the ordinary page capture
    // once, and the tab checks this exact Reader text before attaching notes.
    const snapshot = analysis ? await articleAction(target,'snapshot').catch(()=>null) : null;
    if (id !== request) return;
    const page = await toTab(target.tab,{type:'capture',expectedAccess:target.access});
    if (page.scopeChanged) await scopeChanged(target);
    const tab = await activeTab();
    if (id !== request) return;
    if (tab?.id !== target.tab || page.docId !== target.docId || tab.url !== page.url || tab.pendingUrl) {
      throw new Error('Page changed. Review the current page and try again.');
    }
    if (page.pending || !page.text?.trim()) throw new Error('No readable text yet. Try again after the page loads.');
    answer.textContent = 'Waiting for ' + label + '…';
    const prior = history.filter(turn => turn.provider === provider && turn.model === model);
    const result = await chrome.runtime.sendMessage({type:'ask', id, page, prompt, history:prior, preset:selection, provider, analysis:!!snapshot});
    if (id !== request) return;
    if (!result || result.error) throw new Error(result?.error || 'The native host disconnected.');
    const reply = result.result;
    const text = typeof reply === 'string' ? reply : reply?.answer;
    if (!text) throw new Error('No answer was returned. Please try again.');
    if (snapshot) {
      try {
        await articleAction(target,'annotate',{items:reply?.notes || [],text:snapshot.article.text});
        await updateSource();
      } catch (e) {
        // Keep the summary if page content changed while the model was working.
        if (id === request && sameSource(target)) error(e.message);
      }
      if (id !== request || !sameSource(target)) return;
    }
    answer.className = 'answer';
    answer.dataset.model = label;
    answer.textContent = text;
    history.push({role:'user',content:prompt,preset:selection,provider,model},{role:'assistant',content:text,provider,model});
    answer.scrollIntoView({block:'start'});
  } catch (e) {
    if (id !== request) return;
    question.remove();
    answer.remove();
    $('#analysis').hidden = !!history.length;
    if (typed && !input.value) input.value = prompt;
    error(e.message);
  } finally {
    if (id === request) { request = null; render(); }
  }
}
render();
await models.connect();
await updateSource();
