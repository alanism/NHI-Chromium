// The AI sees the full page. Only a unique match in the sanitized Reader
// body can become a note. Never guess a position from a similar passage.
(() => {
  'use strict';
  const labels = {
    insight: 'Insight', political: 'Political', social: 'Social',
    cultural: 'Cultural', economic: 'Economic', framing: 'Framing',
  };
  function match(items, text) {
    if (!Array.isArray(items)) return [];
    const notes = [];
    for (const item of items.slice(0,10)) {
      if (!Object.hasOwn(labels,item?.kind) || typeof item.quote !== 'string' || typeof item.note !== 'string') continue;
      const quote = item.quote.replace(/\s+/gu,' ').trim();
      const note = item.note.trim();
      if (!note || [...note].length > 140 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(note) ||
          [...quote].length < 8 || [...quote].length > 220) continue;
      const start = text.indexOf(quote);
      if (start < 0 || text.indexOf(quote,start+1) >= 0 ||
          notes.some(n=>n.start === start || n.note === note)) continue;
      notes.push({kind:item.kind,quote,note,start,end:start+quote.length});
    }
    return notes.sort((a,b)=>a.start-b.start);
  }

  const css = `
    .paper[data-notes] { position:relative; --pen:#23539e; --critique:#a03d1b; }
    .paper[data-theme=dark] { --pen:#99c5ff; --critique:#ffb18a; }
    .paper[data-theme=sepia] { --pen:#254f8c; --critique:#933510; }
    .paper[data-notes=wide] > article { width:min(var(--measure),100% - clamp(352px,40%,510px)); }
    mark[data-nhi-cite] {
      background:#ffec89; color:#202328; -webkit-text-fill-color:currentColor;
      border-radius:.13em; box-decoration-break:clone; forced-color-adjust:none;
    }
    mark[data-nhi-cite=framing] { background:#ffc598; }
    [data-theme=dark] mark[data-nhi-cite] { background:#665216; color:#fff9ed; }
    [data-theme=dark] mark[data-nhi-cite=framing] { background:#773e28; }
    a mark[data-nhi-cite] { text-decoration:underline; text-underline-offset:.16em; }
    [data-nhi-note] { --stroke:var(--pen); font:500 23px/1.1 "NHI-handwriting","NHI-sans",sans-serif;
      display:block; padding:4px 0; border:0; background:none; color:var(--stroke); text-align:left;
      cursor:pointer; text-wrap:pretty; overflow-wrap:anywhere; touch-action:manipulation; }
    [data-nhi-note]:not([data-nhi-note=insight]) { --stroke:var(--critique); }
    [data-nhi-note] small { display:block; margin-bottom:5px; text-transform:uppercase;
      font:600 10px/1.35 var(--sans); letter-spacing:.1em; }
    [data-nhi-note] svg { position:absolute; top:6px; width:30px; height:20px; }
    [data-nhi-note]:focus-visible { outline:2px solid currentColor; outline-offset:4px; border-radius:3px; }
    [data-notes=wide] [data-nhi-note] { position:absolute; width:var(--note-size); z-index:1; }
    [data-notes=wide] [data-side=left] { text-align:right; right:var(--note-inset); }
    [data-notes=wide] [data-side=right] { left:var(--note-inset); }
    [data-notes=wide] [data-offset] svg { visibility:hidden; }
    [data-side=left] svg { left:calc(100% + 6px); }
    [data-side=right] svg { right:calc(100% + 6px); transform:scaleX(-1); }
    [data-notes=compact] [data-nhi-note] { position:relative; width:fit-content; max-width:94%;
      margin:0 0 1em auto; padding:0 0 0 38px; font-size:22px; }
    [data-notes=compact] [data-nhi-note] svg { left:0; right:auto; top:0; transform:scaleX(-1) rotate(-40deg); }
    .note-line { position:absolute; pointer-events:none; border-bottom:2px solid; opacity:.85; }
    @media (forced-colors:active) { [data-nhi-note] { color:LinkText; } }
  `;

  function makeButton({kind,quote,note}, index) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.nhiNote = kind;
    button.dataset.side = index % 2 ? 'right' : 'left';
    const label = labels[kind];
    if (kind !== 'insight') {
      const tag = document.createElement('small');
      tag.textContent = kind === 'framing' ? 'Possible framing' : label + ' framing?';
      button.append(tag);
    }
    const description = kind === 'insight' ? label : 'Possible ' + (kind === 'framing' ? '' : label.toLowerCase() + ' ') + 'framing';
    button.title = description + ' · “' + quote + '”';
    button.setAttribute('aria-label',description + ' · ' + note + ' · Show passage “' + quote + '”');
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 30 20');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI,'path');
    for (const [key,value] of Object.entries({
      d:'M1 4Q9 16 27 11M20 6L28 11L21 17',fill:'none',stroke:'currentColor','stroke-width':'1.6',
      'stroke-linecap':'round','stroke-linejoin':'round',
    })) path.setAttribute(key,value);
    svg.append(path);
    button.append(note,svg);
    return button;
  }

  let view;
  function clear() {
    view?.dispose();
    view = null;
  }
  function show(items) {
    const paper = NHIReader.scroller();
    if (view && view.paper === paper && view.items === items) return view.reanchor();
    clear();
    if (!paper || !items?.length) return;
    const story = paper.querySelector(':scope > article');
    if (!NHIAnnotations.cite(items)) return;
    let ranges = NHIAnnotations.noteRanges(items);
    if (ranges.some(r=>!r)) return NHIAnnotations.clearCitations();
    const root = paper.getRootNode();
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets.push(sheet);
    const buttons = items.map(makeButton);
    const lines = [];
    let frame, active, disposed = false;
    function erase() {
      while (lines.length) lines.pop().remove();
      active = null;
    }
    function trace(i, reveal = false) {
      erase();
      active = i;
      const base = paper.getBoundingClientRect();
      const rects = [...ranges[i].getClientRects()].filter(r=>r.width && r.height);
      if (!rects.length) return;
      if (reveal && (rects[0].top < base.top || rects.at(-1).bottom > base.bottom)) {
        paper.scrollTop += rects[0].top - base.top - base.height / 3;
        return trace(i);
      }
      const color = getComputedStyle(buttons[i]).color;
      for (const r of rects) {
        const line = document.createElement('i');
        line.className = 'note-line';
        Object.assign(line.style,{color,left:r.left-base.left+'px',
          top:r.bottom-base.top+paper.scrollTop+'px',width:r.width+'px'});
        lines.push(line);
        paper.append(line);
      }
    }
    buttons.forEach((button,i)=>{
      button.onfocus = button.onmouseenter = () => trace(i);
      button.onclick = () => trace(i,true);
      button.onmouseleave = button.onblur = erase;
    });

    function layout() {
      frame = 0;
      const wide = paper.clientWidth >= 856;
      if (paper.dataset.notes !== (wide ? 'wide' : 'compact')) {
        paper.dataset.notes = wide ? 'wide' : 'compact';
        if (wide) paper.append(...buttons);
        else {
          // Insert backwards so multiple notes on one paragraph stay in order.
          for (let i = buttons.length-1; i >= 0; i--) {
            const parent = ranges[i].startContainer.parentElement;
            const block = parent.closest('table,figure') ||
              parent.closest('p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,div,section');
            if (block) block.after(buttons[i]);
            else story.append(buttons[i]);
          }
        }
      }
      if (wide) {
        const box = story.getBoundingClientRect(), base = paper.getBoundingClientRect();
        const margin = (paper.clientWidth-box.width)/2;
        paper.style.setProperty('--note-inset', (paper.clientWidth+box.width)/2+44+'px');
        paper.style.setProperty('--note-size', Math.min(208, margin-58)+'px');
        const starts = ranges.map(r=>(r.getClientRects()[0]?.top ?? box.top) - base.top + paper.scrollTop);
        const heights = buttons.map(b=>b.offsetHeight);
        const next = [0,0];
        buttons.forEach((button,i)=>{
          const side = i%2;
          const top = Math.max(starts[i]-4,next[side]);
          // Stacked notes may sit several lines below the cited words.
          // Don't point their arrows at a different line of the story.
          button.toggleAttribute('data-offset', top - starts[i] > 8);
          button.style.top = top+'px';
          next[side] = top+heights[i]+16;
        });
      } else for (const button of buttons) button.style.removeProperty('top');
      if (active != null) trace(active);
    }
    function schedule() {
      if (!frame && !disposed) frame = requestAnimationFrame(layout);
    }
    const observer = new ResizeObserver(schedule);
    view = {paper,items,
      reanchor() {
        if (!NHIAnnotations.cite(items)) return clear();
        ranges = NHIAnnotations.noteRanges(items);
        if (ranges.some(r=>!r)) return clear();
        schedule();
      },
      dispose() {
        disposed = true;
        observer.disconnect();
        document.fonts.removeEventListener('loadingdone',schedule);
        cancelAnimationFrame(frame);
        erase();
        for (const button of buttons) button.remove();
        NHIAnnotations.clearCitations();
        delete paper.dataset.notes;
        paper.style.removeProperty('--note-size');
        paper.style.removeProperty('--note-inset');
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s=>s!==sheet);
      }
    };
    observer.observe(paper);
    observer.observe(story);
    for (const button of buttons) observer.observe(button);
    document.fonts.addEventListener('loadingdone',schedule);
    Promise.resolve(NHIFonts.load('handwriting')).then(schedule).catch(()=>{});
    layout();
  }

  globalThis.NHIMargins = {match,show,clear};
})();
