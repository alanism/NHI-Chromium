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
  // A full-text copy loaded for a gated page: {article, source:'page'|'archive'|'translate'|'anonymous'}.
  let fullCopy = null, fullRequest = null;
  let timer, retries = 0, source, waiting = false;
  let marks = null, rule = null, intent, pendingRequest, timeout;
  let alternate, translationPlan, busyTask, readerId;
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
    if (fullCopy) {
      // A publisher can restore the article in place after sign-in. When the
      // gate is gone, prefer the fresh page over a stored copy.
      if (!globalThis.NHIPreview?.read()) return null;
      return {article:fullCopy, topic:fullCopy.title, full:fullCopy.full};
    }
    const original = article?.translated ? alternate?.article : article;
    if (reader.active() && original?.preview) return {article:original,topic:original.title};
    return globalThis.NHIPreview?.read() ?? null;
  }
  function readableArticle(limited = restriction()) {
    if (reader.active() && article?.translated && matchesReader(limited)) return article;
    if (limited) return limited.article;
    return reader.active() ? article : (extract() || plainArticle());
  }
  function matchesReader(limited) {
    const original = article?.translated ? alternate?.article : article;
    return !!original && (limited ? limited.article === original : !original.preview && !original.full);
  }
  const wordCount = text => text?.match(/\S+/gu)?.length || 0;
  const countedWords = new WeakMap();
  function articleWords(article) {
    if (!article) return 0;
    let words = countedWords.get(article);
    if (words === undefined) countedWords.set(article, words = wordCount(article.textContent));
    return words;
  }
  function accessInfo(limited) {
    if (!limited) return undefined;
    const info = {topic:limited.topic, words:articleWords(limited.article)};
    if (limited.full) info.full = limited.full;
    return info;
  }
  // Only accept a copy that adds a substantial passage beyond the preview.
  function addsProse(candidate, preview) {
    const words = articleWords(candidate);
    return words >= 60 && words - wordCount(preview) >= 50;
  }
  // First use prose already in the page DOM. 'safe' (the default Read full
  // article action) then asks the Internet Archive only. Google Translate and
  // direct copies are separate, explicitly chosen actions because each
  // contacts a third party. None of these routes signs in or sends cookies.
  function readFull(route = 'safe') {
    const mode = route === 'translate' || route === 'anonymous' ? route : 'safe';
    if (!fullRequest) fullRequest = runFullRead(mode).finally(() => { fullRequest = null; });
    return fullRequest;
  }
  function noCopyMessage(route) {
    if (route === 'translate') return 'No Google Translate copy was found. Try another source.';
    if (route === 'anonymous') return 'No direct copy was found. Try Find other reporting.';
    return 'No full-text copy was found in the page or the Internet Archive. Try another source.';
  }
  async function runFullRead(route) {
    if (fullCopy) {
      if (!reader.active()) toggle(true, 'manual');
      return panelState();
    }
    if (!ready()) throw new Error('Waiting for new page text. Try again after the page loads.');
    const origin = page, ticket = docId, print = fingerprint();
    const current = () => chrome.runtime.id && page === origin && docId === ticket;
    const unchanged = () => {
      if (!current()) throw new Error('Page changed. Please try again.');
      if (fingerprint() !== print) throw new Error('Page changed. Please try again.');
    };
    const preview = globalThis.NHIPreview?.read()?.article?.textContent || '';
    let found = reader.extractFull?.();
    let source = 'page';
    if (!addsProse(found, preview)) {
      found = null;
      for (const name of route === 'safe' ? ['archive'] : [route]) {
        const copy = await chrome.runtime.sendMessage({type:'fulltext', route:name, url:origin})
          .catch(() => null);
        unchanged();
        if (!copy?.html) continue;
        const candidate = reader.extractHtml(copy.html, origin);
        if (addsProse(candidate, preview)) { found = candidate; source = name; break; }
      }
    }
    if (!found) throw new Error(noCopyMessage(route));
    found = {...found, full:source};
    delete found.preview;
    fullCopy = found;
    toggle(true, 'manual');
    return panelState();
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
      ...state(), access, intent, readerId:reader.active() ? readerId : undefined,
      translated:!!article?.translated, cachedTranslation:!!alternate,
      translatedTitle:article?.translated ? article.title : undefined,
      highlights:marks?.items ?? null, shown:!!marks?.visible && reader.active(),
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
    const working = !!(intent || pendingRequest);
    reader.setHighlighter({shown:!!marks?.visible, count:marks?.items.length ?? 0,
      busy:working && busyTask !== 'translate', locked:working});
    reader.setTranslation({translated:!!article?.translated, cached:!!alternate,
      busy:working, translating:working && busyTask === 'translate'});
  }
  function busy(token, opening = false, task = 'highlight') {
    clearTimeout(timeout);
    busyTask = task;
    if (!token || task !== 'translate') translationPlan = null;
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
    openTool('highlight');
  }
  function openTool(task) {
    if (!reader.active() || intent || pendingRequest) return;
    // A trusted reader click can open a fresh panel. Its one-use token is
    // scoped to this document and expires if the panel never connects.
    const token = newId();
    busy(token,true,task);
    ask().then(opened => {
      if (intent !== token) return;
      if (opened) notify();
      else busy();
    });
  }
  function mount() {
    readerId = newId();
    reader.mount(article, settings, inlineHighlight, ask, () => {
      if (override === undefined || (!article.preview && !fullCopy && restriction())) toggle(false,'access');
    }, () => openTool('translate'));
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
        if (article?.translated) ({article,marks,notes} = alternate);
        alternate = null;
        margins?.clear();
        annotations.clear();
        reader.unmount();
      }
    }
    notify();
  }

  // Cache each language's exact article and annotations for this Reader
  // session. Only swap after all batches succeed, keeping the source intact.
  function switchLanguage(next) {
    const paper = reader.scroller();
    const position = paper.scrollTop / Math.max(1, paper.scrollHeight - paper.clientHeight);
    margins?.clear();
    annotations.clear();
    try {
      reader.replaceLanguage(next.article);
      readerId = newId();
      alternate = {article,marks,notes};
      ({article,marks,notes} = next);
    } finally {
      busy();
      if (marks?.visible) marks.items = annotations.paint(marks.items);
      draw();
      paper.scrollTop = position * (paper.scrollHeight - paper.clientHeight);
    }
    return panelState();
  }

  function translationAction(message, limited) {
    if (!reader.active() || message.readerId !== readerId || !matchesReader(limited)) {
      throw new Error('Reader text changed. Reopen AI Reader and try again.');
    }
    if (message.action === 'switch-language') {
      if (!alternate || pendingRequest) throw new Error('Translation is unavailable. Try again.');
      return switchLanguage(alternate);
    }
    if (message.action === 'translation-source') {
      if (!message.requestId || pendingRequest || alternate) throw new Error('Reader is busy. Try again.');
      translationPlan = reader.translationPlan(article);
      busy(message.requestId, false, 'translate');
      return {...state(),segments:translationPlan.segments};
    }
    if (!translationPlan || pendingRequest !== message.requestId) {
      throw new Error('Translation stopped. Please try again.');
    }
    if (message.action === 'translation-check') {
      busy(message.requestId, false, 'translate');
      return state();
    }
    return switchLanguage({article:translationPlan.apply(message.values)});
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
      const task = busyTask;
      if (claimed) busy();
      return {...state(),claimed,task};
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
    if (action === 'edition-source') {
      if (!limited || limited.full) throw new Error('The page access changed.');
      // Only the public headline and article metadata. Never fall back to
      // document.title (often a sign-in prompt), the URL or page capture.
      const meta = name => document.querySelector('meta[' + name + ']')?.content || '';
      const byline = document.querySelector('article [rel="author"], article .byline, article .author');
      const author = meta('name="author" i') || (byline?.checkVisibility() && byline.innerText) || '';
      const date = meta('property="article:published_time" i') || meta('itemprop="datePublished" i') ||
        document.querySelector('article time[datetime],main time[datetime]')?.dateTime || '';
      return {...state(), headline:limited.topic, author, date:date.slice(0,10)};
    }
    if (['translation-source','translation-check','translation-apply','switch-language'].includes(action)) {
      return translationAction(message, limited);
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
      const articleOut = {...snapshot, url:page, preview:!!current.preview};
      if (current.translated) articleOut.translated = true;
      if (current.full) articleOut.full = current.full;
      return {...panelState(limited), article:articleOut, model:marks?.model, notes:notes?.items};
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
      alternate = null;
      evaluated = false;
      reason = probability = undefined;
      fullCopy = null;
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
        if (reader.active() && article?.translated && matchesReader(limited)) {
          reply({docId, url:page, title:article.title, preview:!!article.preview,
            text:annotations.snapshot(article).text});
        } else if (!limited) reply({...reader.capture(), docId});
        else reply({docId,url:page,title:limited.topic,preview:!limited.full,
          ...(limited.full ? {full:limited.full} : {}),
          text:annotations.snapshot(limited.article)?.text || ''});
        break;
      }
      case 'status': reply(panelState()); break;
      case 'article':
        if (message.action === 'full') {
          if (message.docId !== docId || message.url !== page) {
            reply({error:'Page changed. Please try again.'});
            break;
          }
          const limited = restriction();
          if ('expectedAccess' in message &&
              JSON.stringify(message.expectedAccess) !== JSON.stringify(accessInfo(limited))) {
            reply({...panelState(limited), scopeChanged:true});
            break;
          }
          readFull(message.source).then(reply).catch(error => reply({error:error.message}));
          return true;
        }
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
