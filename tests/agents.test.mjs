import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { agentSocket, startAgents } from '../host/agents.mjs';
import { runAgent } from '../extension/agents.js';

async function cli(...args) {
  const { stdout } = await promisify(execFile)('bin/nhi-ctl', args, { env: { ...process.env } });
  return JSON.parse(stdout);
}

async function withSocket(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nhi-agent-'));
  const oldEnv = process.env;
  process.env = { ...oldEnv, NHI_AGENT_DIR: dir, NHI_AGENTS: '1' };
  t.after(async () => {
    process.env = oldEnv;
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test('agent access is opt-in and refuses insecure directories or preexisting files', async t => {
  const dir = await withSocket(t);
  delete process.env.NHI_AGENTS;
  (await startAgents(() => assert.fail())).close();
  await assert.rejects(cli('tabs'), /Start NHI/);
  process.env.NHI_AGENTS = '1';
  await chmod(dir, 0o755);
  await assert.rejects(startAgents(() => {}), /0700/);
  await chmod(dir, 0o700);
  await writeFile(agentSocket(), 'keep');
  await assert.rejects(startAgents(() => {}), /Unexpected file/);
  assert.equal((await lstat(agentSocket())).size, 4);
});

test('CLI handles concurrent replies, extension errors and rejected commands', async t => {
  await withSocket(t);
  const sent = [];
  const bridge = await startAgents(message => {
    sent.push(message);
    if (sent.length === 2) {
      for (const { id, args } of sent.toReversed()) {
        bridge.receive({ type: 'agent-result', id, result: { text: 'page ' + args[0] } });
      }
    } else if (sent.length > 2) {
      bridge.receive({ type: 'agent-result', id: message.id, error: 'Page unavailable' });
    }
  });
  try {
    assert.equal((await lstat(agentSocket())).mode & 0o777, 0o600);
    await assert.rejects(startAgents(() => {}), /already active/);
    const pages = await Promise.all([cli('read', '1'), cli('read', '2')]);
    assert.deepEqual(pages, [{ text: 'page 1' }, { text: 'page 2' }]);
    assert.equal(sent[0].type, 'agent');
    await assert.rejects(cli('read', '3'), /Page unavailable/);
    await assert.rejects(cli('eval', 'alert()'), /Invalid NHI agent/);
    assert.equal(sent.length, 3);
  } finally {
    bridge.close();
  }
  await assert.rejects(lstat(agentSocket()), { code: 'ENOENT' });
});

test('commands target an explicit normal tab and only use permitted URLs', async t => {
  const tab = { id: 5, url: 'https://example.test/', windowId: 9, active: true, title: 'Web' };
  const calls = [];
  globalThis.chrome = {
    tabs: {
      query: async () => [tab, { ...tab, incognito: true }, { ...tab, url: 'chrome://settings/' }],
      get: async id => { assert.equal(id, tab.id); return tab; },
      update: async (id, opts) => { calls.push([id, opts]); return tab; },
      create: async ({ url }) => ({ ...tab, url }),
      sendMessage: async (...args) => calls.push(args),
    },
    windows: { update: async (...args) => calls.push(args) },
  };
  t.after(() => { delete globalThis.chrome; });
  const run = (command, ...args) => runAgent({ command, args });
  assert.deepEqual(await run('tabs'), [tab]);
  assert.equal((await run('open', 'https://example.test/new')).url, 'https://example.test/new');
  for (const url of ['javascript:alert()', 'file:///tmp/a', 'https://me:pass@example.test/']) {
    await assert.rejects(run('open', url), /HTTP/);
  }
  await run('focus', '5');
  await run('read', '5');
  await run('reader', '5', 'off');
  assert.deepEqual(calls, [
    [5, { active: true }], [9, { focused: true }],
    [5, { type: 'capture' }, { frameId: 0 }], [5, { type: 'reader', enabled: false }, { frameId: 0 }],
  ]);
  await assert.rejects(run('read', '1.2'), /integer/);
  await assert.rejects(run('reader', '5', 'toggle'), /on\|off/);
  tab.incognito = true;
  await assert.rejects(run('read', '5'), /regular web tab/);
});

test('real DOM actions exclude private fields, reject stale handles and use the reader scroller', async t => {
  const browser = await chromium.launch({ executablePath: process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'https://example.test/';
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `
    <input type="search" aria-label="Find" value="SECRET">
    <button onclick="document.title='Done'">Search</button>
    <input type="password"><input type="file"><input autocomplete="one-time-code">
    <input autocomplete="cc-number"><input hidden><textarea readonly>SECRET</textarea>
    <a href="/read">Article</a><a href="javascript:alert()">Unsafe</a>
    <section hidden style="overflow:auto;height:100px"><div style="height:2000px"></div></section>` }));
  await page.goto(url);
  globalThis.chrome = {
    tabs: { get: async id => ({ id, url }) },
    scripting: {
      executeScript: async ({ func, target, args, world }) => {
        assert.deepEqual(target, { tabId: 5 });
        assert.equal(world, 'ISOLATED');
        await page.addScriptTag({ content: `window.agentAction = ${func};` });
        return [{ result: await page.evaluate(a => window.agentAction(...a), args) }];
      },
    },
  };
  t.after(() => { delete globalThis.chrome; });
  const run = (command, ...args) => runAgent({ command, args: ['5', ...args] });
  const controls = await run('controls');
  assert.deepEqual(controls.items.map(i => i.name), ['Find', 'Search']);
  assert.doesNotMatch(JSON.stringify(controls), /SECRET/);
  const [field, button] = controls.items;
  const links = await run('links');
  assert.deepEqual(links.items.map(i => i.url), [url + 'read']);
  await run('fill', field.handle, 'delta');
  assert.equal(await page.locator('input').first().inputValue(), 'delta');
  await run('click', button.handle);
  assert.equal(await page.title(), 'Done');
  await page.evaluate(() => { document.querySelector('input').type = 'password'; });
  await assert.rejects(run('fill', field.handle, 'ignored'), /Stale/);
  await run('controls');
  await assert.rejects(run('click', button.handle), /Stale/);
  await page.evaluate(() => {
    const section = document.querySelector('section');
    section.hidden = false;
    window.NHIReader = { scroller: () => section };
  });
  assert.equal((await run('scroll', '160')).top, 160);
  await assert.rejects(run('controls'), /reader TAB off/);
});
