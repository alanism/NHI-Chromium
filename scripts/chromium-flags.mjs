import { isAbsolute } from 'node:path';

const load = '--load-extension=';
function unsupported(reason) {
  throw new Error(`${reason} Leave chromium-flags.conf unchanged and install with --manual.`);
}

function checkPath(path) {
  if (!isAbsolute(path) || /[\s,"'\\\x00-\x1f\x7f]/u.test(path)) {
    unsupported('Automatic loading requires absolute extension paths without spaces, quotes, escapes or commas.');
  }
}

// The Arch launcher splits arguments with xargs. Edit only a single unquoted
// list on its own line, without interpreting the rest of the user's flags.
function inspect(source, extensionPath, installing = false) {
  checkPath(extensionPath);
  if (/\0|\r(?!\n)/.test(source)) unsupported('Unsupported Chromium flags file encoding.');
  const lines = source.split(/(?<=\n)/);
  let entry;
  for (const [index, line] of lines.entries()) {
    if (/^\s*#/.test(line)) continue;
    const plain = line.replace(/["'\\]/g, '');
    if (installing && /(?:^|\s)--disable-extensions(?:-except)?(?=[=\s]|$)/.test(plain)) {
      unsupported('Chromium startup flags restrict extension loading.');
    }
    const switches = plain.match(/(?:^|\s)--load-extension(?=[=\s]|$)/g);
    if (!switches) continue;
    if (entry || switches.length > 1) unsupported('Multiple --load-extension switches are ambiguous.');
    const match = /^([ \t]*)--load-extension=([^\s]+)((?:[ \t]+(?:#[^\r\n]*)?)?(?:\r?\n)?)$/.exec(line);
    if (!match) unsupported('Expected --load-extension=/path,/other on its own line.');
    const [, indent, value, tail] = match;
    const paths = value.split(',');
    paths.forEach(checkPath);
    entry = { index, indent, paths, tail };
  }
  return { lines, entry };
}

export function hasExtension(source, extensionPath) {
  const { entry } = inspect(source, extensionPath);
  return entry?.paths.includes(extensionPath) ?? false;
}

export function editFlags(source, extensionPath, enabled) {
  const { lines, entry } = inspect(source, extensionPath, enabled);
  if (!entry) {
    // Prepending makes removal lossless even when the last line has no newline.
    const newline = source.match(/\r?\n/)?.[0] ?? '\n';
    return enabled ? load + extensionPath + newline + source : source;
  }
  const { index, indent, paths, tail } = entry;
  if (paths.includes(extensionPath) === enabled) return source;
  const next = enabled ? [...paths, extensionPath] : paths.filter(path => path !== extensionPath);
  if (next.length) lines[index] = indent + load + next.join(',') + tail;
  else lines[index] = tail.includes('#') ? indent + tail.trimStart() : '';
  return lines.join('');
}
