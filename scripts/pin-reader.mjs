// Seed the NHI toolbar once, between browser sessions. Respect later unpins.
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';

const [profile] = process.argv.slice(2);
const extension = 'hmepfaiekicdokaaipajikklkaepjelc';
const stat = file => lstatSync(file, {throwIfNoEntry:false});
function seed() {
  if (!profile || !isAbsolute(profile) || !stat(profile)?.isDirectory()) return;
  const config = process.env.XDG_CONFIG_HOME || join(homedir(),'.config');
  for (const other of ['chromium','google-chrome']) {
    const dir = join(config,other);
    if (stat(dir) && realpathSync(dir) === realpathSync(profile)) return;
  }
  const marker = join(profile, '.nhi-reader-toolbar');
  const lock = join(profile, 'SingletonLock');
  if (stat(lock) || stat(marker)) return;
  const dir = join(profile,'Default');
  if (!stat(dir)) mkdirSync(dir,{mode:0o700});
  if (!stat(dir).isDirectory()) return;
  const file = join(dir,'Preferences');
  const original = stat(file);
  if (original && !original.isFile()) return;
  const prefs = original ? JSON.parse(readFileSync(file, 'utf8'), (key, value, ctx) =>
    typeof value === 'number' && ctx?.source && JSON.rawJSON ? JSON.rawJSON(ctx.source) : value) : {};
  const extensions = prefs.extensions ??= {};
  const pinned = extensions.pinned_extensions ??= [];
  if (!Array.isArray(pinned)) return;
  if (!pinned.includes(extension)) {
    pinned.push(extension);
    const tmp = file + '.nhi-' + process.pid;
    writeFileSync(tmp, JSON.stringify(prefs), {mode:0o600, flag:'wx'});
    try {
      const now = stat(file);
      if (stat(lock) || original?.ino !== now?.ino || original?.mtimeMs !== now?.mtimeMs) return;
      renameSync(tmp, file);
    } finally {
      if (stat(tmp)) unlinkSync(tmp);
    }
  }
  writeFileSync(marker, '', {mode:0o600, flag:'wx'});
}
try { seed(); }
catch { console.warn('Toolbar setup skipped. Pin NHI Reader from the Extensions menu.'); }
