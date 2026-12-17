(function start(preloaded) {
  if (globalThis.__nhiContentLoaded === true || !(document instanceof HTMLDocument)) return;
  const preferences = ['readerSettings','siteRules'];
  // At interactive the parser has finished, but deferred publisher scripts,
  // images and widgets can still be several seconds away from document_idle.
  if (document.readyState === 'loading') {
    // Read preferences while the parser works. An IPC round trip after
    // domInteractive can otherwise queue behind a publisher's startup scripts.
    let pending = chrome.storage.local.get(preferences);
    const invalidate = (changes, area) => {
      if (area === 'local' && preferences.some(key => changes[key])) pending = null;
    };
    chrome.storage.onChanged.addListener(invalidate);
    document.addEventListener('readystatechange', () => {
      if (!chrome.runtime.id) return;
      chrome.storage.onChanged.removeListener(invalidate);
      start(pending);
    }, {once:true});
    return;
  }
  if (!document.body) return;
  const reader = globalThis.NHIReader;
  const annotations = globalThis.NHIAnnotations;
  const margins = globalThis.NHIMargins;
  let notes;
  const detector = globalThis.NHIDetection;
  const newId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  let settings = {fontId:'sans'}, article, override, page = location.href, docId = newId();
  let timer, retries = 0, source, waiting = false;
  let marks = null, rule = null, intent, pendingRequest, timeout;
  let evaluated = false, generation = 0, reason, probability;
  const windowMs = 1200;
  // A late reinjection into a tab that's already open must not restart the clock.
  const interactive = performance.getEntriesByType('navigation')[0]?.domInteractive;
  let deadline = (interactive || performance.now()) + windowMs;
  const automatic = () => rule ? rule.mode === 'reader' : settings.auto !== false;
  const extract = () => reader.extract(rule?.mode === 'reader');
  const state = () => ({active:reader.active(), available:Boolean(article), url:page, docId, pending:waiting,
    reason:reason ?? (rule?.mode === 'original' ? 'original' : automatic() ? 'ineligible' : 'disabled'), probability});
  // A manual request may read a public preview while automatic Reader stays
  // off. A gate without readable prose must never fall back to page capture.
  function restriction() {
    if (waiting) return null;
    if (reader.active() && article?.preview) return {article,topic:article.title};
    return globalThis.NHIPreview?.read() ?? null;
  }
  function readableArticle(limited = restriction()) {
    if (limited) return limited.article;
    return reader.active() ? article : (extract() || plainArticle());
  }
  function accessInfo(limited) {
    return limited && {topic:limited.topic,
      words:limited.article?.textContent.match(/\S+/gu)?.length || 0};
  }
  let lastScope;
  function panelState(limited = restriction()) {
    const access = accessInfo(limited);
    const scope = JSON.stringify(access);
    if (lastScope !== undefined && lastScope !== scope && !reader.active()) {
      marks = notes = null;
      article = null;
      busy();
    }
    lastScope = scope;
    return {
      ...state(), access, intent, highlights:marks?.items ?? null, shown:!!marks?.visible && reader.active(),
      noteCount:notes?.items.length ?? 0, notesShown:!!notes?.visible && reader.active()
    };
  }
  const notify = () => {
    if (chrome.runtime.id) chrome.runtime.sendMessage({type:'reader-state', ...state()}).catch(()=>{});
  };
  function explain(next, score) {
    if (next === reason && probability === score) return;
    reason = next;
    probability = score;
    notify();
  }
  function syncButton() {
    reader.setHighlighter({shown:!!marks?.visible, count:marks?.items.length ?? 0, busy:!!(intent || pendingRequest)});
  }
  function busy(token, opening = false) {
    clearTimeout(timeout);
    intent = opening ? token : undefined;
    pendingRequest = opening ? undefined : token;
    syncButton();
    // A tab or its panel can close mid-request.
    if (token) timeout = setTimeout(() => busy(), opening ? 7000 : 125000);
  }
  const ask = () => chrome.runtime.sendMessage({type:'open-panel'}).catch(()=>false);
  function inlineHighlight() {
    if (!reader.active() || intent || pendingRequest) return;
    if (marks) {
      documentAction({docId,url:page,action:marks.visible ? 'hide' : 'show'});
      return;
    }
    // A trusted reader click can open a fresh panel. Its one-use token is
    // scoped to this document and expires if the panel never connects.
    const token = newId();
    busy(token,true);
    ask().then(opened => {
      if (intent !== token) return;
      if (opened) notify();
      else busy();
    });
  }
  function mount() {
    reader.mount(article, settings, inlineHighlight, ask, () => {
      if (override === undefined || (!article.preview && restriction())) toggle(false,'access');
    });
  }
  function draw() {
    const shouldRead = override ?? automatic();
    if (shouldRead && article) {
      if (!reader.active()) {
        mount();
        const text = (marks || notes) && annotations.snapshot(article).text;
        if (marks && text !== marks.text) marks = null;
        if (notes && text !== notes.text) notes = null;
        if (marks?.visible) marks.items = annotations.paint(marks.items);
      }
      else reader.update(settings);
      if (notes?.visible) margins.show(notes.items);
      else margins?.clear();
      syncButton();
    } else {
      if (reader.active()) {
        margins?.clear();
        annotations.clear();
        reader.unmount();
      }
    }
    notify();
  }
  function toggle(enabled, cause = 'manual', prepared) {
    generation++;
    evaluated = true;
    reason = cause;
    probability = undefined;
    if (enabled && !reader.active() && ready()) {
      const limited = prepared ? null : restriction();
      article = prepared || readableArticle(limited);
      if (limited && !article) {
        enabled = false;
        reason = 'access';
      }
    }
    if (!enabled) busy();
    override = enabled;
    draw();
    return state();
  }

  // Short pages may have no Readability article. Build a text-only reader
  // from the same privacy-filtered capture, and mount it only on explicit use.
  function plainArticle() {
    const {title,text} = reader.capture();
    if (!text) return null;
    const body = document.createElement('div');
    for (const line of text.split('\n')) {
      const p = document.createElement('p');
      p.textContent = line;
      body.append(p);
    }
    return {plain:true, title:title || location.hostname, textContent:text, content:body.innerHTML};
  }

  function documentAction(message) {
    if (message.docId !== docId || message.url !== page) throw new Error('Page changed. Please try again.');
    const {action} = message;
    if (action === 'check-source') return panelState();
    if (action === 'claim') {
      const claimed = !!intent && message.token === intent;
      if (claimed) busy();
      return {...state(),claimed};
    }
    if (action === 'idle') {
      if (message.requestId === pendingRequest) busy();
      return state();
    }
    if (action === 'jump') {
      if (!marks?.visible || !annotations.jump(message.index)) throw new Error('That passage is no longer visible.');
      return panelState();
    }
    if (action === 'clear-notes' || action === 'hide-notes') {
      if (action === 'clear-notes') notes = null;
      else if (notes) notes.visible = false;
      margins.clear();
      notify();
      return panelState();
    }
    if (action === 'hide' || action === 'clear') {
      annotations.clear();
      if (action === 'clear') marks = null;
      else if (marks) marks.visible = false;
      draw();
      return panelState();
    }
    if (!ready()) throw new Error('Waiting for new page text. Try again after the page loads.');
    const limited = restriction();
    if ('expectedAccess' in message && JSON.stringify(message.expectedAccess) !== JSON.stringify(accessInfo(limited))) {
      return {...panelState(limited),scopeChanged:true};
    }
    const current = readableArticle(limited);
    const snapshot = annotations.snapshot(current);
    if (!snapshot?.text?.trim()) throw new Error('There is no article text to process.');
    if (notes && notes.text !== snapshot.text) {
      margins.clear();
      notes = null;
      notify();
    }
    if (marks && marks.text !== snapshot.text) {
      annotations.clear();
      marks = null;
      draw();
    }
    if (action === 'snapshot') {
      if (message.requestId) busy(message.requestId);
      return {...panelState(limited), article:{...snapshot, url:page, preview:!!current.preview}, model:marks?.model, notes:notes?.items};
    }
    if (action === 'annotate') {
      if (message.text !== snapshot.text) throw new Error('The article changed. Analyze the current page for margin notes.');
      const items = margins.match(message.items,snapshot.text);
      notes = items.length ? {items,text:snapshot.text,visible:true} : null;
      // An analysis started in Original must never switch views on its own.
      if (reader.active()) draw();
      return panelState();
    }
    if (action === 'show-notes') {
      if (!notes) throw new Error('The article changed. Analyze the current page for margin notes.');
      notes.visible = true;
      if (!reader.active()) toggle(true,'manual',current);
      else draw();
      return panelState();
    }
    if (action === 'apply' || action === 'show') {
      if (action === 'apply' && message.requestId !== pendingRequest) {
        throw new Error('The reader view changed. Run Highlighter again.');
      }
      if (action === 'apply' ? message.text !== snapshot.text : !marks) {
        throw new Error('The article changed. Run Highlighter again.');
      }
      if (!reader.active()) {
        generation++;
        evaluated = true;
        reason = 'manual';
        probability = undefined;
        article = current;
        override = true;
        mount();
      }
      const items = annotations.paint(action === 'apply' ? message.items : marks.items);
      marks = {items, text:snapshot.text, visible:true, model:message.model || marks?.model};
      busy();
      draw();
      if (items.length) annotations.jump(0, true);
      return panelState();
    }
    throw new Error('Unknown article action.');
  }

  // SPA routers can change the URL long before they replace the article.
  // Keep a small comparison value, never a cached copy of the page for AI.
  function fingerprint() {
    const root = document.querySelector('article') || document.querySelector('main, [role="main"]') || document.body;
    const text = root?.innerText || '';
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash, 31) + text.charCodeAt(i) | 0;
    return hash;
  }
  function ready() {
    const current = fingerprint();
    if (waiting && current === source) return false;
    const hadPendingNavigation = waiting;
    waiting = false;
    source = current;
    if (hadPendingNavigation && chrome.runtime.id) {
      chrome.runtime.sendMessage({type:'reader-state', ...state()}).catch(()=>{});
    }
    return true;
  }
  function navigation() {
    if (page === location.href) return;
    const newPath = new URL(page).pathname !== location.pathname;
    const anchor = page.split('#')[0] === location.href.split('#')[0] &&
      (!location.hash || document.getElementById(location.hash.slice(1)));
    page = location.href;
    docId = newId();
    generation++;
    margins?.clear();
    notes = null;
    annotations.clear();
    marks = null;
    busy();
    if (!anchor) {
      evaluated = false;
      reason = probability = undefined;
      // Query updates while typing, filtering or closing dialogs must not
      // clear the interaction guard for this page.
      if (newPath) detector?.reset();
      deadline = performance.now() + windowMs;
      clearTimeout(timer);
      timer = null;
      retries = 0;
      waiting = source !== undefined;
      article = null;
      override = undefined;
      queue();
    }
    draw();
  }
  function eligible() {
    return automatic() && override === undefined && !reader.active() && !pendingRequest &&
      !waiting && detector?.untouched();
  }
  function maySwitch() {
    return performance.now() < deadline && eligible();
  }
  // A publisher may replace a sign-in placeholder with the accessible story.
  // Allow one fresh check for that transition only. Never restart after input,
  // a manual choice, a failed decision or a wall appearing over an open Reader.
  async function waitForAccess(ticket) {
    const until = performance.now() + 5000;
    while (performance.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 200));
      if (!chrome.runtime.id || generation !== ticket || location.href !== page || !eligible()) return;
      if (detector.dialogState() === 'blocked') continue;
      deadline = performance.now() + windowMs;
      evaluated = false;
      retries = 0;
      return checkArticle(false);
    }
  }
  async function checkArticle(allowGate = true) {
    if (evaluated || !maySwitch()) return;
    const publisher = rule?.mode === 'reader';
    const candidate = detector.candidate(publisher);
    if (!candidate) return;
    if (!maySwitch()) return;
    if (candidate.reason) {
      explain(candidate.reason);
      // A transcript may still be rendering. The other exclusions are final.
      evaluated = candidate.reason !== 'media';
      if (allowGate && !candidate.final && candidate.reason === 'access') return waitForAccess(generation);
      return;
    }
    // Never retry a negative, failed or timed-out decision on DOM mutations.
    // Leave the live original visible and interactive throughout the check.
    evaluated = true;
    const ticket = generation;
    const current = () => chrome.runtime.id && generation === ticket && location.href === page;
    function valid() {
      if (!current()) return false;
      if (maySwitch()) return true;
      explain('interrupted');
      return false;
    }
    let route = 'publisher', score;
    let local = settings.decisions === false;
    let delayed = false;
    if (!candidate.fast && !local) {
      explain('checking');
      delayed = true;
      const reply = await chrome.runtime.sendMessage({type:'decide',signals:candidate.signals}).catch(()=>null);
      if (!valid()) return;
      const answer = reply?.result?.decision;
      local = answer === 'local';
      score = reply?.result?.probability;
      route = 'ai';
      if (!local && answer !== 'article') return explain(Number.isFinite(score) ? 'ai' : 'unavailable',score);
    }
    if (!candidate.fast && local) {
      route = 'local';
      if (!candidate.strong) return explain('local');
    }
    // Wait for an ordinary dialog to go away without ever dismissing it or
    // submitting an answer. User input immediately invalidates the switch.
    while (current() && maySwitch() && detector.dialogState() === 'blocked') {
      explain('access');
      delayed = true;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (reason === 'access' && !maySwitch()) return;
    if (!valid()) return;
    // A synchronous classification already examined this exact DOM.
    if (delayed) {
      const latest = detector.candidate(publisher);
      if (!latest?.signals || latest.identity !== candidate.identity ||
          (route === 'local' && !latest.strong) || (route === 'publisher' && !latest.fast)) {
        return explain(latest?.reason || 'ineligible');
      }
    }
    // Extract the current document only after a positive decision. Loading
    // share buttons or footer links no longer invalidates a stable article.
    const story = extract();
    if (!valid()) return;
    if (!story) return explain('ineligible');
    source = fingerprint();
    article = story;
    reason = route;
    probability = score;
    draw();
  }
  function refresh() {
    if (!chrome.runtime.id) return;
    navigation();
    if (!reader.active() && ready()) {
      if (override === true && !article) {
        article = readableArticle();
        draw();
      } else if (!evaluated && maySwitch()) {
        checkArticle().catch(()=>{ evaluated = true; explain('unavailable'); });
      }
    }
  }
  chrome.runtime.onMessage.addListener((message, _, reply) => {
    navigation();
    switch (message.type) {
      case 'capture': {
        if (!ready()) return reply({...state(), title:document.title, text:''});
        const limited = restriction();
        if ('expectedAccess' in message && JSON.stringify(message.expectedAccess) !== JSON.stringify(accessInfo(limited))) {
          return reply({...panelState(limited),scopeChanged:true});
        }
        if (!limited) reply({...reader.capture(), docId});
        else reply({docId,url:page,title:limited.topic,preview:true,
          text:annotations.snapshot(limited.article)?.text || ''});
        break;
      }
      case 'status': reply(panelState()); break;
      case 'article':
        try { reply(documentAction(message)); }
        catch (error) { reply({error:error.message}); }
        break;
      case 'reader': reply(toggle(message.enabled ?? !reader.active())); break;
    }
  });
  globalThis.__nhiContentLoaded = true;
  // Some Chromium builds don't register suggested shortcuts for unpacked
  // extensions. Use trusted page keystrokes only for those unbound commands.
  chrome.runtime.sendMessage({type:'reader-shortcuts'}).then(unbound => {
    if (!unbound?.length) return;
    window.addEventListener('keydown', event => {
      if (!chrome.runtime.id || !event.isTrusted || event.repeat || event.isComposing ||
          !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
      const cmd = event.code === 'KeyR' ? 'reader' : event.code === 'KeyA' ? 'panel' : null;
      if (!unbound.includes(cmd)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (cmd === 'reader') toggle(!reader.active());
      else ask();
    },true);
  }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.readerSettings || changes.siteRules)) return;
    const next = changes.readerSettings ? changes.readerSettings.newValue || {} : settings;
    const nextRule = changes.siteRules ? NHISites.match(location.hostname,changes.siteRules.newValue) : rule;
    const reset = nextRule?.mode !== rule?.mode || nextRule?.domain !== rule?.domain ||
      (!rule && (settings.auto !== false) !== (next.auto !== false));
    if ((next.decisions !== false) !== (settings.decisions !== false)) {
      generation++;
      if (reason === 'checking') explain('interrupted');
    }
    settings = next;
    rule = nextRule;
    if (reset) {
      generation++;
      evaluated = false;
      if (!reader.active() || !automatic()) reason = probability = undefined;
      deadline = performance.now() + windowMs;
      override = undefined;
      if (!automatic()) busy();
      if (!automatic() || !reader.active()) article = null;
      if (!reader.active() && automatic()) refresh();
    }
    draw();
  });
  // Navigation events also cover pushState-based sites. Retry when a client
  // renders prose later, with a bound on how often to parse a busy page.
  function queue() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (waiting || retries++ < 6) refresh();
    }, 175);
  }
  window.navigation?.addEventListener('currententrychange', navigation);
  window.addEventListener('popstate', navigation);
  window.addEventListener('hashchange', navigation);
  (preloaded || chrome.storage.local.get(preferences)).then(({readerSettings,siteRules}) => {
    rule = NHISites.match(location.hostname, siteRules);
    if (readerSettings) settings = readerSettings;
    notify();
    refresh();
    new MutationObserver(() => {
      navigation();
      if (!article && (waiting || (!evaluated && retries < 6 && maySwitch()))) queue();
    }).observe(document.documentElement,{childList:true,subtree:true,characterData:true});
    window.addEventListener('pageshow', refresh);
  });
})();
