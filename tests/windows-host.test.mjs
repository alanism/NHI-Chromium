import test from 'node:test';
import assert from 'node:assert/strict';
import { windowsLauncher, windowsRegistry } from '../scripts/windows-host.mjs';

const manifest = 'C:\\Users\\Châu Phạm\\AppData\\Local\\NHI Reader\\org.nhi.chromium.json';
const node = 'C:\\Program Files (x86)\\Node & Tools!\\node.exe';
const host = 'C:\\Users\\Châu Phạm\\AppData\\Local\\NHI Reader\\host\\native.mjs';

test('Windows launcher keeps the browser origin, quotes paths and clears inherited access', () => {
  const script = windowsLauncher(node, host);
  assert.ok(script.startsWith('@echo off\r\nsetlocal DisableDelayedExpansion\r\n'));
  assert.ok(script.endsWith('"' + node + '" "%~dp0host\\native.mjs" "%~1"\r\n'));
  assert.doesNotMatch(script, /%[*]|[^\x00-\x7f]|(?<!\r)\n/);
  const lines = script.split('\r\n');
  assert.ok(lines.includes('set "NHI_AGENTS=0"'));
  for (const variable of ['NHI_PROFILE','OPENAI_API_KEY','ANTHROPIC_API_KEY','META_API_KEY','MODEL_API_KEY','DEEPSEEK_API_KEY']) {
    assert.ok(lines.includes('set "' + variable + '="'), variable);
  }
  assert.match(windowsLauncher('D:\\Ứng dụng\\node.exe', host), /chcp 65001 >nul 2>&1/);
});

test('unsupported Windows paths, products and actions cannot invoke the registry', () => {
  const never = () => assert.fail('unexpected command');
  for (const bad of ['relative','\\drive-relative','\\\\share\\path','C:\\foo"bar','C:\\%PATH%','C:\\line\r\nother']) {
    assert.throws(() => windowsLauncher(bad, host), /absolute Windows/);
    assert.throws(() => windowsLauncher(node, bad), /absolute Windows/);
    assert.throws(() => windowsRegistry('chrome', 'install', bad, never), /absolute Windows/);
  }
  assert.throws(() => windowsLauncher(node, 'C:\\unrelated\\native.mjs'), /launcher folder/);
  assert.throws(() => windowsRegistry('other', 'install', manifest, never), /Unsupported/);
  assert.throws(() => windowsRegistry('chrome', 'reset', manifest, never), /Unsupported/);
});

// The injected runner never accesses the machine's registry, even on Windows.
function registry(browser, product, current) {
  const key = 'HKCU\\Software\\' + product + '\\NativeMessagingHosts\\org.nhi.chromium';
  const changes = [];
  function run([command, target, scope, ...args]) {
    assert.equal(target, key);
    assert.equal(scope, '/ve');
    if (command === 'query') {
      if (!args.length) return {status:current ? 0 : 1};
      assert.deepEqual(args, ['/f',manifest,'/d','/e','/t','REG_SZ']);
      return current.toLowerCase() === manifest.toLowerCase()
        ? {status:0, stdout:'    (Default)    REG_SZ    ' + current + '\r\n'}
        : {status:1};
    }
    if (command === 'add') {
      assert.deepEqual(args, ['/t','REG_SZ','/d',manifest]);
      current = manifest;
    } else {
      assert.equal(command, 'delete');
      assert.deepEqual(args, ['/f']);
      current = null;
    }
    changes.push(command);
    return {status:0};
  }
  return {changes, apply:action => windowsRegistry(browser, action, manifest, run)};
}

for (const [browser, product] of [['chromium','Chromium'],['chrome','Google\\Chrome']]) {
  test(browser + ' changes only its per-user default registry value and supports reinstalling', () => {
    const {apply, changes} = registry(browser, product);
    assert.equal(apply('check'), false);
    apply('preflight');
    assert.deepEqual(changes, []);
    apply('install');
    apply('preflight');
    apply('install');
    assert.equal(apply('check'), true);
    apply('uninstall');
    apply('uninstall');
    assert.equal(apply('check'), false);
    apply('install');
    assert.deepEqual(changes, ['add','delete','add']);
    assert.equal(registry(browser, product, manifest.toUpperCase()).apply('check'), true);
  });

  test(browser + ' leaves a different native host registration in place', () => {
    const {apply, changes} = registry(browser, product, manifest + '.other');
    assert.equal(apply('check'), false);
    for (const action of ['preflight','install','uninstall']) assert.throws(() => apply(action), /left unchanged/);
    assert.deepEqual(changes, []);
  });
}

test('registration and execution failures propagate without forcing a write', () => {
  const calls = [];
  assert.throws(() => windowsRegistry('chrome', 'install', manifest, args => {
    calls.push(args[0]);
    assert.ok(!args.includes('/f'));
    return {status:1};
  }), /Could not add/);
  assert.deepEqual(calls, ['query','add']);
  assert.throws(() => windowsRegistry('chrome','uninstall',manifest, ([command]) => {
    assert.equal(command, 'query');
    return {status:0,stdout:'End of search. 0 match(es) found.'};
  }), /left unchanged/);
  assert.throws(() => windowsRegistry('chromium','preflight',manifest, () => ({error:new Error()})), /Could not query/);
});
