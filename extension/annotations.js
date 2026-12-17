// Work only with the sanitized reader, never the original site's DOM.
(() => {
  'use strict';
  const reader = globalThis.NHIReader;
  const palette = globalThis.NHIMarks;
  const story = () => reader.scroller()?.querySelector(':scope > article');
  const blocks = new Set(('p div section article h1 h2 h3 h4 h5 h6 ul ol li dl dt dd figure ' +
    'figcaption table caption thead tbody tfoot tr td th blockquote pre hr br img').split(' '));

  // One space per whitespace gap and one newline per paragraph boundary.
  // Replacing newlines with spaces for matching therefore preserves JS offsets.
  // Record runs only during painting, when we need to map back to DOM offsets.
  function indexText(root, runs, headings) {
    let text = '', gap = '';
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        let cursor = 0;
        for (const match of node.data.matchAll(/\S+/gu)) {
          if (text && (gap || match.index > cursor)) text += gap || ' ';
          const start = text.length;
          text += match[0];
          runs?.push({ node, offset: match.index, start, end: text.length });
          cursor = match.index + match[0].length;
          gap = '';
        }
        if (cursor < node.length && !gap) gap = ' ';
        return;
      }
      if (node.localName === 'header' || node.hasAttribute?.('data-nhi-note')) return;
      const block = blocks.has(node.localName);
      const before = text.length;
      if (block) gap = '\n';
      for (const child of node.childNodes) visit(child);
      if (headings && text.length > before && /^h[1-6]$/.test(node.localName)) {
        // The separator before a noninitial block takes exactly one offset.
        headings.push({start:before ? before + 1 : 0, level:Math.max(2, Number(node.localName[1]))});
      }
      if (block) gap = '\n';
    }
    visit(root);
    return text;
  }

  function snapshot(article) {
    if (!article) return null;
    const headings = [];
    return {
      title: article.title || document.title,
      byline: article.byline || '',
      publishedTime: article.publishedTime || '',
      siteName: article.siteName || location.hostname.replace(/^www\./, ''),
      text: indexText(reader.articleFragment(article), null, headings),
      headings,
    };
  }

  // Favor editorial framing, then specific data or quotations, when a broad
  // 5W1H passage overlaps them. Preserve input order for equal priorities.
  function priority({ kind }) {
    if (kind.startsWith('left_') || kind.startsWith('right_')) return 2;
    if (kind === 'data' || kind === 'quote') return 1;
    return 0;
  }

  function verified(items, text) {
    const flat = text.replaceAll('\n', ' ');
    const candidates = [];
    for (const item of items) {
      if (typeof item?.kind !== 'string' || !Object.hasOwn(palette, item.kind) ||
          typeof item.text !== 'string') continue;
      const needle = item.text.replace(/\s+/gu, ' ').trim();
      if (!needle) continue;
      const start = flat.indexOf(needle);
      if (start < 0 || flat.indexOf(needle, start + 1) >= 0) continue;
      const end = start + needle.length;
      candidates.push({
        kind: item.kind, text: text.slice(start, end), start, end,
        reason: typeof item.reason === 'string' ? item.reason.trim() : '',
      });
    }
    const accepted = [];
    for (const item of candidates.sort((a, b) => priority(b) - priority(a))) {
      if (!accepted.some(other => item.start < other.end && item.end > other.start)) accepted.push(item);
    }
    return accepted.sort((a, b) => a.start - b.start);
  }

  function unwrap(selector) {
    const root = story();
    if (!root) return;
    const parents = new Set();
    for (const mark of root.querySelectorAll(selector)) {
      parents.add(mark.parentNode);
      mark.replaceWith(...mark.childNodes);
    }
    for (const parent of parents) parent.normalize();
  }

  const clearCitations = () => unwrap('mark[data-nhi-cite]');
  function clear() {
    // Rebuild the category marks on clean text. Reader draws citations
    // around the resulting marks when the notes are visible.
    unwrap('mark[data-nhi-mark], mark[data-nhi-cite]');
  }

  // One wrapper per intersecting text node. Never move or split an <a>,
  // <em> or other inline element, even when the quotation spans several.
  function slices(items, runs) {
    const parts = [];
    let first = 0;
    items.forEach(({ start, end }, index) => {
      while (first < runs.length && runs[first].end <= start) first++;
      for (let j = first; j < runs.length && runs[j].start < end; j++) {
        const run = runs[j];
        const node = run.node;
        const to = end > run.end ? node.length : run.offset + end - run.start;
        const last = parts.at(-1);
        if (last?.node === node && last.index === index) {
          last.to = to;
        } else {
          const from = start < run.start ? 0 : run.offset + start - run.start;
          parts.push({ node, from, to, index });
        }
      }
    });
    return parts;
  }

  function wrap({node,from,to}, mark) {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    range.surroundContents(mark);
  }

  function paint(items) {
    clear();
    const root = story();
    if (!root || !Array.isArray(items) || !items.length) return [];
    const runs = [];
    const accepted = verified(items, indexText(root, runs));
    // End first so a split cannot shift a later operation's offsets.
    for (const part of slices(accepted, runs).reverse()) {
      const {index} = part;
      const { kind, reason } = accepted[index];
      const { label, color, ink } = palette[kind];
      const mark = document.createElement('mark');
      mark.dataset.nhiMark = index;
      mark.dataset.kind = kind;
      mark.title = reason ? label + ' · ' + reason : label;
      mark.style.backgroundColor = color;
      mark.style.color = ink;
      wrap(part, mark);
    }
    return accepted;
  }

  // Paint the quotations on the page without a second model request.
  // Keep the original note offsets for hover, including overlapping quotes.
  function cite(items) {
    clearCitations();
    const runs = [];
    const text = indexText(story(), runs);
    if (items.some(n => text.slice(n.start,n.end) !== n.quote)) return false;
    // Split at each boundary so a framing note can take precedence without
    // coloring the rest of an overlapping insight as possible bias.
    const edges = [...new Set(items.flatMap(n => [n.start,n.end]))].sort((a,b) => a-b);
    const spans = [];
    for (let i = 1; i < edges.length; i++) {
      const start = edges[i-1], end = edges[i];
      const covering = items.filter(n => n.start <= start && n.end >= end);
      if (!covering.length) continue;
      const kind = covering.some(n => n.kind !== 'insight') ? 'framing' : 'insight';
      const last = spans.at(-1);
      if (last?.kind === kind && last.end === start) last.end = end;
      else spans.push({start,end,kind});
    }
    // A cut inside an outer quotation can land in a whitespace gap. The
    // text index represents that entire gap with one character, and slices
    // needs both endpoints inside words just like a trimmed model excerpt.
    for (const span of spans) {
      if (text[span.start] === ' ') span.start++;
      if (text[span.end-1] === ' ') span.end--;
    }
    for (const part of slices(spans,runs).reverse()) {
      // Never obscure Highlighter's more specific colors or tooltips.
      if (part.node.parentElement.closest('mark[data-nhi-mark]')) continue;
      const mark = document.createElement('mark');
      mark.dataset.nhiCite = spans[part.index].kind;
      wrap(part,mark);
    }
    return true;
  }

  function jump(index, onlyIfOffscreen = false) {
    if (!Number.isSafeInteger(index) || index < 0) return false;
    const parts = story()?.querySelectorAll('mark[data-nhi-mark="' + index + '"]');
    if (!parts?.length) return false;
    // Keep the reader's place if the first result is already in view, even
    // if the excerpt wraps across multiple lines or inline elements.
    if (onlyIfOffscreen) {
      const viewport = reader.scroller().getBoundingClientRect();
      for (const part of parts) {
        for (const rect of part.getClientRects()) {
          if (rect.bottom > viewport.top && rect.top < viewport.bottom &&
              rect.right > viewport.left && rect.left < viewport.right) return true;
        }
      }
    }
    parts[0].scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    for (const part of parts) {
      part.animate([{ outline: '2px solid var(--ink)' }, { outline: '2px solid transparent' }], 1200);
    }
    return true;
  }

  // Resolve the same offsets after Highlighter has split or merged text nodes.
  // A Range can cross links or emphasis without changing the article markup.
  function noteRanges(items) {
    const runs = [];
    const text = indexText(story(), runs);
    return items.map(({start,end,quote}) => {
      if (text.slice(start,end) !== quote) return null;
      const first = runs.find(run => run.end > start);
      const last = runs.find(run => run.end >= end);
      if (!first || !last) return null;
      const range = document.createRange();
      range.setStart(first.node, first.offset + start - first.start);
      range.setEnd(last.node, last.offset + end - last.start);
      return range;
    });
  }

  globalThis.NHIAnnotations = { snapshot, paint, clear, jump, cite, clearCitations, noteRanges };
})();
