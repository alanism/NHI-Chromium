// Automatic requests must never include page text, addresses or identifiers.
// Rebuild the evidence in a fixed order and accept only bounded primitives.
const flags = ['publisher','articleTag','articleMetadata','hasHeadline',
  'byline','publishedTime','articlePath','homePage'];
const counts = {paragraphs:100, characters:30000, linkPercent:100, controls:100, otherArticles:100};

function evidence(signals) {
  if (!signals || typeof signals !== 'object' || Array.isArray(signals) ||
      Object.keys(signals).length !== flags.length + Object.keys(counts).length) return null;
  const data = {};
  for (const name of flags) {
    if (!Object.hasOwn(signals,name) || typeof signals[name] !== 'boolean') return null;
    data[name] = signals[name];
  }
  for (const [name,max] of Object.entries(counts)) {
    const value = signals[name];
    if (!Object.hasOwn(signals,name) || !Number.isInteger(value) || value < 0 || value > max) return null;
    data[name] = value;
  }
  return data;
}

const instructions = [
  'Is the primary purpose of this page reading one standalone news article or blog post?',
  'A publisher preference, article-like path or article tag alone is insufficient.',
  'Look for a headline and sustained prose, supported by article metadata, byline or publication time.',
  'Paragraphs and characters measure prose. linkPercent measures linked text. Controls and other articles suggest interactive or list pages.',
  'Exclude home pages, feeds, social posts, forums, search results, shopping pages and web apps. If uncertain, answer no.'
].join(' ');

export async function decide({signals}, key, signal, fetcher = fetch) {
  const data = evidence(signals);
  if (!data || signal?.aborted) return {decision:'original'};
  if (!key) return {decision:'local'};
  try {
    const response = await fetcher('https://api.openai.com/v1/decisions', {
      method:'POST', redirect:'error', signal,
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + key},
      body:JSON.stringify({
        model:'gpt-6-luna',
        input:[{role:'user', content:[{type:'input_json', data}]}],
        questions:[{type:'predicate', name:'article', instructions}],
      }),
    });
    if (!response.ok) return {decision:'original'};
    const {answers} = await response.json();
    const answer = Array.isArray(answers) && answers.length === 1 && answers[0];
    if (!signal?.aborted && answer?.type === 'predicate' && answer.name === 'article' &&
        Number.isFinite(answer.probability) && answer.probability >= 0 && answer.probability <= 1) {
      const {probability} = answer;
      return {decision:probability >= 0.90 ? 'article' : 'original', probability};
    }
  } catch {
    // No retry or delayed takeover on an unavailable, cancelled or invalid result.
  }
  return {decision:'original'};
}
