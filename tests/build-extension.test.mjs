import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

// Test clean builds without touching the user's running extension or app.
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nhi-build-'));
  t.after(() => rmSync(dir, {recursive:true, force:true, maxRetries:5}));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync('scripts/build.mjs', join(dir, 'scripts/build.mjs'));
  cpSync('extension', join(dir, 'extension'), {recursive:true});
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'junction');
  const fonts = join(dir, 'sample-fonts');
  mkdirSync(fonts);
  copyFileSync('node_modules/@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Regular.woff2',
    join(fonts, 'sample.woff2'));
  const build = (...options) => execFileSync(process.execPath, ['scripts/build.mjs', ...options], {
    cwd:dir, env:{...process.env, HOME:dir, NHI_FONT_DIR:fonts},
  });
  return {dir, build, app:join(dir,'dist'), extension:join(dir,'dist-extension')};
}

test('extension keeps the app identity, supports local fonts and leaves the standalone build intact', t => {
  const {app, extension, build} = workspace(t);
  const read = (out, path) => readFileSync(join(out, path), 'utf8');
  const files = out => readdirSync(join(out, 'fonts')).sort();
  build();
  build('--extension');
  const original = JSON.parse(read(app, 'manifest.json'));
  const manifest = JSON.parse(read(extension, 'manifest.json'));
  assert.equal(original.chrome_url_overrides.newtab, 'start.html');
  assert.ok(original.permissions.includes('search'));
  assert.ok(original.key);
  assert.ok(!('chrome_url_overrides' in manifest));
  assert.ok(!manifest.permissions.includes('search'));
  delete original.chrome_url_overrides;
  original.permissions = original.permissions.filter(p => p !== 'search');
  assert.deepEqual(manifest, original);
  for (const file of ['start.html', 'start.css', 'start.js', 'logo.svg']) {
    assert.ok(existsSync(join(app, file)));
    assert.ok(!existsSync(join(extension, file)));
  }
  assert.equal(files(app).length, 20);
  assert.deepEqual(files(app), files(extension));
  build('--extension', '--plex-only');
  assert.equal(files(app).length, 20);
  build('--plex-only');
  for (const out of [app, extension]) {
    assert.equal(files(out).filter(file => file.startsWith('IBMPlex')).length, 15);
    assert.deepEqual(files(out).filter(file => !file.startsWith('IBMPlex')), [
      'caveat-cyrillic-500-normal.woff2',
      'caveat-cyrillic-ext-500-normal.woff2',
      'caveat-latin-500-normal.woff2',
      'caveat-latin-ext-500-normal.woff2',
    ]);
    assert.match(read(out,'vendor/Caveat.LICENSE.txt'), /SIL Open Font License/);
    assert.doesNotMatch(read(out,'type.css'), /caveat/);
    assert.doesNotMatch(read(out,'catalogue.js') + read(out,'type.css'), /local-/);
  }
});

test('existing Chromium keeps its new tab and the panel explains a missing native helper', {timeout:20000}, async t => {
  const {dir, extension, build} = workspace(t);
  build('--extension', '--plex-only');
  const context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    executablePath:process.env.NHI_CHROMIUM_BIN || '/usr/bin/chromium',
    headless:true, chromiumSandbox:true, ignoreDefaultArgs:['--disable-extensions'],
    env:{PATH:process.env.PATH, HOME:dir, LANG:'C.UTF-8'},
    args:['--ozone-platform=headless', '--disable-gpu', '--disable-background-networking',
      '--no-first-run', '--load-extension=' + extension],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:7000});
    assert.equal(worker.url(), 'chrome-extension://hmepfaiekicdokaaipajikklkaepjelc/background.js');
    const page = context.pages()[0];
    page.setDefaultTimeout(5000);
    await page.goto('chrome://newtab/');
    assert.equal(await page.evaluate(() => location.protocol), 'chrome:');
    await page.goto(new URL('panel.html',worker.url()).href);
    // Exercise the same lazy loader and service worker used by the isolated Reader.
    await page.addScriptTag({url:new URL('fonts.js',worker.url()).href});
    const notes = await page.evaluate(async () => {
      const {fonts} = await import('./catalogue.js');
      const initial = [...document.fonts].some(f => f.family === 'NHI-handwriting');
      await NHIFonts.load('handwriting');
      const subsets = await Promise.all(['Q','Č','Д','Җ'].map(async c => {
        const loaded = await document.fonts.load('500 20px NHI-handwriting', c);
        return loaded.some(face => face.family === 'NHI-handwriting' && face.weight === '500' && face.status === 'loaded');
      }));
      return {initial, selectable:fonts.some(f => f.id === 'handwriting'), subsets};
    });
    assert.deepEqual(notes, {initial:false, selectable:false, subsets:[true,true,true,true]});
    await page.locator('[data-view="settings"]').click();
    await page.waitForFunction(() => document.getElementById('notice').textContent.includes('node scripts/install-extension.mjs'));
  } finally {
    await context.close();
  }
});
