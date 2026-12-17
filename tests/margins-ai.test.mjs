import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ask, makeRequest } from '../host/gpt.mjs';
import { readAnalysis } from '../host/margins.mjs';
import { defaults, instructions } from '../extension/presets.js';

const page = {
  title:'Orchard funding', url:'https://reader:private@news.test/report?token=sensitive#id',
  text:'They counted 27 fruit trees. The subsidy is a reckless handout. More data. More data.',
};
const request = {page, prompt:'Analyze this page.', analysis:true, preset:defaults};
const notes = [
  {kind:'insight', quote:'27 fruit trees', note:'Small sample limits confidence'},
  {kind:'economic', quote:'a reckless handout', note:'Suggests a subsidy costs too much'},
];
const response = {answer:'Check the sample size.\nThe editorial opposes the subsidy.', notes};
const output = text => ({type:'output_text', text});
const reply = text => Response.json({output:[{type:'message',content:[output(text)]}]});
const parse = (data, text=page.text) => readAnalysis([output(JSON.stringify(data))],text,'Test');

test('all four models return the preset analysis and notes in a single request', async () => {
  for (const provider of ['openai','anthropic','meta-ember','deepseek']) {
    let calls = 0;
    const result = await ask({...request,provider}, 'offline-key', undefined, async (_, options) => {
      calls++;
      const body = JSON.parse(options.body);
      const system = body.system || body.instructions;
      assert.ok(system.startsWith(instructions(defaults)));
      assert.match(system,/3–5 words/);
      assert.match(system,/Never infer a person's beliefs/);
      assert.doesNotMatch(options.body,/reader:private|token=sensitive|offline-key/);
      assert.equal(options.body.split('27 fruit trees').length,2);
      const format = body.output_config?.format || body.text.format;
      assert.equal(format.type,'json_schema');
      assert.deepEqual(format.schema.required,['answer','notes']);
      const list = format.schema.properties.notes;
      assert.deepEqual(list.items.required,['kind','quote','note']);
      assert.deepEqual(list.items.properties.kind.enum,['insight','political','social','cultural','economic','framing']);
      if (provider === 'anthropic') {
        assert.doesNotMatch(options.body,/"maxItems"|"minLength"|"maxLength"/);
        assert.match(list.description,/10/);
        assert.match(list.items.properties.note.description,/140/);
        return Response.json({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(response)}]});
      }
      assert.equal(format.strict,provider === 'deepseek' ? undefined : true);
      assert.equal(format.name,'article_analysis');
      assert.equal(list.maxItems,10);
      assert.equal(list.items.properties.note.maxLength,140);
      assert.equal(list.items.properties.quote.minLength,8);
      assert.equal(list.items.properties.quote.maxLength,220);
      return reply(JSON.stringify(response));
    });
    assert.deepEqual(result,response);
    assert.equal(calls,1);
  }
});

test('regular questions retain plain text even when the preset or analysis flag is set alone', async () => {
  for (const message of [{...request,analysis:false},{...request,preset:null}]) {
    assert.equal(makeRequest(message).text,undefined);
    assert.equal(await ask(message,'offline-key',undefined,async()=>reply('Prose.')),'Prose.');
  }
});

test('notes require unique verbatim anchors and a safe, concise single line', () => {
  const first = notes[0];
  for (const invalid of [
    {quote:'More data.'}, {quote:'27 FRUIT TREES'}, {quote:'Invented passage'}, {quote:'subsidy'},
    {kind:'unknown'}, {note:null}, {note:'  '}, {note:'<b>word</b>'}, {note:'see https://example.test'},
    {note:'one\ntwo'}, {note:'one\u2028two'}, {note:'mixed\u202eformatting'}, {note:'🌍'.repeat(141)},
  ]) {
    assert.deepEqual(parse({...response,notes:[{...first,...invalid},notes[1]]}),{...response,notes:[notes[1]]});
  }
  const valid = {...first,note:'🌍'.repeat(140)};
  assert.deepEqual(parse({...response,notes:[valid]}).notes,[valid]);
  assert.deepEqual(parse({...response,notes:[first,{...first,note:'Duplicate quote'},null,notes[1]]}),response);
  const anchors = Array.from({length:11},(_,i)=>({...first,quote:'A unique passage '+i+'.',note:'Observation number '+i}));
  assert.deepEqual(parse({...response,notes:anchors},anchors.map(x=>x.quote).join(' ')).notes,anchors.slice(0,10));
});

test('a plain answer or invalid notes leave the analysis readable without a second request', async () => {
  let calls = 0;
  assert.deepEqual(await ask(request,'offline-key',undefined,async()=>{calls++;return reply('Plain answer.');}),
    {answer:'Plain answer.',notes:[]});
  assert.equal(calls,1);
  assert.deepEqual(parse({answer:'Valid',notes:false}),{answer:'Valid',notes:[]});
  assert.deepEqual(readAnalysis([output('```json\n'+JSON.stringify(response)+'\n```')],page.text,'Test'),response);
  for (const parts of [[output('{"answer":"private')],[output('{"notes":["private"]}')],
    [{type:'refusal',refusal:'private'}],[{type:'reasoning_text',text:'private'}]]) {
    assert.throws(()=>readAnalysis(parts,page.text,'Test'),e=> {
      assert.doesNotMatch(e.message,/private/);
      assert.match(e.message,/unreadable|declined/);
      return true;
    });
  }
});
