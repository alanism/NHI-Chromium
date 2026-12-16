import test from 'node:test';
import assert from 'node:assert/strict';
import { editFlags, hasExtension } from '../scripts/chromium-flags.mjs';

const path = '/home/reader/.local/share/nhi-reader/extension';
const flag = '--load-extension=';

function roundTrip(before, expected) {
  assert.equal(hasExtension(before, path), false);
  assert.equal(editFlags(before, path, false), before);
  const added = editFlags(before, path, true);
  assert.equal(added, expected);
  assert.equal(hasExtension(added, path), true);
  assert.equal(editFlags(added, path, true), added);
  assert.equal(editFlags(added, path, false), before);
}

test('Omarchy extensions keep their order, duplicates, whitespace and comments', () => {
  const other = '/usr/share/omarchy/default/chromium/extensions';
  const paths = [other + '/copy-url', other + '/yt-dlp', other + '/whatsapp-slim', other + '/copy-url'];
  const conf = list => [
    '  # ' + flag + path,
    '--ozone-platform=wayland',
    '--enable-features=TouchpadOverscrollHistoryNavigation,OverlayScrollbar',
    '\t' + flag + list.join(',') + '  \t',
    '--no-default-browser-check',
    '',
  ].join('\r\n');
  roundTrip(conf(paths), conf([...paths, path]));
});

test('automatic loading is reversible for empty, commented and unterminated files', () => {
  for (const before of ['', '--foo', '# comment\n', '\r\n # comment\r\n--foo="value with spaces"']) {
    roundTrip(before, flag + path + (before.includes('\r') ? '\r\n' : '\n') + before);
  }
});

test('removal touches only complete path matches and retains later additions', () => {
  const other = path + '-test';
  const before = flag + other + '   # existing';
  roundTrip(before, flag + other + ',' + path + '   # existing');
  const repeated = flag + [path, other, path, '/added-later'].join(',');
  assert.equal(editFlags(repeated, path, true), repeated);
  assert.equal(editFlags(repeated, path, false), flag + other + ',/added-later');
  assert.equal(editFlags('  ' + flag + path + '  # keep\r\n--foo', path, false), '  # keep\r\n--foo');
});

test('ambiguous switches and unsupported paths direct the caller to manual installation', () => {
  for (const source of [
    flag + '/one\n' + flag + '/two', flag + '/one ' + flag + '/two',
    '--foo ' + flag + '/one', flag + '/one --foo', '--load-extension /old', flag,
    '"' + flag + '/one"', flag + '"/quoted"', flag + '/two words',
    flag + '/a,,/b', flag + 'relative', flag + '/broken\0', '--foo\r--bar',
  ]) {
    assert.throws(() => editFlags(source, path, true), /--manual/, source);
    assert.throws(() => hasExtension(source, path), /--manual/, source);
  }
  for (const bad of ['relative', '/path with spaces', '/comma,path', '/quote"', '/line\n--foo', '/escape\\']) {
    assert.throws(() => editFlags('', bad, true), /--manual/, bad);
  }
});

test('restrictive browser switches prevent automatic setup but permit uninstalling', () => {
  for (const blocked of ['--disable-extensions', '--disable-extensions-except=/other']) {
    assert.throws(() => editFlags(blocked, path, true), /--manual/);
    assert.equal(editFlags(flag + path + '\n' + blocked, path, false), blocked);
  }
  const unrelated = '# --disable-extensions\n--disable-extensions-file-access-check';
  roundTrip(unrelated, flag + path + '\n' + unrelated);
});
