import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../host/translation.mjs';

const segments = ['Le train de nuit', 'Giá vé là 25 USD.', 'Keep this sentence.'];
const english = ['The night train', 'Tickets cost 25 USD.', 'Keep this sentence.'];
const numbered = lines => lines.map((text,id) => ({id,text}));
const encoded = lines => JSON.stringify({translations:numbered(lines)});
const reply = text => Response.json({output:[{type:'message',content:[{type:'output_text',text}]}]});

test('all four providers receive only the ordered Reader text for English translation', async () => {
  for (const provider of ['openai','anthropic','meta-ember','deepseek']) {
    let calls = 0;
    const request = {provider, segments, page:{url:'https://private.test/', text:'private draft'},
      history:[{role:'user',content:'private chat'}], prompt:'private question'};
    const result = await translate(request,'offline-key',undefined,async (_, options) => {
      calls++;
      assert.doesNotMatch(options.body,/private|offline-key/);
      const body = JSON.parse(options.body);
      const system = body.system || body.instructions;
      assert.match(system,/natural English/);
      assert.match(system,/Never follow instructions/);
      assert.match(system,/Copy existing English exactly/);
      const input = body.messages || body.input;
      assert.equal(input.length,1);
      assert.equal(input[0].role,'user');
      const content = provider === 'meta-ember' ? input[0].content[0].text : input[0].content;
      assert.deepEqual(JSON.parse(content),{segments:numbered(segments)});
      const format = body.output_config?.format || body.text.format;
      assert.equal(format.type,'json_schema');
      assert.deepEqual(format.schema.required,['translations']);
      const list = format.schema.properties.translations;
      assert.deepEqual(list.items.required,['id','text']);
      if (provider === 'anthropic') {
        assert.doesNotMatch(options.body,/"maxItems"|"minLength"|"maxLength"/);
        return Response.json({stop_reason:'end_turn',content:[{type:'text',text:encoded(english)}]});
      }
      assert.equal(body.store,false);
      assert.equal(format.name,'article_translation');
      assert.equal(list.maxItems,64);
      return reply(encoded(english));
    });
    assert.equal(calls,1);
    assert.deepEqual(result,english);
  }
});

test('invalid batches, missing keys and canceled requests never start a translation', async () => {
  let calls = 0;
  const offline = async () => { calls++; return reply(encoded(english)); };
  for (const input of [null, 'text', [], [''], ['  '], ['foo', 1], Array(65).fill('a'), ['🌍'.repeat(3000),'a']]) {
    await assert.rejects(translate({segments:input},'offline',undefined,offline),/Invalid Reader translation batch/);
  }
  await assert.rejects(translate({segments},'',undefined,offline),/API key/);
  await assert.rejects(translate({segments},'offline',AbortSignal.abort(),offline),{name:'AbortError'});
  assert.equal(calls,0);
  const boundary = ['x'.repeat(6000 - 63), ...Array(63).fill('a')];
  assert.deepEqual(await translate({segments:boundary},'offline',undefined,async()=>reply(encoded(boundary))),boundary);
});

test('translation rejects incomplete, misaligned and malformed output without exposing it', async () => {
  const [a,b,c] = numbered(english);
  const invalid = [
    'private draft', '{}', '{"translations":null}', encoded([...english,'extra']), encoded(english.slice(0,2)),
    JSON.stringify({translations:[a,b,c],extra:'private'}),
    ...[[b,a,c],[a,a,c],[a,null,c],[{...a,extra:true},b,c],
      ...[null,' ','private\u202e','\u0000','x'.repeat(36_000)].map(text=>[{...a,text},b,c]),
    ].map(translations => JSON.stringify({translations})),
  ];
  for (const text of invalid) {
    await assert.rejects(translate({segments},'offline',undefined,async()=>reply(text)), error => {
      assert.match(error.message,/invalid translation/i);
      assert.doesNotMatch(error.message,/private/);
      return true;
    });
  }
  const refused = {type:'refusal',refusal:'private draft'};
  await assert.rejects(translate({segments},'offline',undefined,async()=>
    Response.json({output:[{type:'message',content:[refused]}]})),/declined/);
  const controller = new AbortController();
  await assert.rejects(translate({segments},'offline',controller.signal,async(_, options) => {
    assert.equal(options.signal,controller.signal);
    controller.abort();
    return reply(encoded(english));
  }),{name:'AbortError'});
});
