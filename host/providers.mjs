import { defaultProviders } from '../extension/model-defaults.js';

// Requests select an ID, never a base URL or an arbitrary destination for a key.
const openai = {
  endpoint: 'https://api.openai.com/v1/responses',
  key: () => process.env.OPENAI_API_KEY,
  prefix: /^sk-(?!ant-).+/,
};
const anthropic = {
  endpoint: 'https://api.anthropic.com/v1/messages',
  key: () => process.env.ANTHROPIC_API_KEY,
  prefix: /^sk-ant-.+/,
};
const meta = {
  endpoint: 'https://api.meta.ai/v1/responses',
  key: () => process.env.META_API_KEY || process.env.MODEL_API_KEY,
  prefix: /^LLM_\d+_.+/,
};
const deepseek = {
  endpoint: 'https://api.deepseek.com/responses',
  key: () => process.env.DEEPSEEK_API_KEY,
  // Both DeepSeek and some OpenAI credentials start with sk-. Exclude
  // identifiable non-DeepSeek key types without assuming a fixed length.
  prefix: /^sk-(?!(?:ant|proj|svcacct|admin)-).+/,
};
export const providers = [
  {id:'openai', name:'OpenAI', model:process.env.NHI_GPT_MODEL || 'gpt-6.2-sol', service:openai},
  {id:'anthropic', name:'Anthropic', model:'claude-sonnet-5-5', service:anthropic},
  {id:'meta-ember', name:'Meta', model:'muse-ember-1.1', service:meta, effort:'low'},
  {id:'deepseek', name:'DeepSeek', model:'deepseek-flash', service:deepseek, effort:'none'},
];

export function providerFor(id, task = 'ask') {
  if (id === undefined) id = task === 'highlight' ? defaultProviders.highlight : defaultProviders.ask;
  const provider = providers.find(entry => entry.id === id);
  if (!provider) throw new Error('Unknown AI provider. Choose a provider in Settings.');
  return provider;
}

export function validKey(provider, key) {
  return typeof key === 'string' && provider.service.prefix.test(key) && !/[^!-~]/.test(key);
}

// Claude's Messages API supports the schema shape but not these length
// constraints. Describe them in the schema and enforce them when reading it.
function claudeFormat({schema}) {
  const copy = structuredClone(schema);
  for (const [name, list] of Object.entries(copy.properties)) {
    if (list.type !== 'array') continue;
    list.description = `Up to ${list.maxItems} ${name}.`;
    delete list.maxItems;
    for (const field of Object.values(list.items.properties)) {
      if (field.maxLength === undefined) continue;
      field.description = `Between ${field.minLength} and ${field.maxLength} characters.`;
      delete field.minLength;
      delete field.maxLength;
    }
  }
  return {type:'json_schema', schema:copy};
}

export function requestBody({service, model, effort}, instructions, input, format) {
  if (service === anthropic) {
    const body = {model, system:instructions, messages:input, max_tokens:6000};
    if (format) body.output_config = {format:claudeFormat(format)};
    return body;
  }
  if (service === meta) {
    // Meta requires typed content for replayed assistant messages.
    input = input.map(({role, content}) => ({
      role, content:[{type:role === 'assistant' ? 'output_text' : 'input_text', text:content}],
    }));
  }
  const body = {model, store:false, instructions, input, max_output_tokens:6000};
  // Set effort explicitly for Ember and Flash to limit latency and token use.
  if (effort) body.reasoning = {effort};
  if (format) {
    // DeepSeek documents only type, name and schema for structured output.
    // All providers share the same local validation for each task.
    const {type, name, schema} = format;
    body.text = {format:service === deepseek ? {type, name, schema} : format};
  }
  return body;
}

function responseParts(provider, data) {
  const {name, service} = provider;
  if (data?.incomplete_details?.reason === 'content_filter') {
    throw new Error(name + ' declined this request.');
  }
  if (data?.status === 'incomplete' || ['max_tokens','model_context_window_exceeded'].includes(data?.stop_reason)) {
    throw new Error(name + ' reached the output limit. Try a shorter selection.');
  }
  if (service === anthropic) {
    if (data?.stop_reason === 'refusal') throw new Error('Claude declined this request.');
    if (Array.isArray(data?.content) && ['end_turn','stop_sequence'].includes(data.stop_reason)) {
      return data.content.filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(({text}) => ({type:'output_text', text}));
    }
  } else if ((!data?.status || data.status === 'completed') && Array.isArray(data?.output)) {
    const parts = data.output.filter(item => (item?.type === 'message' || !item?.type) && item?.phase !== 'commentary')
      .flatMap(item => Array.isArray(item?.content) ? item.content : []);
    if (service !== deepseek) return parts;
    const visible = parts.filter(part => part?.type === 'output_text' && typeof part.text === 'string' && part.text.trim());
    if (parts.some(part => part?.type === 'refusal')) throw new Error('DeepSeek declined this request.');
    if (!visible.length) throw new Error('DeepSeek returned an empty answer. Please try again.');
    return visible;
  }
  throw new Error(name + ' did not complete this request. Please try again.');
}

export async function requestParts(provider, body, key, signal, fetcher) {
  const {name, service} = provider;
  if (!key) throw new Error('Add your ' + name + ' API key in Settings.');
  signal?.throwIfAborted();
  const auth = service === anthropic
    ? {'x-api-key':key, 'anthropic-version':'2026-10-21'}
    : {Authorization:'Bearer ' + key};
  const response = await fetcher(service.endpoint, {
    method:'POST', redirect:'error', signal,
    headers:{'Content-Type':'application/json', ...auth}, body:JSON.stringify(body)
  });
  if (!response.ok) {
    const messages = {
      400:name + ' rejected this request. The page may exceed the model’s context limit.',
      401:'The ' + name + ' API key was rejected. Check it in Settings.',
      402:name + ' reported an insufficient API balance.',
      403:'This key has no access to the requested ' + name + ' model.',
      404:'The configured ' + name + ' model is unavailable.' + (service === openai ? ' Check NHI_GPT_MODEL.' : ''),
      429:name + '’s rate or usage limit was reached. Check your account and try again.'
    };
    throw new Error(messages[response.status] || name + ' returned HTTP ' + response.status + '. Please try again.');
  }
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(name + ' returned an unreadable response.');
    throw error;
  }
  signal?.throwIfAborted();
  return responseParts(provider, data);
}
