// Render only checked-in evidence. This command never contacts a publisher.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import '../extension/sites.js';

const { defaults: { reader }, categories, audit } = globalThis.NHISites;
const { version, checked, sources } = JSON.parse(readFileSync(new URL('../extension/licensed-editions.json', import.meta.url), 'utf8'));
const output = new URL('../docs/publisher-audit.md', import.meta.url);
const models = ['open', 'metered', 'subscriber-only', 'mixed', 'unknown'];
assert.deepEqual(Object.keys(audit).sort(), [...reader].sort(), 'Audit must cover exactly the starter directory');
for (const domain of Object.keys(sources)) assert(reader.includes(domain), 'Unexpected publisher ' + domain);

const partners = domain => sources[domain]?.partners ?? [];
const mapped = reader.filter(domain => partners(domain).length);
const records = mapped.flatMap(domain => partners(domain).map(partner => ({ domain, partner })));
const pairs = records.flatMap(({ domain, partner }) =>
  (partner.editions ?? []).map(edition => ({ domain, partner, edition })));
const enabled = mapped.filter(domain => partners(domain).some(p => p.enabled));
const ongoing = records.filter(r => r.partner.scope === 'ongoing').length;
const hosts = new Set(records.map(r => r.partner.domain));
const enabledHosts = new Set(records.filter(r => r.partner.enabled).map(r => r.partner.domain));
const unchecked = [...hosts].filter(host => !records.some(({ partner }) => partner.domain === host && partner.domainChecked));
const disabled = records.filter(r => !r.partner.enabled).length;
const unpaired = records.filter(r => !r.partner.editions?.length).length;

const lines = [];
const cell = value => String(value).replace(/\s+/gu, ' ').trim().replaceAll('|', '\\|');
function link(label, address) {
  const url = new URL(address);
  assert(['https:', 'http:'].includes(url.protocol), 'Unexpected evidence link ' + address);
  return '[' + label.replace(/[[\]]/g, '\\$&') + '](<' + url.href + '>)';
}
function table(headings, rows) {
  const row = cells => '| ' + cells.map(cell).join(' | ') + ' |';
  lines.push(row(headings), row(headings.map(() => '---')), ...rows.map(row), '');
}

lines.push('# Publisher access and licensed editions', '',
  '[Local edition map](../extension/licensed-editions.json) v' + version + (checked ? ' · Checked ' + checked : '') +
  ' · [Reader starter directory](../extension/sites.js)', '',
  '## Coverage', '',
  `- **${reader.length}** domains checked. **${mapped.length}** have evidence of a foreign-language edition. **${enabled.length}** have at least one enabled destination.`,
  `- **${records.length}** records document **${ongoing}** ongoing arrangements or official editions and **${records.length - ongoing}** individual articles.`,
  `- **${enabledHosts.size}** of **${hosts.size}** destination hosts are enabled for at least one source. Requests are disabled on **${disabled}** records.`,
  `- **${pairs.length}** original and edition pairs are indexed. **${unpaired}** records have no indexed pair.`, '');
table(['Access model', 'Domains', 'With edition evidence', 'With enabled destinations'], models.map(model => {
  const count = list => list.filter(domain => audit[domain].model === model).length;
  return [model, count(reader), count(mapped), count(enabled)];
}));
lines.push('Each starter domain counts separately. Access models are publisher-level hints. Individual stories may differ by region, subscription and free allowance. ' +
  'A dash means the audit found no verified edition for that domain. Further editions may exist.', '',
  'An official edition or syndication agreement does not establish that a specific story was republished in full, ' +
  'is freely readable, or permits copying or translation. Each of those decisions needs separate evidence.', '',
  '## Publisher access', '',
  'The source link in each row opens the evidence reviewed on the date shown. Edition counts include disabled records.', '');
for (const group of new Set(Object.values(categories))) {
  lines.push('### ' + group, '');
  const domains = reader.filter(domain => categories[domain] === group);
  table(['Publisher', 'Access', 'Source checked', 'Edition records', 'Basis and limits'], domains.map(domain => {
    const { model, source, checked, note } = audit[domain];
    assert(models.includes(model) && checked && note, 'Incomplete audit for ' + domain);
    return [domain, model, link(checked, source), partners(domain).length || '—', note];
  }));
}

lines.push('## Edition evidence', '',
  'The scope link opens the publisher announcement, directory or credit. The host check is separate. ' +
  'A disabled record is retained for review. Enabling a destination does not add it to the Reader starter list.', '');
if (unchecked.length) lines.push('Hosts awaiting a separate check include ' + unchecked.sort().join(', ') + '.', '');
table(['Origin', 'Edition and language', 'Scope checked', 'Host check', 'Requests', 'Pairs', 'Evidence and limits'],
  records.map(({ domain, partner: p }) => {
    assert(['article', 'ongoing'].includes(p.scope) && p.verified, 'Invalid scope for ' + p.domain);
    assert(!p.enabled || (p.domainEvidence && p.domainChecked), 'Unchecked enabled host ' + p.domain);
    const scope = p.scope === 'ongoing' ? 'Ongoing' : 'One article';
    const check = p.domainEvidence ? link(p.domainChecked || 'Undated', p.domainEvidence) : 'Unverified';
    return [domain, p.publisher + ' · ' + p.language, link(scope + ' · ' + p.verified, p.evidence),
      p.domain + ' · ' + check, p.enabled ? 'Enabled' : 'Disabled', p.editions?.length ?? 0, p.note];
  }));

if (pairs.length) {
  lines.push('## Indexed articles', '',
    'These links document the article pairs in the local map. Live access and completeness can change.', '');
  table(['Original', 'Edition', 'Source credit', 'Matching evidence'], pairs.map(({ domain, partner, edition: e }) => [
    domain + ' · ' + link(e.headline, e.original), partner.language + ' · ' + link(e.title, e.url), e.credit,
    [e.note, e.authorEvidence && link('Byline source', e.authorEvidence)].filter(Boolean).join(' '),
  ]));
}
lines.push('Regenerate with `node scripts/audit-editions.mjs` after editing the local data. Running the generator does not recheck the sources.', '');
const markdown = lines.join('\n');
if (process.argv.includes('--check')) {
  assert(readFileSync(output, 'utf8') === markdown, 'Run node scripts/audit-editions.mjs to refresh the audit');
} else {
  writeFileSync(output, markdown);
}
