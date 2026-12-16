import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, lstat, mkdir, unlink } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

const commands = new Set(['tabs', 'open', 'focus', 'read', 'reader', 'links', 'controls', 'click', 'fill', 'scroll']);

export function agentSocket() {
  const dir = process.env.NHI_AGENT_DIR || join(
    process.env.XDG_RUNTIME_DIR || join(homedir(), '.local', 'state'), 'nhi-chromium',
  );
  const path = join(dir, 'agent.sock');
  if (!isAbsolute(path) || Buffer.byteLength(path) > 107) {
    throw new Error('Use a short, absolute NHI_AGENT_DIR for the local socket.');
  }
  return path;
}

// An abrupt browser exit can leave the previous socket behind. Never replace a
// live listener or a different kind of file in the user's runtime directory.
async function clearStaleSocket(path) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return;
  if (!stat.isSocket() || stat.uid !== process.getuid()) {
    throw new Error('Unexpected file at the NHI agent socket path.');
  }
  const probe = createConnection(path);
  try {
    await once(probe, 'connect');
    throw new Error('Another NHI agent bridge is already active.');
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error;
    if ((await lstat(path)).ino === stat.ino) await unlink(path);
  } finally {
    probe.destroy();
  }
}

export async function startAgents(send) {
  if (process.env.NHI_AGENTS !== '1') return { receive() {}, close() {} };
  const path = agentSocket();
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
    throw new Error('NHI agent directory must be private, owned by this user and mode 0700.');
  }
  await clearStaleSocket(path);
  const clients = new Map();
  const reply = (client, message) => client.end(JSON.stringify(message) + '\n');
  const server = createServer(client => {
    const id = randomUUID();
    clients.set(id, client);
    client.on('error', () => client.destroy());
    client.on('close', () => clients.delete(id));
    client.setTimeout(15_000, () => client.destroy());
    client.setEncoding('utf8');
    let line = '';
    client.on('data', chunk => {
      line += chunk;
      if (Buffer.byteLength(line) > 65_536) {
        client.pause();
        return reply(client, { error: 'Agent request exceeds 64 KiB.' });
      }
      if (!line.includes('\n')) return;
      client.pause();
      try {
        const { command, args } = JSON.parse(line);
        if (!commands.has(command) || !Array.isArray(args) ||
            args.length > 3 || !args.every(arg => typeof arg === 'string')) {
          throw new Error('Invalid NHI agent command or arguments.');
        }
        send({ type: 'agent', id, command, args });
      } catch (error) {
        reply(client, { error: error.message });
      }
    });
  });
  server.maxConnections = 32;
  server.listen(path);
  await once(server, 'listening');
  try {
    await chmod(path, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    receive({ type, id, result, error }) {
      const client = clients.get(id);
      if (type !== 'agent-result' || !client || client.writableEnded) return;
      reply(client, error ? { error: String(error) } : { result });
    },
    close() {
      for (const client of clients.values()) client.destroy();
      server.close();
    },
  };
}
