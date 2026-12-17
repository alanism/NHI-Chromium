// Match the native translation request limits. Keep text runs intact wherever
// possible so a link or emphasized phrase can be put back in its own node.
const maxChars = 6000, maxRuns = 64, maxBatches = 128, maxBytes = 1_500_000;
const graphemes = new Intl.Segmenter(undefined, {granularity:'grapheme'});
const tooLong = () => new Error('This article is too long to translate. Try a shorter section.');

function* splitRun(text) {
  let start = 0;
  const boundaries = text.length > maxChars && graphemes.segment(text);
  while (text.length - start > maxChars) {
    // Prefer a nearby sentence or word break. A single unbroken run can
    // contain surrogate pairs, combining marks or multi-codepoint emoji.
    const limit = start + maxChars;
    let word, sentence;
    for (let i = limit; i > limit - 1500; i--) {
      const space = /\s/u.test(text[i]);
      if (space) word ??= i;
      if (/[。！？]/u.test(text[i-1]) || (space && /[.!?]/u.test(text[i-1]))) {
        sentence = i;
        break;
      }
    }
    const cut = boundaries.containing(sentence ?? word ?? limit).index;
    if (cut <= start) throw tooLong();
    const part = text.slice(start, cut).trimEnd();
    const next = text.length - text.slice(cut).trimStart().length;
    yield [part, text.slice(start + part.length, next)];
    start = next;
  }
  yield [text.slice(start), ''];
}

export function translationBatches(segments) {
  if (!Array.isArray(segments) || !segments.length) throw new Error('No Reader text to translate.');
  if (segments.length > maxRuns * maxBatches) throw tooLong();
  const encoder = new TextEncoder();
  const batches = [], pieces = [];
  let batch, size = 0, bytes = 0;
  for (const [index, text] of segments.entries()) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Invalid Reader text.');
    if (text.length > maxBytes - bytes) throw tooLong();
    bytes += encoder.encode(text).length;
    if (bytes > maxBytes) throw tooLong();
    for (const [piece, gap] of splitRun(text.trim())) {
      if (!batch || batch.length === maxRuns || size + piece.length > maxChars) {
        if (batches.length === maxBatches) throw tooLong();
        batch = [];
        batches.push(batch);
        size = 0;
      }
      batch.push(piece);
      size += piece.length;
      pieces.push({index, gap});
    }
  }

  function join(replies) {
    const invalid = () => new Error('Incomplete translation. Please try again.');
    if (!Array.isArray(replies) || replies.length !== batches.length) throw invalid();
    const result = Array(segments.length).fill('');
    let cursor = 0;
    for (const [i, reply] of replies.entries()) {
      if (!Array.isArray(reply) || reply.length !== batches[i].length) throw invalid();
      for (const text of reply) {
        if (typeof text !== 'string' || !text.trim()) throw invalid();
        const {index, gap} = pieces[cursor++];
        result[index] += text.trim() + gap;
      }
    }
    return result;
  }
  return {batches, join};
}
