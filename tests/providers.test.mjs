import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ask, highlight, makeRequest } from '../host/gpt.mjs';
import { defaults } from '../extension/presets.js';

const page = {
  title:'Orchard survey', url:'https://reader:secret@news.test/report?private#id',
  text:'The team counted 27 trees along the riverbank.',
};
const question = {
  page, prompt:'What did they count?', preset:defaults,
  history:[{role:'user',content:'Previous question'}, {role:'assistant',content:'Previous reply'}],
};
const mark = {kind:'data', text:'27 trees', reason:'The measured population.'};
const output = JSON.stringify({highlights:[mark, {...mark, text:'fabricated'}]});
const claudeReply = (text, stop_reason = 'end_turn') => Response.json({
  stop_reason, content:[{type:'thinking', thinking:'hidden'}, {type:'text', text}],
});
const responsesReply = text => Response.json({
  status:'completed', output:[
    {type:'message',phase:'commentary',content:[{type:'output_text',text:'Working on it.'}]},
    {type:'message',content:[{type:'output_text',text}]},
  ],
});

test('Claude uses the Messages API for UCC prompts and a compatible schema for highlights', async () => {
  const request = {...question, provider:'anthropic'};
  const original = makeRequest(question);
  const {signal} = new AbortController();
  const key = 'sk-ant-offline';
  const transport = async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.headers['x-api-key'], key);
    assert.equal(options.headers['anthropic-version'], '2026-10-21');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(options.signal, signal);
    assert.doesNotMatch(options.body, /reader:secret|private#id|sk-ant-offline/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.equal(body.max_tokens, 6000);
    for (const prop of ['input','instructions','store','tools','text']) assert.equal(body[prop], undefined);
    if (!body.output_config) {
      assert.equal(body.system, original.instructions);
      assert.deepEqual(body.messages, original.input);
      return claudeReply('Trees.');
    }
    assert.deepEqual(body.messages, [original.input[0]]);
    assert.doesNotMatch(body.system, /PERSONA/);
    const {format} = body.output_config;
    assert.deepEqual(Object.keys(format), ['type','schema']);
    assert.equal(format.type, 'json_schema');
    assert.doesNotMatch(options.body, /"maxItems"|"minLength"|"maxLength"/);
    assert.match(format.schema.properties.highlights.description, /24/);
    assert.equal(format.schema.properties.highlights.items.additionalProperties, false);
    return claudeReply(output);
  };
  assert.equal(await ask(request, key, signal, transport), 'Trees.');
  assert.deepEqual(await highlight(request, key, signal, transport), [mark]);
});

test('Ember uses typed Responses input and low effort for chat and highlights', async () => {
  const request = {...question, provider:'meta-ember'};
  const key = 'LLM_123_offline';
  const transport = async (url, options) => {
    assert.equal(url, 'https://api.meta.ai/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.equal(options.headers['x-api-key'], undefined);
    assert.equal(options.redirect, 'error');
    assert.doesNotMatch(options.body, /LLM_123_offline|reader:secret|private#id/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'muse-ember-1.1');
    assert.deepEqual(body.reasoning, {effort:'low'});
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.match(body.input[0].content[0].text, /27 trees/);
    if (!body.text) {
      assert.equal(body.instructions, makeRequest(question).instructions);
      assert.deepEqual(body.input.map(item => item.content[0].type),
        ['input_text','input_text','output_text','input_text']);
      assert.equal(body.input[2].content[0].text, 'Previous reply');
      return responsesReply('Trees.');
    }
    assert.equal(body.input.length, 1);
    assert.doesNotMatch(body.instructions, /PERSONA/);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.properties.highlights.maxItems, 24);
    return responsesReply(output);
  };
  assert.equal(await ask(request, key, undefined, transport), 'Trees.');
  assert.deepEqual(await highlight(request, key, undefined, transport), [mark]);
});

test('DeepSeek Flash uses Responses with app-controlled history and structured article excerpts', async () => {
  const request = {...question, provider:'deepseek'};
  const {signal} = new AbortController();
  const transport = async (endpoint, options) => {
    assert.equal(endpoint, 'https://api.deepseek.com/responses');
    assert.equal(options.headers.Authorization, 'Bearer sk-deepseek-offline');
    assert.equal(options.headers['x-api-key'], undefined);
    assert.equal(options.signal, signal);
    assert.equal(options.redirect, 'error');
    assert.doesNotMatch(options.body, /reader:secret|private#id|sk-deepseek-offline/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.deepEqual(body.reasoning, {effort:'none'});
    assert.equal(body.tools, undefined);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 6000);
    if (!body.text) {
      assert.deepEqual(body.input, makeRequest(question).input);
      assert.equal(body.instructions, makeRequest(question).instructions);
      return Response.json({status:'completed',output:[
        {type:'reasoning',content:[{type:'reasoning_text',text:'private text'}]},
        {type:'message',content:[{type:'reasoning_text',text:'ignore'}, {type:'output_text',text:'27 trees.'}]},
      ]});
    }
    assert.equal(body.input.length, 1);
    assert.doesNotMatch(body.instructions, /PERSONA/);
    const format = body.text.format;
    assert.equal(format.name,'article_highlights');
    assert.equal(format.type,'json_schema');
    assert.equal(format.strict,undefined);
    assert.equal(format.schema.properties.highlights.maxItems,24);
    return responsesReply(output);
  };
  assert.equal(await ask(request,'sk-deepseek-offline',signal,transport),'27 trees.');
  assert.deepEqual(await highlight(request,'sk-deepseek-offline',signal,transport),[mark]);
});

test('DeepSeek errors, filtered responses and empty text never become answers or highlights', async () => {
  const request = {...question,provider:'deepseek'};
  for (const run of [ask, highlight]) {
    for (const [reply,reason] of [
      [responsesReply('   '), /empty answer/],
      [Response.json({status:'incomplete',incomplete_details:{reason:'content_filter'}}), /declined/],
      [Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}}), /output limit/],
      [Response.json({output:[{type:'message',content:[{type:'refusal',refusal:'private text'}]}]}), /declined/],
      [new Response('private text',{status:402}), /insufficient API balance/],
    ]) {
      await assert.rejects(run(request,'sk-deepseek-offline',undefined,async()=>reply),error => {
        assert.match(error.message,reason);
        assert.doesNotMatch(error.message,/private text|sk-deepseek-offline/);
        return true;
      });
    }
  }
});

test('unknown providers and old Spark requests fail locally, without fallback or billing', async () => {
  let calls = 0;
  const transport = async () => { calls++; return responsesReply('unused'); };
  for (const run of [ask, highlight]) {
    for (const provider of ['constructor','__proto__','not-a-provider','meta','meta-contributor',null,{}]) {
      await assert.rejects(run({...question,provider}, 'sk-demo', undefined, transport), /Unknown AI provider/);
    }
  }
  assert.equal(calls, 0);
});

test('provider errors avoid private details, incomplete results, and hidden thinking', async () => {
  const request = {...question,provider:'anthropic'};
  const transport = reply => ask(request, 'sk-ant-offline', undefined, async () => reply);
  await assert.rejects(transport(claudeReply('private','refusal')), /Claude declined/);
  await assert.rejects(transport(claudeReply('private','max_tokens')), /limit/);
  await assert.rejects(transport(claudeReply('private','pause_turn')), /did not complete/);
  await assert.rejects(transport(claudeReply('')), /No answer/);
  await assert.rejects(transport(new Response('private',{status:401})), error => {
    assert.match(error.message, /Anthropic API key/);
    assert.doesNotMatch(error.message, /private/);
    return true;
  });
  await assert.rejects(highlight(request, 'sk-ant-offline', undefined, async () => claudeReply('private')),
    /Anthropic returned an invalid highlight/);
});

// Run the real native message handler with an isolated environment and only
// fake credentials. The transport checks which key arrived at each endpoint.
async function nativeHost(t, env) {
  const stub = `
    globalThis.fetch = async (url, {headers,body}) => {
      const request = JSON.parse(body);
      const allowed = {
        'https://api.openai.com/v1/responses': ['Bearer sk-test-env','Bearer sk-test-session'],
        'https://api.anthropic.com/v1/messages': ['sk-ant-test-session'],
        'https://api.meta.ai/v1/responses': ['Bearer LLM_1_test'],
        'https://api.deepseek.com/responses': ['Bearer sk-deepseek-env','Bearer sk-deepseek-session'],
      };
      const slot = allowed[url]?.indexOf(headers.Authorization || headers['x-api-key']);
      if (!(slot >= 0)) throw new Error('Unexpected credential routing');
      const text = request.model + '/' + slot;
      return request.messages
        ? Response.json({stop_reason:'end_turn', content:[{type:'text',text}]})
        : Response.json({output:[{content:[{type:'output_text',text}]}]});
    };
    await import('./host/native.mjs');
  `;
  const host = spawn(process.execPath, ['--input-type=module','-e',stub,'native.mjs',
    'chrome-extension://hmepfaiekicdokaaipajikklkaepjelc/'], {env});
  t.after(() => host.kill());
  const chunks = host.stdout[Symbol.asyncIterator]();
  let counter = 0;
  return async (type, provider, params = {}) => {
    const id = String(++counter);
    const bytes = Buffer.from(JSON.stringify({type,provider,id,...params}));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(bytes.length);
    host.stdin.write(Buffer.concat([header,bytes]));
    let reply = Buffer.alloc(0);
    while (reply.length < 4 || reply.length < 4 + reply.readUInt32LE()) {
      const chunk = await chunks.next();
      assert.ok(!chunk.done, 'native host exited early');
      reply = Buffer.concat([reply, chunk.value]);
    }
    const text = reply.subarray(4).toString();
    assert.doesNotMatch(text, /sk-test-|sk-ant-test-|sk-deepseek-|LLM_1_test/);
    const message = JSON.parse(text);
    assert.equal(message.id, id);
    if (message.error) throw new Error(message.error);
    return message.result;
  };
}

test('native status, overrides and forgetting credentials stay isolated by service', {timeout:5000}, async t => {
  const send = await nativeHost(t, {OPENAI_API_KEY:'sk-test-env', NHI_GPT_MODEL:'custom-model'});
  const first = await send('status');
  assert.equal(first.provider,'openai');
  assert.equal(first.configured,true);
  assert.equal(first.sessionKey,false);
  assert.deepEqual(first.providers.map(({id,configured}) => [id,configured]),
    [['openai',true],['anthropic',false],['meta-ember',false],['deepseek',false]]);
  assert.equal(await send('ask',undefined,question), 'custom-model/0');
  await assert.rejects(send('highlight',undefined,question), /DeepSeek API key/);
  await assert.rejects(send('ask','anthropic',question), /Anthropic API key/);
  await assert.rejects(send('configure','anthropic',{key:'sk-test-session'}), /valid Anthropic/);
  await assert.rejects(send('configure','openai',{key:'sk-ant-test-session'}), /valid OpenAI/);
  await assert.rejects(send('configure','meta-ember',{key:'sk-test-session'}), /valid Meta/);
  await send('configure','openai',{key:'sk-test-session'});
  await send('configure','anthropic',{key:'sk-ant-test-session'});
  await send('configure','meta-ember',{key:'LLM_1_test'});
  for (const key of ['sk-ant-another','sk-proj-another','sk-svcacct-another','sk-admin-another','LLM_1_test','sk-test-env','sk-test-session']) {
    await assert.rejects(send('configure','deepseek',{key}),/valid DeepSeek/);
  }
  const updated = await send('configure','deepseek',{key:'sk-deepseek-session'});
  assert.ok(updated.providers.every(p => p.sessionKey && p.configured));
  assert.equal(await send('ask','openai',question), 'custom-model/1');
  assert.equal(await send('ask','anthropic',question), 'claude-sonnet-5-5/0');
  assert.equal(await send('ask','meta-ember',question), 'muse-ember-1.1/0');
  assert.equal(await send('ask','deepseek',question), 'deepseek-flash/1');
  await send('configure','openai',{key:''});
  assert.equal(await send('ask','openai',question), 'custom-model/0');
  await send('configure','deepseek',{key:''});
  await assert.rejects(send('ask','deepseek',question), /DeepSeek API key/);
  assert.equal((await send('status','anthropic')).sessionKey,true);
  assert.equal((await send('status','meta-ember')).sessionKey,true);
});

test('DeepSeek environment credentials and overrides stay independent from OpenAI', {timeout:5000}, async t => {
  const send = await nativeHost(t, {MODEL_API_KEY:'LLM_1_test', DEEPSEEK_API_KEY:'sk-deepseek-env'});
  const status = await send('status','deepseek');
  assert.equal(status.providers[0].model,'gpt-6.2-sol');
  assert.equal(status.configured,true);
  assert.equal(status.sessionKey,false);
  assert.equal(status.model,'deepseek-flash');
  await assert.rejects(send('ask','openai',question),/OpenAI API key/);
  await assert.rejects(send('configure','openai',{key:'sk-deepseek-env'}),/valid OpenAI/);
  assert.equal(await send('ask','deepseek',question),'deepseek-flash/0');
  await send('configure','deepseek',{key:'sk-deepseek-session'});
  assert.equal(await send('ask','deepseek',question),'deepseek-flash/1');
  await send('configure','deepseek',{key:''});
  assert.equal(await send('ask','deepseek',question),'deepseek-flash/0');
  assert.equal(await send('ask','meta-ember',question),'muse-ember-1.1/0');
});

test('locked or unavailable storage preserves saved data and requires an explicit session key', async t => {
  const profile = await mkdtemp(join(tmpdir(),'nhi-locked-'));
  t.after(()=>rm(profile,{recursive:true,force:true}));
  const dir = join(profile,'nhi-credentials');
  await mkdir(dir,{mode:0o700});
  const file = join(dir,'keys.cred');
  await writeFile(file,'invalid encrypted file',{mode:0o600});
  for (const [storage,env] of [['locked',{NHI_PROFILE:profile}],['unavailable',{}]]) {
    const send = await nativeHost(t,env);
    assert.equal((await send('status')).storage,storage);
    await assert.rejects(send('configure','openai',{storage:'device',key:'sk-test-env'}),/unavailable/);
    assert.equal((await send('status')).configured,false);
    await send('configure','openai',{storage:'session',key:'sk-test-session'});
    assert.equal(await send('ask','openai',question),'gpt-6.2-sol/1');
    await assert.rejects(send('configure','openai',{storage:'device',key:''}),/unavailable/);
    assert.equal((await send('status')).sessionKey,true);
    assert.equal(await readFile(file,'utf8'),'invalid encrypted file');
  }
});
