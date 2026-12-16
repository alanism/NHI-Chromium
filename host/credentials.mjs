import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { providers, validKey } from './providers.mjs';

const binary = '/usr/bin/systemd-creds';
const limit = 64 * 1024;

// Use pipes in both directions. Never put a key in command arguments,
// inherit the host's provider environment, or forward diagnostics to Chrome.
function transform(action, name, input) {
  const args = ['--user', '--no-ask-password', '--quiet', '--name=' + name,
    action === 'encrypt' ? '--with-key=auto' : '--refuse-null', action, '-', '-'];
  return new Promise((resolve, reject) => {
    const child = execFile(binary, args, {
      env:{LANG:'C'}, timeout:10000, maxBuffer:limit, encoding:'buffer',
    }, (error, output) => {
      if (error || !output.length) reject(new Error('Credential service failed.'));
      else resolve(output);
    });
    child.stdin.on('error', reject);
    child.stdin.end(input);
  });
}

async function inspect(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function read(dir, path) {
  const folder = await inspect(dir);
  if (!folder) return null;
  if (!folder.isDirectory() || folder.uid !== process.getuid() || folder.mode & 0o077) {
    throw new Error('Unsafe credential folder.');
  }
  const info = await inspect(path);
  if (!info) return null;
  if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.size > limit) {
    throw new Error('Unsafe credential file.');
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return await file.readFile(); }
  finally { await file.close(); }
}

function parse(data) {
  const {version, keys} = JSON.parse(data.toString('utf8'));
  if (version !== 1 || !keys || typeof keys !== 'object' || Array.isArray(keys)) throw new Error();
  const result = new Map();
  for (const [id, key] of Object.entries(keys)) {
    const provider = providers.find(p => p.id === id);
    if (!provider || !validKey(provider, key) || [...result.values()].includes(key)) throw new Error();
    result.set(provider.service, key);
  }
  return result;
}

// One authenticated envelope keeps TPM startup work constant for all four
// providers. Its name binds it to the launcher's user data directory.
export async function openCredentials(profile) {
  const disabled = storage => ({storage, get:() => undefined});
  if (!profile || !isAbsolute(profile)) return disabled('unavailable');
  let dir, path, name, encrypted, keys = new Map();
  try {
    const root = await realpath(profile);
    dir = join(root, 'nhi-credentials');
    path = join(dir, 'keys.cred');
    name = 'org.nhi.chromium.' + createHash('sha256').update(root).digest('hex');
    encrypted = await read(dir, path);
    if (encrypted) {
      const plaintext = await transform('decrypt', name, encrypted);
      try { keys = parse(plaintext); }
      finally { plaintext.fill(0); }
    } else {
      try { await access(binary, constants.X_OK); }
      catch { return disabled('unavailable'); }
    }
  } catch {
    // Leave unreadable keys intact. A temporary key may still be used.
    return disabled('locked');
  }

  async function update(provider, key) {
    const next = new Map(keys);
    if (key) next.set(provider.service, key);
    else if (!next.delete(provider.service)) return;
    let replacement = null;
    if (next.size) {
      const entries = providers.filter(p => next.has(p.service)).map(p => [p.id, next.get(p.service)]);
      const input = Buffer.from(JSON.stringify({version:1, keys:Object.fromEntries(entries)}));
      try {
        replacement = await transform('encrypt', name, input);
        // Do not replace a working credential unless this account can reopen it.
        const check = await transform('decrypt', name, replacement);
        try { if (!check.equals(input)) throw new Error(); }
        finally { check.fill(0); }
      } finally { input.fill(0); }
    }

    await mkdir(dir, {recursive:true, mode:0o700});
    const current = await read(dir, path);
    // Refuse to overwrite credentials replaced by another instance.
    if (encrypted ? !current?.equals(encrypted) : current !== null) throw new Error();
    if (replacement) {
      const temp = join(dir, randomUUID() + '.tmp');
      const file = await open(temp, 'wx', 0o600);
      try {
        try {
          await file.writeFile(replacement);
          await file.sync();
        } finally { await file.close(); }
        await rename(temp, path);
      } catch (error) {
        await unlink(temp).catch(()=>{});
        throw error;
      }
    } else {
      await unlink(path);
    }
    keys = next;
    encrypted = replacement;
  }

  return {
    storage:'ready',
    get:service => keys.get(service),
    async set(provider, key) {
      try { await update(provider, key); }
      catch {
        throw new Error('Could not update encrypted keys. Your previous settings are unchanged. Restart NHI or use a session key.');
      }
    },
  };
}
