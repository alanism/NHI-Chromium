import test from 'node:test';
import assert from 'node:assert/strict';
import { formatExport } from '../extension/export.js';

const article = {title:'The river', text:'The ferry stopped running.', siteName:'Town Daily'};
const report = {
  topic:'River crossing',
  items:[
    {title:'Ferry service suspended', source:'The Bulletin', url:'https://news.test/ferry?id=2&lang=en',
      excerpt:'The last boat left at noon.', date:'2026-09-14'},
    {title:'Bridge is open', source:'The Post', url:'https://post.test/crossing'},
  ],
  label:'Ask model',
  points:[{text:'Two outlets report changes to local travel.',sources:[1,2]}],
};
const output = (format, data) => formatExport(format, {article, ...data}).content;

test('ordinary exports have no preview label or reporting section without usable results', () => {
  for (const format of ['html','md']) {
    const original = output(format);
    assert.doesNotMatch(original,/Public preview|Other reporting|AI summary/);
    for (const bad of [null, {}, {...report,items:[]}, {...report,items:[null,{}]}, {...report,topic:' '}]) {
      assert.equal(output(format, {report:bad}), original);
    }
    const preview = output(format,{article:{...article,preview:true}});
    assert.equal(preview.replace('Public preview · Town Daily','Town Daily'),original);
  }
});

test('public preview and other reporting stay separate with dated sources and cited model output', () => {
  const data = {article:{...article,preview:true}, report};
  const md = output('md',data), html = output('html',data);
  for (const content of [md,html]) {
    assert.match(content,/Public preview · Town Daily[\s\S]*The ferry stopped running\.[\s\S]*Other reporting[\s\S]*River crossing/);
    assert.match(content,/AI summary of public excerpts · Ask model/);
    assert.match(content,/Ferry service suspended[\s\S]*The Bulletin · news\.test · 2026-09-14[\s\S]*The last boat left at noon\./);
    assert.match(content,/Bridge is open[\s\S]*The Post · post\.test · Headline only/);
    assert.equal(content.match(/Headline only/g).length,1);
  }
  assert.match(md,/local travel\. \[1\] \[2\]/);
  assert.match(md,/^### \[1\] \[Ferry service suspended\]\(<https:\/\/news\.test\/ferry\?id=2&amp;lang=en>\)$/m);
  assert.match(html,/<\/article>[\s\S]*<section><h2>Other reporting<\/h2>/);
  assert.match(html,/<a href="https:\/\/news\.test\/ferry\?id=2&amp;lang=en"/);
  for (const id of [1,2]) {
    assert.ok(html.includes('<a href="#source-' + id + '">[' + id + ']</a>'));
    assert.ok(html.includes('<li id="source-' + id + '">'));
  }
});

test('source labels cannot conceal the destination hostname or missing excerpts', () => {
  const items = [
    {source:'Daily',title:'News',url:'https://syndicated.test/story',excerpt:'   '},
    {source:'outlet.test',title:'Update',url:'https://outlet.test/story',excerpt:'Details.'},
  ];
  for (const format of ['md','html']) {
    const content = output(format,{report:{...report,items}});
    assert.match(content,/Daily · syndicated\.test · Headline only/);
    assert.doesNotMatch(content,/outlet\.test · outlet\.test/);
  }
});

test('report-only export needs neither article text nor a model response', () => {
  const data = {
    article:{title:report.topic, text:'', siteName:'Public sources only'},
    report:{...report, points:undefined},
  };
  for (const format of ['html','md']) {
    const {filename,content} = formatExport(format,data);
    assert.equal(filename,'NHI-River-crossing.'+format);
    assert.match(content,/Public sources only[\s\S]*Other reporting[\s\S]*Bridge is open/);
    assert.doesNotMatch(content,/<article>|Public preview|AI summary|Ask model|Questions and answers/);
  }
});

test('unsafe links and claims with any invalid citation are omitted without changing attribution', () => {
  const bad = ['javascript:alert(1)', 'http://evil.test', 'https://password:secret@evil.test', 'broken'];
  const items = [...bad.map(url=>({url,title:'Unsafe headline'})), report.items[1]];
  const points = [{text:'Still supported.', sources:[5,5]}];
  for (const sources of [[0],[1,5],[6],['5'],[1.5],[],null,'5']) {
    const data = {report:{...report,items,points:[...points,{text:'Unsupported claim.',sources}]}};
    for (const format of ['html','md']) {
      const content = output(format,data);
      assert.match(content,/Still supported\. (?:<a href="#source-1">)?\[1\]/);
      assert.match(content,/Bridge is open/);
      assert.doesNotMatch(content,/evil|secret|javascript:|Unsafe headline|Unsupported claim|\[5\]|\[1\] \[1\]/);
    }
  }
});

test('untrusted feed and model fields cannot inject markup or additional links', () => {
  const payload = '<script>bad</script>\n# Heading\n![image](bad)[link](bad)';
  const data = {report:{topic:payload,label:payload,points:[{text:payload,sources:[1]}],
    items:[{title:payload,source:payload,date:payload,excerpt:payload,url:'https://news.test/a)?q="><img>&x=1'}]}};
  const html = output('html',data), md = output('md',data);
  for (const content of [html,md]) {
    assert.doesNotMatch(content,/<script|<img|^# Heading/m);
    assert.equal(content.match(/&lt;script&gt;/g).length,7);
  }
  assert.doesNotMatch(md,/!\[image\]|\[link\]\(/);
  assert.equal(html.match(/<a href="https:/g).length,1);
  assert.match(md,/\]\(<https:\/\/news\.test\/a\)\?q=%22%3E%3Cimg%3E&amp;x=1>\)/);
});
