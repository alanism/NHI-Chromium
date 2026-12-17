// Runs in the extension's isolated world. The original document stays alive
// behind the reader. Full-page questions and Reader translations have separate inputs.
(() => {
  'use strict';
  if (typeof globalThis.NHIReader?.capture === 'function') return;

  const ADS = `
    ins.adsbygoogle, [data-ad-slot], [data-ad-client], [data-ad-unit],
    [id^="div-gpt-ad-"], [id^="google_ads_iframe_"],
    iframe[src*="doubleclick.net/"], iframe[src*="googlesyndication.com/"],
    .advertisement, .ad-banner, .ad-container, .ad-slot, .ad-unit,
    [aria-label="Advertisement" i], [aria-label="Advertisements" i]`;
  const SKIP = `
    [data-nhi-ui], [hidden], [aria-hidden="true" i], [role="textbox"],
    [role="searchbox"], [role="combobox"], [role="spinbutton"],
    script, style, noscript, template, input, textarea, select, option, output,
    canvas, object, embed, audio, video, svg, dialog:not([open]), ${ADS}`;

  // A sheet also catches late ad slots without repeatedly walking the DOM.
  // Scope the scroll/focus lock to the host's lifetime, even on SPA rewrites.
  const pageSheet = new CSSStyleSheet();
  pageSheet.replaceSync(`
    :is(${ADS}) { display: none !important; }
    html:has(> #nhi-reader[data-nhi-ui]) { overflow: hidden !important; }
    html:has(> #nhi-reader[data-nhi-ui]) > body:not(:has(> #onetrust-consent-sdk)),
    html:has(> #nhi-reader[data-nhi-ui]) > body:has(> #onetrust-consent-sdk) > :not(#onetrust-consent-sdk) {
      interactivity: inert !important;
    }
  `);
  document.adoptedStyleSheets.push(pageSheet);

  function hidden(el, style) {
    return el.isContentEditable || style.display === 'none' ||
      style.visibility !== 'visible' || style.opacity === '0' ||
      style.contentVisibility === 'hidden' || style.webkitTextSecurity !== 'none';
  }

  // Walk rendered nodes in reading order, including offscreen paragraphs,
  // slotted content, open shadow DOM and accessible child documents. Never
  // read a form's value or serialize the page's markup, attributes or scripts.
  function capture() {
    const parts = [];
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.data.replace(/\s+/g, ' '));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const style = getComputedStyle(node);
      if (node.matches(SKIP) || hidden(node, style)) return;

      const block = !/^(inline|contents|ruby)/.test(style.display);
      if (block || node.localName === 'br') parts.push('\n');
      if (node.localName === 'img' && node.alt) {
        parts.push(' ', node.alt, ' ');
      } else if (node.localName === 'iframe') {
        const body = node.contentDocument?.body;
        if (body) visit(body);
      } else if (node.localName === 'details' && !node.open) {
        const summary = node.querySelector(':scope > summary');
        if (summary) visit(summary);
      } else {
        const children = node.localName === 'slot' && node.assignedNodes
          ? node.assignedNodes({ flatten: true })
          : (node.shadowRoot ?? node).childNodes;
        for (const child of children) visit(child);
      }
      if (block) parts.push('\n');
    }
    if (document.body && document.designMode !== 'on') visit(document.body);
    return {
      title: document.title, url: location.href,
      text: parts.join('').replace(/[ \t]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim(),
    };
  }

  // A feed of excerpts, a search page or a text editor shouldn't be treated
  // as one article just because it has a lot of text.
  function articleThreshold(preferReader) {
    const { body } = document;
    if (!body || document.designMode === 'on' || body.isContentEditable ||
        body.matches('[role="application"]') ||
        /^\/(search|results)(\/|$)/i.test(location.pathname) ||
        body.querySelector('main[role="application"], [role="main"][contenteditable="true"]')) return 0;

    const articles = body.querySelectorAll('article, [itemprop="articleBody"]:not(article *)');
    const declared = document.querySelector('meta[property="og:type" i][content="article" i]');
    if (!declared && (articles.length > 1 || body.querySelector('[role="feed"]')) &&
        !body.querySelector('article h1, article [itemprop="articleBody"]')) return 0;

    // A publisher's sign-in form disqualifies the short-page shortcut only.
    // Full-length articles still go through the normal extraction checks.
    const preferShort = preferReader && (declared || articles.length === 1) &&
      !body.querySelector('[role="feed"]') && ![...body.querySelectorAll('input[type="password"]')].some(
        el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    const threshold = preferShort ? 100 : (declared || articles.length ? 280 : 540);
    let prose = 0;
    for (const el of body.querySelectorAll('p, pre, article:has(> br)')) {
      if (el.isContentEditable || el.closest('aside, nav, footer, form, [role="textbox"]')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const length = el.textContent.trim().length;
      if (length >= (preferShort ? 25 : 65)) prose += length;
      if (prose >= threshold) return threshold;
    }
    return 0;
  }

  // Readability mutates its input and cannot see styles from external sheets
  // on a detached clone. Prune invisible and interactive subtrees using the
  // live tree, then run the extractor on the copy.
  const COPY_SKIP = `${SKIP}, iframe, button, nav, aside, details:not([open]),
    #onetrust-consent-sdk, [aria-modal="true"], .subscription-widget, .subscription-widget-wrap,
    .dt-post-preview:not(:has(h1)), .post-preview:has(.dt-post-preview-subtitle):not(:has(h1))`;
  function articleCopy() {
    const copy = document.cloneNode(true);
    const source = document.body.querySelectorAll('*');
    const targets = copy.body.querySelectorAll('*');
    for (let i = 0; i < source.length; i++) {
      if (!targets[i].isConnected) continue;
      const el = source[i];
      if (el.matches(COPY_SKIP) || hidden(el, getComputedStyle(el))) targets[i].remove();
    }
    // Responsive layouts can ship the entire article twice. Readability
    // may concatenate both copies, making every highlight ambiguous. Keep
    // individual repeated sentences and nested article bodies intact.
    const seen = new Map();
    for (const el of copy.body.querySelectorAll('article, [itemprop="articleBody"]')) {
      if (!el.isConnected || el.querySelectorAll('p').length < 2) continue;
      const text = el.textContent.replace(/\s+/gu, ' ').trim();
      if (text.length < 280) continue;
      const prior = seen.get(text);
      if (!prior) seen.set(text, el);
      else if (!prior.contains(el)) el.remove();
    }
    return copy;
  }

  // Readability treats "header" as navigation and can discard link-heavy
  // image wrappers. Keep the actual section titles and figures in place.
  function prepareBody(root) {
    for (const heading of root.querySelectorAll('h2.header-anchor-post,h3.header-anchor-post,h4.header-anchor-post')) {
      heading.classList.remove('header-anchor-post');
    }
    for (const figure of root.querySelectorAll('.captioned-image-container > figure:only-child')) {
      figure.parentElement.replaceWith(figure);
    }
    // CNN nests captions and credits in multiple metadata wrappers. Use
    // a plain figure so the credit stays beside its image or video position.
    for (const media of root.querySelectorAll('.article__content > :is(.image_large-elevate,.interactive-video-elevate)')) {
      const credit = media.querySelector('.media__metadata figcaption');
      if (!credit || media.querySelector('p')) continue;
      const figure = root.ownerDocument.createElement('figure');
      const image = media.querySelector('img');
      if (image) figure.append(image);
      const caption = media.querySelector('[data-editable="metaCaption"]')?.textContent.trim();
      if (caption) credit.prepend(caption + ' ');
      else if (media.matches('.interactive-video-elevate')) credit.prepend('Video credit: ');
      figure.append(credit);
      media.replaceWith(figure);
    }
  }

  // Readability can drop a header as navigation and a separate introduction
  // or correction as a low-scoring sibling. Save just those editorial blocks
  // from the already pruned copy, before Readability rearranges it.
  const INTRO = '[itemprop="alternativeHeadline"],[data-testid="subheadline"],[data-testid="subtitle"],' +
    '[class*="subtitle" i],[class*="standfirst" i],.subheadline,.dek,.article-dek,.article__dek,.preamble';
  const CORRECTION = '.correction,.correction-elevate,[data-component-name="correction"]';
  const NON_EDITORIAL = 'footer,form,dialog,figure,[role="dialog"],[role="navigation"],[role="complementary"],' +
    '[class*="promo" i],[class*="related" i],.subscribe,.subscribe-widget,.post-preview:not(article,:has(h1)),' +
    '.comments,.comment,.comment-body,.byline,[rel="author"]';
  const normalize = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  function editorialBlocks(copy) {
    const title = copy.querySelector('article h1') || copy.querySelector('main h1,[role="main"] h1');
    const story = title?.closest('article');
    const root = story || title?.closest('main,[role="main"]');
    if (!root) return [];
    const single = !story && root.querySelectorAll('article').length === 1;
    const belongs = el => (single || el.closest('article') === story) && !el.closest(NON_EDITORIAL);
    const blocks = [];
    const candidates = INTRO + ',' + CORRECTION;
    for (const el of root.querySelectorAll(candidates)) {
      if (!belongs(el) || !(title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (el.parentElement.closest(candidates)) continue;
      const correction = el.matches(CORRECTION);
      const paragraphs = el.querySelector('p,h2,h3,h4,h5,h6')
        ? el.querySelectorAll('p,h2,h3,h4,h5,h6,time:not(h2 *,h3 *,h4 *,h5 *,h6 *,p *)') : [el];
      for (const part of paragraphs) {
        if (!belongs(part) || part.querySelector(NON_EDITORIAL)) continue;
        const text = normalize(part.textContent);
        const link = part.querySelector('a[href]');
        if (!text || part.closest('a[href]') || (link && normalize(link.textContent) === text)) continue;
        blocks.push({ text, correction });
      }
    }
    return blocks;
  }

  function restoreBlocks(blocks, article, cleaned) {
    if (!blocks.length) return;
    const key = text => normalize(text).toLowerCase();
    const present = key(cleaned.textContent);
    const seen = new Set([key(article.title), key(article.byline || '')]);
    const retained = new Map();
    for (const el of cleaned.querySelectorAll('p,h1,h2,h3,h4,h5,h6,time')) {
      const value = key(el.textContent);
      if (!retained.has(value)) retained.set(value, el);
    }
    let previous;
    for (const {text, correction} of blocks) {
      const value = key(text);
      if (seen.has(value)) continue;
      seen.add(value);
      // A surviving subtitle anchors the following preamble. A short label
      // such as "Correction" can also occur inside unrelated sentences.
      if (retained.has(value)) {
        if (!correction) previous = retained.get(value);
        continue;
      }
      if (value.length >= 32 && present.includes(value)) continue;
      // Plain text keeps untrusted attributes and embedded controls out.
      const p = cleaned.ownerDocument.createElement('p');
      p.textContent = text;
      if (correction) cleaned.append('\n', p);
      else {
        if (previous) previous.after('\n', p);
        else cleaned.prepend(p, '\n');
        previous = p;
      }
    }
  }

  const SAFE_HTML = {
    ALLOWED_TAGS: ('p div span section article h1 h2 h3 h4 h5 h6 a img figure figcaption ' +
      'ul ol li dl dt dd table caption thead tbody tfoot tr th td blockquote q pre code kbd ' +
      'samp var hr br wbr strong b em i u s mark abbr time sub sup small cite ruby rt rp').split(' '),
    ALLOWED_ATTR: ('href src alt title id rowspan colspan scope datetime dir lang start reversed').split(' '),
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i,
  };

  // Keep the closed-reader text index and mounted article in lockstep.
  function articleFragment(article) {
    return DOMPurify.sanitize(article.content, { ...SAFE_HTML, RETURN_DOM_FRAGMENT: true });
  }

  // Start from the same sanitized fragment as mount(). Keep attributes,
  // code, UI, highlights and notes out of the translation request.
  function translationPlan(article) {
    const fragment = articleFragment(article);
    const body = fragment.ownerDocument.createElement('div');
    body.append(fragment);
    const segments = [], targets = [];
    const english = {...article, translated:true, lang:'en', dir:'ltr'};
    function include(target, key) {
      const value = target[key];
      if (!value || !/\p{L}/u.test(value)) return;
      segments.push(value.trim());
      targets.push({target,key});
    }
    include(english, 'title');
    include(english, 'byline');
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement.closest('pre,code,kbd,samp,var')) include(node, 'data');
    }
    if (!segments.length) throw new Error('No Reader text to translate.');
    return {segments, apply(values) {
      if (!Array.isArray(values) || values.length !== targets.length ||
          values.some(value => typeof value !== 'string' || !value.trim())) {
        throw new Error('Incomplete translation. Please try again.');
      }
      targets.forEach(({target,key}, index) => {
        // Model output only replaces text. Preserve spaces around inline links.
        target[key] = target[key].replace(/\S[\s\S]*\S|\S/u, () => values[index].trim());
      });
      for (const element of body.querySelectorAll('[lang],[dir]')) {
        element.removeAttribute('lang');
        element.removeAttribute('dir');
      }
      english.content = body.innerHTML;
      english.textContent = body.textContent;
      english.length = body.textContent.length;
      return english;
    }};
  }

  function extract(preferReader = false) {
    const threshold = articleThreshold(preferReader);
    if (!threshold || document.getElementsByTagName('*').length > 30000) return null;
    try {
      const copy = articleCopy();
      prepareBody(copy.body);
      const blocks = editorialBlocks(copy);
      const article = new Readability(copy, { charThreshold: threshold }).parse();
      if (!article || article.length < threshold) return null;
      const cleaned = DOMPurify.sanitize(article.content, { ...SAFE_HTML, RETURN_DOM: true });
      const links = [...cleaned.querySelectorAll('a')].reduce((n, a) => n + a.textContent.length, 0);
      if (links > cleaned.textContent.length * 0.35) return null;
      article.title ||= document.querySelector('h1')?.innerText || document.title;
      restoreBlocks(blocks, article, cleaned);
      article.content = cleaned.innerHTML;
      article.textContent = cleaned.textContent;
      article.length = article.textContent.length;
      return article;
    } catch {
      // Unusual or malformed pages should keep working in their original view.
      return null;
    }
  }

  // Full-text extraction ignores the gate that hides prose already delivered to
  // the browser. It runs on a detached copy; the live page is never changed.
  const FULL_SKIP = `[data-nhi-ui], [role="textbox"], [role="searchbox"], [role="combobox"],
    [role="spinbutton"], script, style, noscript, template, link, meta, input, textarea, select,
    option, output, canvas, object, embed, audio, video, svg, img, picture, source, iframe,
    button, nav, aside, footer, form, #onetrust-consent-sdk, dialog:not([open]),
    [aria-modal="true"], ${ADS}`;
  const revealProps = ['display','visibility','opacity','filter','clip-path','clip','mask-image',
    'max-height','max-width','overflow','overflow-x','overflow-y','webkit-text-security'];
  function reveal(el) {
    const style = el.hasAttribute('style');
    if (!style && !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true') return;
    if (el.hasAttribute('hidden')) el.removeAttribute('hidden');
    if (el.getAttribute('aria-hidden') === 'true') el.removeAttribute('aria-hidden');
    if (style) for (const prop of revealProps) {
      if (el.style.getPropertyValue(prop)) el.style.removeProperty(prop);
    }
  }
  function gateRule() {
    const detection = globalThis.NHIDetection;
    const gates = detection?.gates.split(',').filter(sel =>
      !/^(?:input|iframe|#challenge|\[data-testid="sign-in-gate")/.test(sel)).join(',') || '';
    const prompt = el => !!gates && el.matches(gates) && el.textContent.length < 2400 &&
      detection.accessText(el.textContent.replace(/\s+/g,' ')) &&
      !el.querySelector('article,[itemprop="articleBody"]');
    return {gates, prompt};
  }
  function fullCopy() {
    const copy = document.cloneNode(true);
    const source = document.body.querySelectorAll('*');
    const targets = copy.body.querySelectorAll('*');
    const {prompt} = gateRule();
    for (let i = 0; i < source.length; i++) {
      const el = source[i], target = targets[i];
      if (!target?.isConnected) continue;
      if (el.matches(FULL_SKIP) || el.isContentEditable || getComputedStyle(el).webkitTextSecurity !== 'none') {
        target.remove();
        continue;
      }
      // Remove a small subscription prompt, never a wrapper around the story.
      if (prompt(el)) { target.remove(); continue; }
      reveal(target);
    }
    return copy;
  }
  function cleanExtracted(content) {
    const cleaned = DOMPurify.sanitize(content, { ...SAFE_HTML, RETURN_DOM: true });
    // A gate prompt can survive beside real prose. Drop short prompt blocks.
    for (const el of cleaned.querySelectorAll('p,h1,h2,h3,h4,h5,h6')) {
      const text = normalize(el.textContent);
      if (text.length < 260 && globalThis.NHIDetection?.accessText(text)) el.remove();
    }
    return cleaned;
  }
  function finishExtracted(article, cleaned, title) {
    const links = [...cleaned.querySelectorAll('a')].reduce((n, a) => n + a.textContent.length, 0);
    const textContent = cleaned.textContent;
    if (!textContent.trim() || links > textContent.length * 0.35) return null;
    article.title = normalize(title || '') || article.title || '';
    article.content = cleaned.innerHTML;
    article.textContent = textContent;
    article.length = textContent.length;
    return article;
  }
  function extractFull() {
    try {
      if (!document.body || document.getElementsByTagName('*').length > 30000) return null;
      const copy = fullCopy();
      prepareBody(copy.body);
      const heading = copy.querySelector('article h1, main h1, h1')?.textContent;
      const article = new Readability(copy, { charThreshold: 100 }).parse();
      if (!article?.content || typeof article.textContent !== 'string' ||
          article.textContent.trim().length < 280) return null;
      const cleaned = cleanExtracted(article.content);
      return finishExtracted(article, cleaned,
        heading || document.querySelector('h1')?.innerText || document.title);
    } catch { return null; }
  }

  // Parse a fetched or archived HTML string in an inert document. Scripts do
  // not run, subresources never load, and images are removed so rendering the
  // copy cannot leak a request to the publisher or a third party.
  const FETCH_SKIP = 'script,style,noscript,template,iframe,frame,frameset,object,embed,' +
    'form,input,textarea,select,button,nav,aside,footer,dialog,link,meta,base,img,picture,' +
    'source,video,audio,svg,canvas';
  function extractHtml(html, href) {
    try {
      if (typeof html !== 'string' || !html.trim()) return null;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (!doc.body || doc.getElementsByTagName('*').length > 40000) return null;
      doc.querySelectorAll(FETCH_SKIP).forEach(el => el.remove());
      const {prompt} = gateRule();
      for (const el of [...doc.body.querySelectorAll('*')]) {
        if (!el.isConnected) continue;
        if (prompt(el)) { el.remove(); continue; }
        reveal(el);
      }
      // Readability moves the headline out of the document while parsing.
      const heading = doc.querySelector('article h1, main h1, h1')?.textContent;
      const article = new Readability(doc, { charThreshold: 100 }).parse();
      if (!article?.content || typeof article.textContent !== 'string' ||
          article.textContent.trim().length < 280) return null;
      const cleaned = cleanExtracted(article.content);
      let base;
      try { base = new URL(href); } catch { base = null; }
      if (base) for (const a of cleaned.querySelectorAll('a[href]')) {
        try { a.setAttribute('href', new URL(a.getAttribute('href'), base).href); }
        catch { a.removeAttribute('href'); }
      }
      const finished = finishExtracted(article, cleaned, heading);
      if (finished && base && (!finished.siteName || finished.siteName === base.hostname)) {
        finished.siteName = base.hostname.replace(/^www\./, '');
      }
      return finished;
    } catch { return null; }
  }

  const readerCSS = `
    :host {
      all: initial !important; position: fixed !important; inset: 0 !important;
      display: block !important; z-index: ${globalThis.NHIDetection?.paperZ ?? 2147483644} !important; contain: strict !important;
    }
    * { box-sizing: border-box; }
    .paper {
      --bg: #fcfbf8; --ink: #202328; --muted: #646b74; --rule: #dedfdc; --accent: #1553b7;
      --inset: #f0f1ef; color-scheme: light; background: var(--bg); color: var(--ink);
      height: 100%; overflow: auto; overscroll-behavior: contain; outline: none;
      font: 400 var(--size)/var(--leading) var(--family); text-align: start;
      overflow-wrap: anywhere; text-rendering: optimizeLegibility;
    }
    .paper[data-theme="sepia"] {
      --bg: #f5ebd6; --ink: #3b2b1e; --muted: #796248; --rule: #dccbad;
      --accent: #97511a; --inset: #eee1c7;
    }
    .paper[data-theme="dark"] {
      --bg: #191b1f; --ink: #e6e7ea; --muted: #a2aaba; --rule: #383d48;
      --accent: #8ebdff; --inset: #23272e; color-scheme: dark;
    }
    @media (prefers-reduced-motion: no-preference) {
      .paper::before {
        content: ""; display: block; height: 2px; position: sticky; top: 0;
        background: var(--accent); transform-origin: left;
        animation: progress linear both; animation-timeline: scroll(nearest block);
      }
      @keyframes progress { from { transform: scaleX(0); } to { transform: scaleX(1); } }
    }
    .paper > article {
      width: min(var(--measure), 100% - clamp(40px, 10vw, 120px)); margin: auto;
      padding: clamp(74px, 9vh, 116px) 0 24vh;
    }
    header { border-bottom: 1px solid var(--rule); padding-bottom: 1.4em; margin-bottom: 1.65em; }
    .headrow, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .headrow { justify-content: space-between; gap: 12px; }
    .actions button {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
      min-height: 32px; border: 1px solid var(--rule); border-radius: 8px;
      font: 500 13px/1.2 var(--sans); color: var(--ink); cursor: pointer; background: transparent;
    }
    .actions button:enabled:hover { background: var(--inset); }
    .actions button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .actions button[aria-pressed="true"] {
      color: var(--accent); border-color: currentColor;
      background: color-mix(in srgb, var(--accent) 7%, transparent);
    }
    .actions button:disabled { cursor: progress; color: var(--muted); }
    .actions svg { width: 16px; height: 16px; }
    .actions .count { font-weight: 600; font-variant-numeric: tabular-nums; }
    .meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px;
      color: var(--muted); font: 500 14px/1.5 var(--sans); }
    .source { color: var(--accent); font-weight: 600; }
    .author { color: var(--muted); font: 400 16px/1.5 var(--sans); }
    .preview { margin-top:1.2em; padding:10px 14px; background:var(--inset);
      border-inline-start:3px solid var(--accent); font:400 15px/1.5 var(--sans); }
    .preview strong { font-weight:600; }
    h1, h2, h3, h4, h5, h6 { text-wrap: balance; line-height: 1.22; letter-spacing: -.018em;
      margin: 1.7em 0 .65em; font-weight: 600; }
    header h1 { font-size: clamp(1.6em, 5.1vw, 2.45em); letter-spacing: -.033em;
      line-height: 1.12; margin: .44em 0 0; }
    .author { margin-top: 1em; }
    p, ul, ol, dl, figure, blockquote, pre, table { margin: 0 0 1.25em; }
    ul, ol { padding-inline-start: 1.4em; }
    li + li { margin-top: .35em; }
    p { text-wrap: pretty; }
    a { color: var(--accent); text-decoration-thickness: 1px; text-underline-offset: .16em; }
    a:hover { text-decoration-thickness: 2px; }
    mark[data-nhi-mark] {
      border-radius: .13em; box-decoration-break: clone; -webkit-text-fill-color: currentColor;
      /* The mark's ink and background are a contrast-tested pair. Preserve
         category colors even when Chromium remaps every mark to yellow. */
      forced-color-adjust: none; color-scheme: only light;
    }
    a mark[data-nhi-mark] { text-decoration: underline; text-underline-offset: .16em; }
    img { display: block; max-width: 100%; height: auto; margin: 1.5em auto .6em; }
    figcaption, caption { color: var(--muted); font: 400 14px/1.5 var(--sans); }
    hr { margin: 2em auto; border: 0; border-top: 1px solid var(--rule); }
    blockquote { border-inline-start: 3px solid var(--accent); padding-inline-start: 1.1em; }
    pre, code, kbd, samp { font-family: var(--mono);
      background: var(--inset); font-size: .88em; border-radius: 4px; }
    code, kbd { padding: .07em .25em; }
    pre { padding: 1em; overflow: auto; line-height: 1.55; }
    pre code { font-size: inherit; padding: 0; }
    table { display: block; overflow-x: auto; border-collapse: collapse; font-size: .88em; }
    th, td { padding: .45em .7em; border: 1px solid var(--rule); text-align: start; }
    th { background: var(--inset); }
    [id] { scroll-margin-top: 2.5em; }
  `;

  let view;
  function active() { return Boolean(view?.host.isConnected); }
  function scroller() { return active() ? view.paper : null; }

  function update(settings = {}) {
    if (!view) return;
    const { paper } = view;
    Object.assign(view.settings, settings);
    const { size = 20, lineHeight = 1.7, width = 700, theme = 'light', fontId = 'sans' } = view.settings;
    paper.dataset.theme = theme;
    paper.style.setProperty('--size', size + 'px');
    paper.style.setProperty('--leading', lineHeight);
    paper.style.setProperty('--measure', width + 'px');
    paper.style.setProperty('--sans', NHIFonts.family('sans'));
    paper.style.setProperty('--mono', NHIFonts.family('mono'));
    paper.style.setProperty('--family', NHIFonts.family(fontId));
    if (fontId !== view.fontId) {
      view.fontId = fontId;
      Promise.resolve(NHIFonts.load(fontId)).catch(() => { /* Keep the fallback stack. */ });
    }
  }

  function add(parent, tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  function action(parent, name, label, path, onClick) {
    const button = add(parent, 'button');
    button.type = 'button';
    button.dataset.nhiAction = name;
    button.setAttribute('aria-label', label);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    const icon = document.createElementNS(svg.namespaceURI, 'path');
    for (const [key, value] of Object.entries({ d: path, fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) {
      icon.setAttribute(key, value);
    }
    svg.append(icon);
    if (name === 'highlight') {
      const stripe = document.createElementNS(svg.namespaceURI, 'rect');
      for (const [key, value] of Object.entries({ x: 1, y: 20, width: 13, height: 4, rx: 1, fill: '#fbd84b' })) {
        stripe.setAttribute(key, value);
      }
      svg.append(stripe);
    }
    button.append(svg, label);
    button.addEventListener('click', event => {
      if (event.isTrusted && !button.disabled) onClick();
    });
    return button;
  }

  function setHighlighter({ shown = false, busy = false, locked = false, count = 0 } = {}) {
    if (!view?.highlight) return;
    const { highlight, total } = view;
    highlight.disabled = busy || locked;
    highlight.setAttribute('aria-pressed', String(shown));
    highlight.setAttribute('aria-busy', String(busy));
    total.hidden = !count && !busy;
    total.textContent = busy ? '…' : count ? String(count) : '';
    highlight.title = busy ? 'Finding key passages…' : count
      ? (shown ? 'Hide ' : 'Show ') + count + (count === 1 ? ' highlight' : ' highlights')
      : 'Highlight key passages with AI';
  }

  function setTranslation({translated, cached, busy, translating}) {
    const button = view?.translate;
    if (!button) return;
    const label = translating ? 'Translating…' : translated ? 'Show original text' :
      cached ? 'Show English' : 'Translate to English';
    button.disabled = busy;
    button.lastChild.data = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-busy', String(translating));
    button.title = !cached && !translating ? 'Translate Reader text with your Ask AI model' : label;
  }

  // The page owns its consent controls. Leave focus and pointer input with
  // the original overlay, including when it loads after the article.
  function watchDialogs(onBlocked) {
    if (!globalThis.NHIDetection) return;
    const {host} = view;
    function sync() {
      const state = globalThis.NHIDetection.dialogState();
      host.inert = state === 'consent';
      if (state === 'blocked') onBlocked?.();
    }
    // Look at inserted subtrees, not every mutation on a busy original page.
    const {gates,hasPrompt} = globalThis.NHIDetection;
    const relevant = '#onetrust-consent-sdk,[aria-modal="true"],dialog[open],' + gates;
    view.dialogObserver = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target.closest(relevant) ||
              record.attributeName === 'aria-modal' || record.attributeName === 'open') return sync();
        } else if (host.inert || record.target.closest(relevant) || [...record.addedNodes].some(node =>
          node.nodeType === Node.ELEMENT_NODE && (node.matches(relevant) || node.querySelector(relevant) || hasPrompt(node)))) {
          return sync();
        }
      }
    });
    view.dialogObserver.observe(document.body, {subtree:true,childList:true,
      attributeFilter:['style','class','hidden','aria-hidden','aria-modal','open']});
    sync();
  }

  function setStoryHeader(article) {
    const {story, headline, author, duration, language, preview} = view;
    story.lang = article.lang || document.documentElement.lang || '';
    story.dir = article.dir || 'auto';
    headline.textContent = article.title || '';
    if (author) author.textContent = article.byline;
    const words = article.textContent?.match(/\S+/g)?.length || 0;
    duration.textContent = Math.max(1, Math.ceil(words / 225)) + ' min read';
    language.hidden = !article.translated;
    language.textContent = article.translated ? 'English · AI translation' : '';
    if (preview) preview.textContent = 'Public preview · ' + words + ' words';
  }

  // Keep the mounted links, images and controls. Rebuilding the view here
  // can send new image requests to the site every time a language changes.
  function replaceLanguage(article) {
    const nodes = root => {
      root.normalize();
      const list = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: node => node === view.header ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
      });
      while (walker.nextNode()) list.push(walker.currentNode);
      return list;
    };
    const mounted = nodes(view.story);
    const incoming = nodes(articleFragment(article));
    if (mounted.length !== incoming.length || mounted.some((node,i) => node.nodeName !== incoming[i].nodeName)) {
      throw new Error('Reader text changed. Reopen AI Reader and try again.');
    }
    mounted.forEach((node,i) => {
      if (node.nodeType === Node.TEXT_NODE) node.data = incoming[i].data;
      else for (const key of ['lang','dir']) {
        const value = incoming[i].getAttribute(key);
        if (value === null) node.removeAttribute(key);
        else node.setAttribute(key,value);
      }
    });
    setStoryHeader(article);
  }

  function mount(article, settings, onHighlight, onAsk, onBlocked, onTranslate) {
    if (!article) return;
    unmount();
    const host = document.createElement('div');
    host.id = 'nhi-reader';
    host.setAttribute('data-nhi-ui', '');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(readerCSS);
    root.adoptedStyleSheets = [sheet];
    const paper = add(root, 'main', 'paper');
    paper.tabIndex = 0;
    paper.setAttribute('aria-label', 'Reader');
    const story = add(paper, 'article');
    const header = add(story, 'header');
    const headrow = add(header, 'div', 'headrow');
    const meta = add(headrow, 'div', 'meta');
    add(meta, 'span', 'source', article.siteName || location.hostname.replace(/^www\./, ''));
    const date = new Date(article.publishedTime);
    if (article.publishedTime && Number.isFinite(date.getTime())) {
      add(meta, 'time', '', date.toLocaleDateString(undefined, { dateStyle: 'medium' }));
    }
    const duration = add(meta, 'span');
    const language = add(meta, 'span', 'source');
    let highlight, total, translate;
    if (onHighlight || onAsk || onTranslate) {
      const actions = add(headrow, 'div', 'actions');
      if (onTranslate) translate = action(actions, 'translate', 'Translate to English',
        'M2 5h12M8 2v3M5 8c1 4 4 6 7 8M12 5c-1 6-5 10-9 12M12 21l5-12 5 12M14 17h6', onTranslate);
      if (onHighlight) {
        highlight = action(actions, 'highlight', 'Highlighter',
          'M15 3l6 6-9 9-6-6zM7 13l-4 5h6l2-2', onHighlight);
        total = add(highlight, 'span', 'count');
      }
      if (onAsk) action(actions, 'ask', 'Ask AI',
        'M4 4h16v13H9l-5 4zM8 9h8M8 12h5', onAsk);
    }
    const headline = add(header, 'h1');
    const author = article.byline && add(header, 'div', 'author');
    let preview;
    if (article.preview) {
      const notice = add(header,'div','preview');
      preview = add(notice, 'strong');
    } else if (['archive','translate','anonymous'].includes(article.full)) {
      const label = {archive:'Archived copy', translate:'Google Translate copy',
        anonymous:'Direct copy (publisher saw your IP)'}[article.full];
      const notice = add(header,'div','preview');
      add(notice, 'strong', '', 'Full article · ' + label);
    }
    const content = articleFragment(article);
    for (const img of content.querySelectorAll('img')) {
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
    }
    story.append(content);

    // Hash links such as footnotes must scroll this closed shadow tree.
    story.addEventListener('click', event => {
      const a = event.target.closest('a[href]');
      if (!a?.hash || a.href.split('#')[0] !== location.href.split('#')[0] ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      let id;
      try { id = decodeURIComponent(a.hash.slice(1)); } catch { return; }
      const target = root.getElementById(id);
      if (target) { event.preventDefault(); target.scrollIntoView(); }
    });

    view = { host, paper, story, header, headline, author, duration, language, preview, highlight, total,
      translate, settings: {}, fontId: null, x: scrollX, y: scrollY, focus: document.activeElement };
    setStoryHeader(article);
    setHighlighter();
    update(settings);
    document.documentElement.append(host);
    watchDialogs(onBlocked);
    if (host.isConnected && !host.inert) paper.focus({ preventScroll: true });
  }

  function unmount() {
    if (!view) return;
    const { host, focus, x, y } = view;
    view.dialogObserver?.disconnect();
    view = undefined;
    host.remove();
    if (focus?.isConnected) focus.focus?.({ preventScroll: true });
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
  }

  globalThis.NHIReader = { capture, extract, extractFull, extractHtml, mount, update, unmount,
    active, scroller, articleFragment, setHighlighter, translationPlan, replaceLanguage, setTranslation };
})();
