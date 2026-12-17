// Capture the first interaction, even before the HTML parser finishes.
// Only structural flags and bounded counts leave this isolated world.
(() => {
  if (globalThis.NHIDetection) return;
  let interrupted = navigator.userActivation.hasBeenActive;
  const stop = event => { if (event.isTrusted) interrupted = true; };
  for (const type of ['pointerdown','touchstart','wheel','keydown','click','input','submit','pagehide']) {
    window.addEventListener(type, stop, {capture:true, passive:true});
  }
  window.addEventListener('scroll', event => {
    if (event.target === document && (scrollY || scrollX)) stop(event);
  }, {passive:true});

  function untouched() {
    const focus = document.activeElement;
    return !interrupted && !scrollX && !scrollY && !document.prerendering &&
      (!focus || focus === document.body || focus === document.documentElement ||
        !!focus.closest('body > #onetrust-consent-sdk'));
  }

  const excludedSites = [
    'reddit.com','redd.it','facebook.com','instagram.com','threads.com','threads.net',
    'x.com','twitter.com','bsky.app','tiktok.com','youtube.com','discord.com',
    'linkedin.com','news.ycombinator.com','stackoverflow.com','github.com','gitlab.com',
    'chatgpt.com','claude.ai','docs.google.com','mail.google.com','drive.google.com',
    'notion.so','slack.com','ebay.com','amazon.com','shopee.vn','lazada.vn'
  ];
  const excludedPath = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:account|admin|app|auth|cart|checkout|collections?|comments?|dashboard|edit|feed|forums?|inbox|login|log-in|messages|orders|pricing|privacy|products?|results|search|settings|shop|sign-?in|sign-?up|store|terms)(?:\/|$)/i;
  const storyPath = /\/(?:20\d\d[\/-]\d\d|(?:articles?|blog|news|p|posts?|stories|story)\/[^/]+)|\/[^/]+-[^/]+-[^/]+\/?$/i;
  const homePath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:index\.html?)?$/i;
  const sections = new Set([
    'news','world','business','politics','opinion','sport','sports','technology','tech','science',
    'health','culture','economy','arts','entertainment','markets','latest','newsletters','blog',
    'blogs','travel','lifestyle','money','finance','international','us','uk','asia','europe',
    'africa','americas','middle-east','local','nation','national','global','breaking-news'
  ]);
  function sectionPath(path) {
    const parts = path.toLowerCase().replace(/\/index\.html?$/,'').split('/').filter(Boolean);
    if (parts.length > 1 && /^[a-z]{2}(?:-[a-z]{2})?$/.test(parts[0])) parts.shift();
    if (parts.length <= 2 && parts.every(name => sections.has(name))) return true;
    if (/^(?:sections?|categor(?:y|ies)|tags?|topics?|authors?|archive|page)$/.test(parts[0])) {
      return parts.length <= 2 || parts.at(-2) === 'page';
    }
    return false;
  }
  const mediaPath = /\/(?:podcasts?(?:-[^/]+)?|videos?|audio|episodes?|listen|watch)(?:\/|$)/i;
  const isVisible = el => !el.closest('[hidden],[aria-hidden="true"]') &&
    el.checkVisibility({opacityProperty:true, visibilityProperty:true});
  const visible = (root, selector) => [...root.querySelectorAll(selector)].filter(isVisible);
  const hasVisible = (root, selector) => [...root.querySelectorAll(selector)].some(isVisible);
  const bounded = n => Math.min(100, n);
  // Only leave a consent layer above Reader when the site's own fixed banner
  // already stacks above the paper. Other dialogs must close before mounting.
  const paperZ = 2147483644;
  // Skip visible prompts, including inline paywalls that don't use a dialog.
  // A subscription link in the navigation bar or a hidden template isn't a wall.
  const gates = '[id*="paywall" i],[class*="paywall" i],[data-testid*="paywall" i],' +
    '[class*="regwall" i],[data-testid*="gateway" i],#gateway-content,#gateway-container,' +
    '[class*="access-gate" i],[class*="subscribe-wall" i],[class*="meteredContent" i],' +
    '[data-testid="sign-in-gate"],#challenge-running,#challenge-stage,iframe[src*="captcha-delivery.com"],input[type="password"]';
  const loginPrompt = /\b(?:sign in|log in|subscribe|register)\b/i;
  const accessPrompt = /\b(?:subscribe|sign in|log in|register|create (?:a free |an? )?account|start (?:your |a )?free trial) (?:now )?to (?:continue|keep reading|read|unlock|access|view)\b/i;
  const subscriberPrompt = /\b(?:for (?:paid )?subscribers only|subscriber[- ]only content|you['’]ve reached (?:your|the) (?:free )?article limit)\b/i;
  const verificationPrompt = /\b(?:verify (?:that )?you(?:['’]re| are) (?:a )?human|prove your humanity|checking (?:your browser|if the site connection is secure))\b/i;
  function accessText(text) {
    return accessPrompt.test(text) || subscriberPrompt.test(text) || verificationPrompt.test(text);
  }
  const promptElements = 'h1,h2,h3,p,[role="heading"],[role="alert"]';
  function hasPrompt(root) {
    const matches = el => el.textContent.length < 260 && accessText(el.textContent.replace(/\s+/g,' ')) &&
      !el.closest('nav,footer,aside') && isVisible(el);
    return (root.matches(promptElements) && matches(root)) || [...root.querySelectorAll(promptElements)].some(matches);
  }
  function accessBlocked(schema = schemaInfo(), {preview=false} = {}) {
    if (!document.body) return false;
    if (schema.restricted) return true;
    if (/^(?:just a moment|(?:your )?access (?:to this page )?(?:has been )?(?:blocked|denied)|human verification|verify (?:you|that)|security check)\b/i.test(document.title)) return true;
    if (visible(document.body, gates).some(el =>
      el.matches('iframe,#challenge-running,#challenge-stage') ||
      (el.matches('input') && (!preview || el.closest('article,[role="dialog"],dialog,[aria-modal="true"]'))) ||
      (el.textContent.trim() && !el.querySelector('article') &&
       (el.textContent.length < 2400 || accessText(el.innerText))))) return true;
    if (visible(document.body,'[aria-modal="true"],dialog[open]').some(el =>
      loginPrompt.test(el.getAttribute('aria-label')))) return true;
    return hasPrompt(document.body);
  }
  function dialogState() {
    if (!document.body || accessBlocked()) return 'blocked';
    let consent = false;
    for (const dialog of document.body.querySelectorAll('[aria-modal="true"],dialog[open]')) {
      // A banner can start with zero opacity and fade in without another DOM change.
      if (dialog.closest('[hidden],[aria-hidden="true"]') || !dialog.checkVisibility({visibilityProperty:true})) continue;
      // Empty, closed comments drawers can have aria-modal even when parked
      // entirely outside the viewport. A native modal still consumes input.
      const rect = dialog.getBoundingClientRect();
      if (!dialog.matches(':modal') && !dialog.contains(document.activeElement) &&
          !dialog.textContent.trim() && !dialog.querySelector('button,input,iframe,a[href]') &&
          (rect.right <= 0 || rect.bottom <= 0 || rect.left >= document.documentElement.clientWidth ||
           rect.top >= innerHeight)) continue;
      const layer = dialog.closest('body > #onetrust-consent-sdk > :is(#onetrust-banner-sdk,#onetrust-pc-sdk)');
      const style = layer && getComputedStyle(layer);
      if (!style || style.position !== 'fixed' || Number(style.zIndex) <= paperZ ||
          !Number.isFinite(Number(style.zIndex))) return 'blocked';
      // A higher z-index cannot escape an ancestor's stacking context.
      if (document.getElementById('nhi-reader')) {
        const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        if (top && !layer.contains(top)) return 'blocked';
      }
      consent = true;
    }
    return consent ? 'consent' : 'clear';
  }

  function hasTranscript(root) {
    for (const el of visible(root,'[itemprop="transcript"],[id*="transcript" i],[class*="transcript" i]')) {
      if (el.innerText?.trim().length >= 400 && !el.closest('a,button,nav,aside')) return true;
    }
    for (const heading of visible(root, 'h1,h2,h3,h4')) {
      if (!/^(?:(?:full|episode|audio|video|interview) )?transcript\s*:?$/i.test(heading.innerText.trim()) ||
          heading.closest('a,button,nav,aside') || heading.querySelector('a,button')) continue;
      let length = 0;
      for (let el = heading.nextElementSibling; el && !el.matches('h1,h2,h3,h4'); el = el.nextElementSibling) {
        if (el.matches('p,div,section,blockquote') && isVisible(el)) length += el.innerText.trim().length;
        if (length >= 400) return true;
      }
    }
    return false;
  }

  // Metered sites sometimes deliver a complete article to an entitled reader.
  // Count only rendered paragraphs in the declared region, never schema text.
  // A short preview, hidden text, or an unknown region cannot establish access.
  function completeRegion(selector, wordCount) {
    const expected = Number(wordCount);
    if (!Number.isSafeInteger(expected) || expected < 1 || typeof selector !== 'string' ||
        !/^[.#][a-z_][\w-]{0,100}$/i.test(selector)) return false;
    const region = document.querySelector(selector);
    if (!region || !isVisible(region)) return false;
    for (let el = region; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.filter !== 'none' || style.clipPath !== 'none' ||
          (['hidden','clip'].includes(style.overflowY) && el.scrollHeight > el.clientHeight + 1)) return false;
    }
    let words = 0;
    for (const p of visible(region,'p')) {
      if (!p.closest('form,aside,nav,footer,[role="dialog"]')) words += p.innerText.match(/\S+/gu)?.length || 0;
    }
    return words >= expected;
  }

  // Inspect only page-level schema types. A product mentioned in the body of
  // a news story is different from the page itself being a Product.
  function schemaInfo() {
    const types = new Set();
    const paidRegions = [];
    let restricted = false;
    const paid = item => item?.isAccessibleForFree === false ||
      (typeof item?.isAccessibleForFree === 'string' && /^false$/i.test(item.isAccessibleForFree));
    const collect = obj => {
      // Some sites paint a full-looking article before replacing it with
      // the signed-out preview. Respect the publisher's access declaration.
      const parts = [obj?.hasPart].flat().filter(paid);
      if ((paid(obj) || parts.length) &&
          !(parts.length === 1 && completeRegion(parts[0].cssSelector, obj.wordCount))) {
        restricted = true;
        for (const part of parts) paidRegions.push(part.cssSelector);
      }
      for (const type of [obj?.['@type']].flat()) {
        if (typeof type === 'string') types.add(type.split('/').pop().toLowerCase());
      }
    };
    for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,12)) {
      if (script.textContent.length > 150000) continue;
      try {
        for (const item of [JSON.parse(script.textContent)].flat()) {
          collect(item);
          collect(item?.mainEntity);
          if (Array.isArray(item?.['@graph'])) item['@graph'].forEach(collect);
        }
      } catch { /* Ignore invalid publisher markup. */ }
    }
    return {types, restricted, paidRegions};
  }

  // A preferred publisher can have shorter stories. It cannot bypass the
  // non-article checks on its home, shop, subscription or discussion pages.
  function candidate(publisher) {
    const {body} = document;
    const host = location.hostname.toLowerCase().replace(/\.$/,'');
    const status = performance.getEntriesByType('navigation')[0]?.responseStatus;
    if (status >= 400) return {reason:[401,403,407,429].includes(status) ? 'access' : 'ineligible', final:true};
    if (homePath.test(location.pathname)) return {reason:'home'};
    if (sectionPath(location.pathname)) return {reason:'section'};
    if (!body || document.designMode === 'on' || body.isContentEditable ||
        !host.includes('.') || /(?:^|\.)(?:localhost|local|internal)$|^\d+(?:\.\d+){3}$/.test(host) ||
        excludedSites.some(site=>host === site || host.endsWith('.'+site)) ||
        /^(?:app|admin|mail|store|shop|accounts|dashboard|forum)\./i.test(host) ||
        excludedPath.test(location.pathname) || /^\/(?:r|u)\/[^/]+\/comments\//i.test(location.pathname) ||
        /[?&](?:q|query|search|s)=/i.test(location.search) ||
        document.getElementsByTagName('*').length > 30000) return null;

    const schema = schemaInfo();
    if (accessBlocked(schema)) return {reason:'access'};
    if (body.matches('[role="application"],[role="feed"]') || hasVisible(body,
      '[role="application"],[role="feed"],[role="grid"],[role="treegrid"],' +
      '[contenteditable]:not([contenteditable="false"]),[role="textbox"]:not(input),textarea:not(form textarea),' +
      '[itemtype$="/Product" i],[itemprop="price"],form[action*="/cart" i],[data-add-to-cart],button[name="add-to-cart"]')) return null;
    const og = document.querySelector('meta[property="og:type" i]')?.content.toLowerCase();
    if (og && /^(?:product|profile|music)/.test(og)) return null;
    const {types} = schema;
    if (['product','productgroup','collectionpage','searchresultspage','discussionforumposting',
      'qapage','socialmediaposting','webapplication','softwareapplication'].some(type=>types.has(type))) return null;
    for (const el of visible(body,'button,[role="button"],input[type="submit"],a[href*="/cart"]')) {
      if (/\b(?:add to (?:cart|bag|basket)|buy now|proceed to checkout)\b|thêm vào giỏ|mua ngay/i.test(
        (el.getAttribute('aria-label') || '') + ' ' + el.textContent + ' ' + (el.getAttribute('value') || ''))) return null;
    }

    const main = document.querySelector('main,[role="main"]') || body;
    const headlines = visible(body, 'h1,[role="heading"][aria-level="1"]').filter(el=>
      !el.closest('nav,aside,footer,a') && !el.querySelector('a[href]') && el.textContent.trim());
    const headline = headlines.find(el=>el.closest('article')) || headlines[0];
    const articles = visible(main, 'article').filter(el=>!el.parentElement.closest('article,aside,nav,footer'));
    const lead = headline?.closest('article') || (articles.length === 1 ? articles[0] : null);
    const articleTag = !!lead;
    const articleMetadata = og === 'article' || !!document.querySelector('[itemprop="articleBody"],[itemtype$="Article" i]') ||
      [...types].some(type=>type.endsWith('article') || type === 'blogposting');
    if (articles.length > 1 && !lead) return {reason:'section'};
    const root = lead || main;
    const media = mediaPath.test(location.pathname) || og?.startsWith('video') ||
      types.has('podcastepisode') || (!articleMetadata && (types.has('videoobject') || types.has('audioobject')));
    if (media && !hasTranscript(root)) return {reason:'media'};
    const byline = !!document.querySelector('meta[name="author" i],meta[property="article:author" i]') ||
      hasVisible(root,'[rel="author"],[itemprop="author"],.byline,[data-testid="byline"]');
    const publishedTime = !!document.querySelector('meta[property="article:published_time" i],[itemprop="datePublished"]') ||
      hasVisible(root,'time[datetime]');
    const articlePath = storyPath.test(location.pathname);
    if (!headline && !(articleMetadata && (articlePath || publishedTime))) return null;
    if (!(articleTag || articleMetadata || byline || publishedTime || articlePath)) return null;
    if (hasVisible(root, 'textarea, [role="listbox"]')) return null;

    let paragraphs = 0, characters = 0, linked = 0, firstParagraph = '';
    for (const el of visible(root, 'p')) {
      if (el.closest('nav,footer,aside,form,[role="navigation"],[role="dialog"]')) continue;
      const length = el.textContent.trim().length;
      if (length < 25) continue;
      if (!firstParagraph) firstParagraph = el.textContent.trim().replace(/\s+/g,' ').slice(0,160);
      paragraphs++;
      characters += length;
      for (const link of el.querySelectorAll('a[href]')) linked += link.textContent.trim().length;
    }
    const controls = visible(root, 'button,input,textarea,select,[role="button"],[role="textbox"]').length;
    const linkPercent = bounded(Math.round(100 * linked / Math.max(1,characters)));
    // Keep obvious link directories out. Share bars, related stories and extra
    // headings are evidence for Decisions, not reasons to reject an article.
    if (linkPercent > 60 || characters < (articleMetadata || publisher ? 100 : 280)) return null;

    const signals = {publisher, articleTag, articleMetadata, hasHeadline:!!headline, byline, publishedTime,
      articlePath, homePage:false, paragraphs:bounded(paragraphs), characters:Math.min(30000,characters),
      linkPercent, controls:bounded(controls), otherArticles:bounded(Math.max(0, articles.length - Number(articleTag)))};
    // A directory of linked teasers may include the featured story's own
    // article metadata. Treat a list of peers as a section.
    const teasers = visible(root, 'h2 a[href],h3 a[href],a[href] h2,a[href] h3')
      .filter(el => !el.closest('nav,aside,footer')).length;
    if (teasers >= 4 && teasers >= paragraphs) return {reason:'section'};
    // Only publishers can bypass Decisions. A real story needs corroborating
    // signals beyond a URL or article tag. Ignore unrelated share controls.
    const fast = publisher && !!headline && articleMetadata && (byline || publishedTime) &&
      (articleTag || articlePath) && articles.length <= 1 && paragraphs >= 3 && characters >= 600 &&
      linkPercent <= 25 && controls <= 30 && !hasVisible(root,'[role="tablist"]');
    // Keep the tighter checks when using local detection alone.
    const strong = headlines.length === 1 && linkPercent <= 25 && controls <= 12 &&
      characters >= (publisher && (articleTag || articleMetadata) ? 100 : 280) &&
      (articleMetadata || teasers < 4) &&
      (controls < 4 || controls <= paragraphs * 2) &&
      (articles.length <= 1 || (articleMetadata && articles.every(other =>
        other === lead || other.textContent.length * 2 < lead.textContent.length))) &&
      !hasVisible(root,'[role="tablist"]') &&
      ((articleMetadata && (articleTag || byline || publishedTime || articlePath || publisher)) ||
      (articleTag && (byline || publishedTime || publisher || (paragraphs >= 2 && characters >= 600 && controls <= 2))) ||
      (byline && publishedTime && articlePath && paragraphs >= 3));
    // Local only. Allow loading counters or sharing tools to change without
    // applying a past decision to a replacement story on the same URL.
    const identity = [headline?.textContent.trim(), firstParagraph].join('\n');
    return {signals, strong, fast, identity};
  }

  globalThis.NHIDetection = Object.freeze({candidate, untouched, dialogState, paperZ, gates, hasPrompt,
    accessBlocked, accessText, schemaInfo,
    reset:() => { interrupted = false; }});
})();
