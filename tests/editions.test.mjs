import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import '../extension/sites.js';
import directory from '../extension/licensed-editions.json' with {type:'json'};
import {editionPlan,identifyEdition} from '../extension/editions.js';

const pairs=Object.values(directory.sources).flatMap(s=>s.partners).flatMap(p=>p.editions || []);
test('single audited starter directory, explicit host checks, separately scoped article evidence',()=>{
  // Hash of the 100 sorted original domains in the pre-audit site directory.
  assert.equal(createHash('sha256').update(NHISites.defaults.reader.join('\n')).digest('hex'),
    'b61e25eb3e3c59e9ac11d20c50e94a5c641d1b45714c80f0f477032108f77ebe');
  execFileSync(process.execPath,['scripts/audit-editions.mjs','--check']);
  for (const [domain,record] of Object.entries(directory.sources)) {
    assert.ok(Object.hasOwn(NHISites.audit,domain));
    for (const p of record.partners) {
      assert.ok(p.language && p.publisher && p.note);
      if (!p.enabled) continue;
      assert.ok(p.domainChecked && p.verified);
      assert.notEqual(p.domainEvidence,p.evidence);
      const proof = new URL(p.domainEvidence);
      assert.equal(proof.hostname,p.domain);
      assert.equal(proof.protocol,'https:');
      if (p.scope==='article') {
        assert.equal(p.paths,undefined);
        assert.deepEqual(p.editions.map(e=>e.url),[p.evidence]);
      } else {
        assert.equal(p.scope,'ongoing');
        assert.ok(p.paths.length && p.paths.every(prefix=>/^\/.+\/$/.test(prefix)));
      }
      for (const pair of p.editions || []) {
        assert.equal(new URL(pair.url).hostname,p.domain);
        assert.equal(new URL(pair.url).search,'');
        assert.equal(NHISites.match(new URL(pair.original).hostname).domain,domain);
        assert.ok(record.credits.includes(pair.credit));
        assert.ok(!pair.rights || (pair.rights.checked && new URL(pair.rights.evidence).protocol==='https:'));
      }
    }
  }
});

test('all indexed pairs resolve locally even with a gift query, without an outbound grant in the lookup',()=>{
  for (const pair of pairs) {
    const plan=editionPlan({...pair,url:pair.original+'?access=NOSHARE#PRIVATE'});
    assert.ok(plan.pinned.some(candidate=>candidate.url===pair.url),pair.url);
    assert.doesNotMatch(JSON.stringify(plan),/NOSHARE|PRIVATE/);
  }
  const source={url:'https://www.ft.com/content/other?gift=PRIVATETOKEN',headline:'My story',author:'Ann Author'};
  assert.equal(editionPlan(source).query,'My story Ann Author');
  for (const headline of ['PRIVATETOKEN','https://www.ft.com/gift','login@example.com','name=thing']) {
    assert.match(editionPlan({...source,headline}).reason,/unavailable/);
  }
  assert.equal(editionPlan({...source,author:'Ann Author <a@example.com>'}).query,'My story');
  assert.ok(!editionPlan({...source,url:'https://www.ft.com.example.org/content/path'}).query);
  const data=structuredClone(directory);
  delete data.sources['ft.com'].partners[0].domainChecked;
  assert.ok(!editionPlan(source,data).query);
});

test('a relationship or original link alone cannot establish a match, extent, language or access',()=>{
  const plan=editionPlan({url:'https://www.ft.com/content/other',headline:'A headline',author:'S. Lane',date:'2026-12-16'});
  const candidate={partner:plan.live[0],url:'https://www.df.cl/internacional/ft/un-titulo'};
  const meta={title:'Un título',originalTitle:'A headline',author:'S. Lane',credit:'Financial Times',language:'es-CL',
    date:'2026-12-16',access:'Unknown',extent:'excerpt',originalUrl:'https://www.ft.com/content/other'};
  const identify = changes=>identifyEdition(plan,candidate,{...meta,...changes});
  assert.equal(identify({}).extent,'Excerpt');
  assert.equal(identify({}).access,'Unknown');
  for (const change of [{originalTitle:''},{originalTitle:'Another story'},{originalUrl:'https://ft.com/other'},
    {date:'2026-12-17'},{credit:''},{credit:'Financial Times Weekend Fans'},{author:'Different Writer'},{language:'en'}]) {
    assert.equal(identify(change),undefined,JSON.stringify(change));
  }
  assert.equal(identify({author:''}).extent,'Unverified');
  assert.equal(identify({date:''}).confirmed,false);
  assert.equal(identify({extent:'unknown',access:'Open'}).extent,'Unverified');
  assert.equal(identify({extent:'full',access:'Subscription required'}).extent,'Full edition');
});
