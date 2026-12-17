const kinds = ['insight', 'political', 'social', 'cultural', 'economic', 'framing'];
const maxItems = 10, minQuote = 8, maxQuote = 220, maxNote = 140;

export const analysisFormat = {
  name:'article_analysis', type:'json_schema', strict:true,
  schema:{
    type:'object', additionalProperties:false, required:['answer','notes'],
    properties:{
      answer:{type:'string'},
      notes:{
        type:'array', maxItems,
        items:{
          type:'object', additionalProperties:false, required:['kind','quote','note'],
          properties:{
            kind:{type:'string', enum:kinds},
            quote:{type:'string', minLength:minQuote, maxLength:maxQuote},
            note:{type:'string', minLength:1, maxLength:maxNote},
          },
        },
      },
    },
  },
};

export const analysisInstructions = `Return the complete final analysis as plain text in answer, following the selected lens, explanation level and use case. In the same response provide notes for the reader's margins.
Pick up to ${maxItems} distinct passages spread through the article body. Skip navigation, bylines, ads, reader comments and recommendations. If no passage supports useful commentary, return an empty notes array.
For quote, copy ${minQuote} to ${maxQuote} consecutive characters from one passage in the source text, exactly once in the document, preserving language, spelling and punctuation. Include the telling words. Never paraphrase or add ellipses.
For note, write a brief observation in the language of your answer, adapted to the same lens, level and use case. Aim for 3–5 words. Use one plain line of at most ${maxNote} characters. Avoid labels, links, markup, repeated quotes or follow-up instructions.
Use insight for implications, connections and key distinctions. Where the article's own wording supports a possible bias, choose political, social, cultural, economic or framing (other bias). Name the perspective favored or the framing technique in the note and anchor it to the specific language that suggests it. Consider local context and signal uncertainty. A party name, neutral reporting, a topic or a quoted speaker's opinion alone does not establish bias. Never infer a person's beliefs, motives or identity, label a publication, or force opposing viewpoints. Omit speculative labels.`;

const normalize = value => value.replace(/\s+/gu, ' ').trim();
const invalidLine = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]|<\/?[a-z][^>]*>|https?:\/\/|\]\(/iu;

function validateNotes(notes, article) {
  if (!Array.isArray(notes) || !notes.length) return [];
  const source = normalize(article);
  const accepted = [];
  for (const item of notes.slice(0,maxItems)) {
    if (!kinds.includes(item?.kind) || typeof item.quote !== 'string' ||
        typeof item.note !== 'string' || invalidLine.test(item.note)) continue;
    const quote = normalize(item.quote), note = normalize(item.note);
    const length = [...quote].length;
    if (length < minQuote || length > maxQuote || !note || [...note].length > maxNote) continue;
    const start = source.indexOf(quote);
    if (start < 0 || source.indexOf(quote,start + 1) !== -1) continue;
    if (accepted.some(entry => entry.quote === quote || entry.note === note)) continue;
    accepted.push({kind:item.kind, quote, note});
  }
  return accepted;
}

export function readAnalysis(parts, article, provider) {
  const invalid = () => new Error(provider + ' returned an unreadable analysis. Please try again.');
  if (parts.some(part => part?.type === 'refusal')) throw new Error(provider + ' declined this request.');
  const output = parts.filter(part => typeof part?.text === 'string' && (!part.type || part.type === 'output_text'))
    .map(part => part.text).join('\n').trim();
  if (!output) throw invalid();
  // Keep an ordinary prose answer if the provider ignored the format. Never
  // show a broken structured reply, or spend a second request repairing it.
  const payload = output.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? output;
  let result;
  try { result = JSON.parse(payload); }
  catch {
    if (/^(?:\{|\[|```json)|"(?:answer|notes)"\s*:/i.test(payload)) throw invalid();
    return {answer:output, notes:[]};
  }
  if (typeof result?.answer !== 'string' || !result.answer.trim()) throw invalid();
  return {answer:result.answer.trim(), notes:validateNotes(result.notes, article)};
}
