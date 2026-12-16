import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { decide } from '../host/decision.mjs';

const signals = {
  publisher:true, articleTag:true, articleMetadata:true, hasHeadline:true,
  byline:false, publishedTime:true, articlePath:true, homePage:false,
  paragraphs:12, characters:1720, linkPercent:3, controls:2, otherArticles:0,
};
const answer = {type:'predicate', name:'article', probability:0.90};
const key = 'sk-openai-offline';

test('Decisions receives one typed predicate and only bounded structural evidence', async () => {
  let request;
  const controller = new AbortController();
  const result = await decide({
    signals, page:{url:'https://private.test/private',title:'private',text:'private'},
    history:['private'], id:'private', model:'private', preset:'private',
  }, key, controller.signal, async (url, options) => {
    request = {url,...options};
    return Response.json({answers:[answer]});
  });
  assert.deepEqual(result, {decision:'article', probability:0.90});
  assert.equal(request.url,'https://api.openai.com/v1/decisions');
  assert.equal(request.method,'POST');
  assert.equal(request.redirect,'error');
  assert.equal(request.signal,controller.signal);
  assert.deepEqual(request.headers,{'Content-Type':'application/json',Authorization:'Bearer ' + key});
  assert.doesNotMatch(request.body,/private|sk-openai-offline/);
  const body = JSON.parse(request.body);
  assert.equal(body.model,'gpt-6-luna');
  assert.deepEqual(body.input,[{role:'user',content:[{type:'input_json',data:signals}]}]);
  assert.equal(body.questions.length,1);
  assert.equal(body.questions[0].name,'article');
  assert.equal(body.questions[0].type,'predicate');
  assert.match(body.questions[0].instructions,/news article or blog/);
});

test('invalid evidence, cancellation and missing credentials cause no network activity', async () => {
  let calls = 0;
  const transport = async () => { calls++; };
  const {byline, ...missing} = signals;
  for (const invalid of [
    undefined, null, [], 'private', missing, {...signals,text:'private'},
    {...signals,publisher:'private'}, {...signals,linkPercent:101}, {...signals,paragraphs:1.5},
    {...signals,controls:-1}, {...signals,characters:30001}, {...signals,otherArticles:Infinity},
    {...signals,byline:0}, {...signals,otherArticles:{valueOf:()=>0}},
    Object.assign(Object.create({byline}),missing,{extra:'private'}),
  ]) {
    assert.deepEqual(await decide({signals:invalid},key,undefined,transport), {decision:'original'});
  }
  assert.deepEqual(await decide({signals},key,AbortSignal.abort(),transport), {decision:'original'});
  assert.deepEqual(await decide({signals},undefined,undefined,transport), {decision:'local'});
  assert.equal(calls,0);
});

test('valid article scores reach the panel on both sides of the threshold', async () => {
  for (const probability of [0, 0.35, 0.89999, 0.90, 0.97, 1]) {
    const transport = async () => Response.json({answers:[{...answer,probability,other:'ignored'}]});
    const decision = probability < 0.90 ? 'original' : 'article';
    assert.deepEqual(await decide({signals},key,undefined,transport), {decision,probability});
  }
});

test('malformed, refused, stale or failed decisions keep the page interactive without a score', async () => {
  const classify = (transport, signal) => decide({signals},key,signal,transport);
  for (const answers of [
    undefined, [], [null], [answer,answer], {0:answer,length:1}, [{...answer,type:'refusal'}],
    [{...answer,name:'another'}], [{...answer,probability:-0.1}], [{...answer,probability:null}],
    [{...answer,probability:'1'}], [{...answer,probability:true}], [{...answer,probability:1.1}],
  ]) {
    assert.deepEqual(await classify(async()=>Response.json({answers})), {decision:'original'});
  }
  for (const transport of [
    async()=>new Response('private'), async()=>Response.json({answers:[answer]}, {status:429}),
    async()=>{throw new Error('private');},
  ]) assert.deepEqual(await classify(transport), {decision:'original'});
  const controller = new AbortController();
  const late = await classify(async()=>{
    controller.abort();
    return Response.json({answers:[answer]});
  },controller.signal);
  assert.deepEqual(late, {decision:'original'});
});

test('native decisions use only the OpenAI key and cancel on request or timeout', {timeout:5000}, async t => {
  // Only the HTTP transport is stubbed. The next decision confirms how the
  // previous fetch ended without relying on timing assertions in a busy CI.
  const stub = `
    let reason;
    globalThis.fetch = async (url, {headers, body, signal}) => {
      if (url !== 'https://api.openai.com/v1/decisions' || headers.Authorization !== 'Bearer ${key}' ||
          JSON.parse(body).model !== 'gpt-6-luna') throw new Error('Unexpected request');
      const count = JSON.parse(body).input[0].content[0].data.controls;
      if (count === 1) return new Promise((_,reject) => {
        signal.addEventListener('abort', () => { reason = signal.reason.name; reject(signal.reason); }, {once:true});
      });
      if (count === 2 && reason !== 'AbortError' || count === 3 && reason !== 'TimeoutError') throw new Error('Wrong abort');
      return Response.json({answers:[${JSON.stringify(answer)}]});
    };
    await import('./host/native.mjs');
  `;
  const host = spawn(process.execPath, ['--input-type=module','-e',stub,'native.mjs',
    'chrome-extension://hmepfaiekicdokaaipajikklkaepjelc/'], {
    env:{DEEPSEEK_API_KEY:'sk-deepseek-offline',NHI_GPT_MODEL:'custom-chat'},
  });
  t.after(()=>host.kill());
  const chunks = host.stdout[Symbol.asyncIterator]();
  function send(message) {
    const data = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(data.length);
    host.stdin.write(Buffer.concat([header,data]));
  }
  async function reply(id) {
    let data = Buffer.alloc(0);
    while (data.length < 4 || data.length < 4 + data.readUInt32LE()) {
      const chunk = await chunks.next();
      assert.ok(!chunk.done);
      data = Buffer.concat([data,chunk.value]);
    }
    const result = JSON.parse(data.subarray(4));
    assert.equal(result.id,id);
    return result.result;
  }
  const request = (id,controls) => send({type:'decide',id,provider:'deepseek',signals:{...signals,controls}});
  request('missing',0);
  assert.deepEqual(await reply('missing'),{decision:'local'});
  send({type:'configure',id:'save',provider:'openai',key});
  assert.equal((await reply('save')).configured,true);
  request('cancelled',1);
  send({type:'cancel',id:'cancelled'});
  assert.deepEqual(await reply('cancelled'),{decision:'original'});
  request('after-cancel',2);
  assert.deepEqual(await reply('after-cancel'),{decision:'article', probability:0.90});
  request('timeout',1);
  assert.deepEqual(await reply('timeout'),{decision:'original'});
  request('after-timeout',3);
  assert.deepEqual(await reply('after-timeout'),{decision:'article', probability:0.90});
});
