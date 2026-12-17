// Limited pages use only the publisher's readable lead. Do not clone the
// whole page, change the access prompt, or use schema prose as a fallback.
(() => {
  'use strict';
  const blocked = () => ({topic:'',article:null});
  const excluded = 'nav,aside,footer,form,dialog,figure,[role="dialog"],[role="navigation"],' +
    '[hidden],[aria-hidden="true"],[contenteditable],[role="textbox"],[data-nhi-ui],.byline,.author,.caption';
  const paid = '[itemprop="isAccessibleForFree"][content="false" i],.subscriber-only,.subscribers-only,' +
    '.premium-content,[data-subscriber-only],[data-paywall="true" i],[data-access="paid" i]';
  const challenge = /^(?:just a moment|(?:your )?access (?:to this page )?(?:has been )?(?:blocked|denied)|human verification|verify (?:you|that)|security check|checking (?:your browser|if the site connection is secure))/i;
  const shown = el => el.checkVisibility({opacityProperty:true, visibilityProperty:true});
  const clean = text => text.replace(/\s+/gu,' ').trim();

  function readable(el, overlays) {
    if (!shown(el) || el.closest(excluded) || el.querySelector('input,textarea,button,[contenteditable]')) return false;
    const rect = el.getBoundingClientRect();
    if (!rect.height || !rect.width || rect.right <= 0 || rect.left >= innerWidth) return false;
    // A rendered text node may still be clipped, masked or blurred. Reject
    // the whole paragraph if only part of it is exposed.
    function obscured(node) {
      const s = getComputedStyle(node);
      return s.opacity !== '1' || s.filter !== 'none' || s.clipPath !== 'none' ||
        s.clip !== 'auto' || s.maskImage !== 'none' || s.webkitTextSecurity !== 'none' ||
        s.webkitTextFillColor === 'rgba(0, 0, 0, 0)' || s.fontSize === '0px' ||
        (['hidden','clip'].includes(s.overflowY) && node.scrollHeight > node.clientHeight + 1) ||
        (['hidden','clip'].includes(s.overflowX) && node.scrollWidth > node.clientWidth + 1);
    }
    for (let p=el; p; p=p.parentElement) if (obscured(p)) return false;
    const children = el.querySelectorAll('*');
    if (children.length > 100 || [...children].some(child =>
      child.matches('[aria-hidden="true"]') || obscured(child))) return false;
    // Catch a dialog or opaque overlay covering an otherwise visible line.
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const line of range.getClientRects()) {
      const y = line.top + line.height / 2;
      if (!line.width || !line.height || y < 0 || y >= innerHeight) continue;
      if (overlays.some(r=>line.right > r.left && line.left < r.right &&
          line.top < r.bottom && line.bottom > r.top)) return false;
      const top = document.elementFromPoint(line.left + line.width / 2, y);
      if (!top || !el.contains(top)) return false;
    }
    return true;
  }

  function read() {
    const {body} = document;
    if (!body) return null;
    const status = performance.getEntriesByType('navigation')[0]?.responseStatus;
    if ([401,403,407,429].includes(status)) return blocked();
    const detection = globalThis.NHIDetection;
    const schema = detection.schemaInfo();
    // A standalone login widget below a story suppresses auto-switching,
    // but is not evidence that the story itself requires a subscription.
    if (!detection.accessBlocked(schema,{preview:true})) return null;
    if (challenge.test(document.title) ||
        [...body.querySelectorAll('#challenge-running,#challenge-stage,iframe[src*="captcha-delivery.com"],h1,h2,p,[role="alert"]')]
          .some(el=>shown(el) && (el.matches('iframe,[id^="challenge-"]') || challenge.test(clean(el.innerText))))) return blocked();
    if (body.isContentEditable || document.designMode === 'on' ||
        body.matches('[role="application"],[role="feed"]') ||
        body.querySelector('main[role="application"],main[role="feed"]')) return null;
    const article = body.querySelector('article,[itemprop="articleBody"]');
    const main = body.querySelector('main,[role="main"]');
    const declared = document.querySelector('meta[property="og:type" i][content="article" i]') ||
      [...schema.types].some(type=>type.endsWith('article') || type === 'blogposting');
    if (!article && !declared && !schema.restricted &&
        body.querySelector('input[type="password"],form [type="email"],[role="feed"]')) return null;
    const root = article || main || body;
    const heading = root.querySelector('h1') || main?.querySelector('h1') || body.querySelector('h1');
    // An opaque layer with pointer-events:none will not appear in a hit test.
    const overlays = [...body.querySelectorAll(detection.gates + ',[aria-modal="true"],dialog[open]')]
      .filter(el=>shown(el) && !el.contains(root) &&
        ['absolute','fixed','sticky'].includes(getComputedStyle(el).position))
      .map(el=>el.getBoundingClientRect());
    if (!heading || !readable(heading,overlays)) return blocked();
    const topic = clean(heading.innerText).slice(0,240);
    if (!topic || detection.accessText(topic)) return blocked();
    const result = {topic,article:null};
    // Only accept simple class and ID declarations. Unknown or complex
    // subscriber boundaries cannot establish a public lead.
    const regions = schema.paidRegions;
    if (regions.length > 12 || regions.some(s=>typeof s !== 'string' || !/^[.#][a-z_][\w-]{0,100}$/i.test(s))) return result;
    const boundaries = [detection.gates,paid,...regions].join(',');
    if (heading.closest(boundaries)) return blocked();
    const after = el => heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
    const wall = [...body.querySelectorAll(boundaries + ',h2,h3,p,[role="heading"],[role="alert"]')]
      .find(el=>after(el) && (el.matches(paid) || (regions.length && el.matches(regions.join(','))) ||
        (shown(el) && (el.matches(detection.gates) || detection.hasPrompt(el)))));
    // A page-level declaration alone gives no public boundary. Only an
    // explicit preview region qualifies before a subscription wall loads.
    const lead = wall ? root : root.querySelector('[itemprop="description"],.article-preview,.preview,.standfirst,.dek');
    if (!lead) return result;
    const paragraphs = [];
    let length = 0;
    for (const p of lead.matches('p') ? [lead] : lead.querySelectorAll('p')) {
      if (wall && (wall === p || wall.contains(p) || p.contains(wall) ||
          (wall.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING))) break;
      if (!after(p) || p.closest(excluded) || !shown(p)) continue;
      if (p.closest(boundaries) || p.querySelector(boundaries) || !readable(p,overlays)) break;
      const text = clean(p.innerText);
      if (!text) continue;
      if (detection.accessText(text) || /^(?:subscribe|sign in|log in|register|already a subscriber)\b/i.test(text)) break;
      length += text.length;
      if (length > 30000) break;
      paragraphs.push(text);
    }
    if (!paragraphs.length) return result;
    const textContent = paragraphs.join('\n');
    const content = paragraphs.map(text=>{
      const p = document.createElement('p');
      p.textContent = text;
      return p.outerHTML;
    }).join('');
    result.article = {preview:true,title:topic,siteName:location.hostname.replace(/^www\./,''),
      content,textContent,length:textContent.length};
    return result;
  }
  globalThis.NHIPreview = Object.freeze({read});
})();
