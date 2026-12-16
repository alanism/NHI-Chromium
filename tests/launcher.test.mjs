import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const article = `<!doctype html><title>NHI launcher fixture</title>
  <article><h1>Notes from the river</h1>
    <p>${'The spring survey compared the water level at every bridge with last year’s measurements. '.repeat(60)}</p>
    <p><a href="/second">Next report</a></p>
  </article>
  <div class="ad-slot">Advertisement</div>
  <input type="password" value="PRIVATE"><input type="search" id="query" aria-label="Find">
  <button onclick="document.querySelector('footer').textContent = 'Query ' + document.querySelector('#query').value">Go</button>
  <footer>End of the original page</footer>`;

test('headless NHI launcher connects the CLI through the native host to Chromium', { timeout: 30_000 }, async t => {
  assert.ok(existsSync('dist/background.js'), 'Run npm run build first.');
  const dir = await mkdtemp(join(tmpdir(), 'nhi-launch-'));
  const fixture = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.url === '/' ? article : '<title>Second page</title><p>Second report</p>');
  });
  let browser;
  t.after(async () => {
    if (browser?.pid && browser.exitCode === null && !browser.signalCode) {
      const done = once(browser, 'exit');
      browser.kill('SIGTERM');
      const kill = setTimeout(() => {
        try { process.kill(-browser.pid, 'SIGKILL'); } catch { /* Already closed. */ }
      }, 4000);
      await done;
      clearTimeout(kill);
    }
    fixture.close();
    fixture.closeAllConnections();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}/`;
  // Keep the test independent of credentials, browser profiles and running agents.
  const env = {
    HOME: dir, PATH: process.env.PATH, LANG: 'C.UTF-8',
    XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache'),
    NHI_PROFILE: join(dir, 'profile'), NHI_AGENT_DIR: join(dir, 'agents'), NHI_HEADLESS: '1',
    http_proxy: 'http://127.0.0.1:1', https_proxy: 'http://127.0.0.1:1', no_proxy: '127.0.0.1',
  };
  const ctl = async (...args) => {
    const { stdout } = await promisify(execFile)('bin/nhi-ctl', args.map(String), { env, timeout: 5000 });
    return JSON.parse(stdout);
  };
  browser = spawn('bin/nhi-chromium', ['--agents', url], {
    env, detached: true, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  browser.stderr.on('data', chunk => {
    const lines = chunk.toString().split('\n').filter(line => !line.includes('ERROR:dbus/'));
    log = (log + lines.join('\n')).slice(-3000);
  });

  // Browser startup, native messaging and content script registration happen
  // asynchronously. Wait for actual page readiness before changing any state.
  async function ready(pageURL) {
    const deadline = Date.now() + 10_000;
    let reason = 'The agent socket never appeared.';
    while (Date.now() < deadline && browser.exitCode === null && !browser.signalCode) {
      if (existsSync(join(env.NHI_AGENT_DIR, 'agent.sock'))) {
        try {
          const tab = (await ctl('tabs')).find(tab => tab.url === pageURL);
          if (tab) {
            const capture = await ctl('read', tab.id);
            if (capture.text) return { tab, capture };
          }
          reason = 'Waiting for the fixture tab to finish loading.';
        } catch (error) {
          reason = error.message;
        }
      }
      await delay(200);
    }
    assert.fail(`NHI startup failed. ${reason}\n${log}`);
  }

  const { tab, capture } = await ready(url);
  assert.equal(capture.title, 'NHI launcher fixture');
  assert.match(capture.text, /End of the original page/);
  assert.doesNotMatch(capture.text, /Advertisement|PRIVATE/);
  // A login surface stays interactive. Explicit agent commands still work.
  assert.equal((await ctl('scroll', tab.id, 0)).reader, false);
  assert.equal((await ctl('reader', tab.id, 'on')).active, true);
  const scroll = await ctl('scroll', tab.id, 200);
  assert.equal(scroll.reader, true);
  assert.equal(scroll.top, 200);
  const links = await ctl('links', tab.id);
  assert.ok(links.items.some(item => item.url === url + 'second'));
  assert.equal((await ctl('reader', tab.id, 'off')).active, false);
  const { items } = await ctl('controls', tab.id);
  assert.deepEqual(items.map(i => i.name), ['Find', 'Go']);
  await ctl('fill', tab.id, items[0].handle, 'delta');
  await ctl('click', tab.id, items[1].handle);
  assert.match((await ctl('read', tab.id)).text, /Query delta/);
  assert.equal((await ctl('reader', tab.id, 'on')).active, true);
  const next = await ctl('open', url + 'second');
  const second = await ready(url + 'second');
  assert.equal(second.tab.id, next.id);
  assert.equal(second.capture.text, 'Second report');
  assert.equal((await ctl('focus', tab.id)).active, true);
});
