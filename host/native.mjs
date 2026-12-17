#!/usr/bin/env node
import { startAgents } from './agents.mjs';
import { ask, highlight } from './gpt.mjs';
import { translate } from './translation.mjs';
import { coverage } from './coverage.mjs';
import { decide } from './decision.mjs';
import { providers, providerFor, validKey } from './providers.mjs';
import { openCredentials } from './credentials.mjs';

if (process.argv[2] !== 'chrome-extension://hmepfaiekicdokaaipajikklkaepjelc/') process.exit(1);
process.umask(0o077);
// Each API gets a dedicated credential, even if their key prefixes overlap.
const sessionKeys = new Map();
const saved = await openCredentials(process.env.NHI_PROFILE);
let configuring;
const active = new Map();
const requests = new Map([
  ['ask',ask], ['highlight',highlight], ['translate',translate], ['decide',decide], ['coverage',coverage],
]);
function send(message) {
  const data = Buffer.from(JSON.stringify(message));
  if (data.length > 1024 * 1024) {
    return send({type:'reply',id:message.id,error:'The answer exceeded the native messaging limit.'});
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  process.stdout.write(Buffer.concat([header, data]));
}

let agents, agentError;
try {
  agents = await startAgents(send);
} catch (error) {
  agentError = error.message;
}

function sharedKey(provider, key) {
  return providers.some(({service}) => service !== provider.service &&
    (sessionKeys.get(service) === key || saved.get(service) === key || service.key()?.trim() === key));
}

function apiKey(provider) {
  const {service} = provider;
  const key = sessionKeys.get(service) || saved.get(service) || service.key()?.trim();
  return validKey(provider, key) && !sharedKey(provider, key) ? key : undefined;
}

async function configure(provider, {key, storage = 'session'}) {
  if (typeof key === 'string') key = key.trim();
  if (key !== '' && (!validKey(provider, key) || key.length > 4096 || sharedKey(provider, key))) {
    throw new Error('Enter a valid ' + provider.name + ' API key.');
  }
  if (storage === 'device') {
    if (saved.storage !== 'ready') throw new Error('Encrypted storage is unavailable. Use a session key or restart NHI.');
    await saved.set(provider, key);
    sessionKeys.delete(provider.service);
  } else if (storage === 'session') {
    if (key) sessionKeys.set(provider.service, key);
    else sessionKeys.delete(provider.service);
  } else {
    throw new Error('Choose where to save this key.');
  }
}

function status(provider) {
  const options = providers.map(entry => ({
    id:entry.id, name:entry.name, model:entry.model, configured:!!apiKey(entry),
    sessionKey:sessionKeys.has(entry.service), savedKey:!!saved.get(entry.service),
  }));
  const current = options.find(option => option.id === provider.id);
  return {
    provider:provider.id, providers:options, model:current.model, configured:current.configured,
    sessionKey:current.sessionKey, savedKey:current.savedKey, storage:saved.storage,
    agents:process.env.NHI_AGENTS === '1' && !agentError, agentError
  };
}

async function handle(message) {
  const {type,id} = message ?? {};
  if (type === 'agent-result') return agents?.receive(message);
  if (type === 'cancel') return active.get(id)?.abort();
  if (typeof id !== 'string' || !id.trim() || id.length > 128) {
    return send({type:'reply', id:null, error:'Invalid native request ID.'});
  }
  if (active.has(id)) return;
  let provider;
  try {
    provider = type === 'decide' ? providerFor('openai') : providerFor(message.provider, type);
    if (type === 'configure') {
      // Serialize changes from different panels, including duplicate-key checks.
      const change = (configuring ?? Promise.resolve()).then(() => configure(provider, message));
      const pending = configuring = change.catch(()=>{});
      try { await change; }
      finally { if (configuring === pending) configuring = undefined; }
    } else if (type === 'status' && configuring) {
      await configuring;
    }
    if (type === 'status' || type === 'configure') {
      return send({type:'reply',id,result:status(provider)});
    }
    const run = requests.get(type);
    if (!run) throw new Error('Unknown native request.');
    const controller = new AbortController();
    active.set(id,controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(type === 'decide' ? 900 : 120000)]);
    if (configuring) await configuring;
    const result = await run(message, apiKey(provider), signal);
    send({type:'reply',id,result});
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'Stopped.' :
      error.name === 'TimeoutError' ? 'The model took too long. Try again.' :
      error.message === 'fetch failed' ? 'Could not connect to ' + provider.name + '. Check your network.' : error.message;
    send({type:'reply',id,error:reason});
  } finally {
    active.delete(id);
  }
}

// Chromium native messaging uses a 32-bit little-endian length on Linux x86-64.
// A read may include any number of partial or complete messages.
let buffer = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer,chunk]);
  while (buffer.length >= 4) {
    const length = buffer.readUInt32LE(0);
    if (length > 64 * 1024 * 1024) process.exit(1);
    if (buffer.length < 4 + length) break;
    const message = JSON.parse(buffer.subarray(4,4 + length).toString());
    buffer = buffer.subarray(4 + length);
    void handle(message);
  }
});
function close() {
  for (const task of active.values()) task.abort();
  agents?.close();
  process.exit(0);
}
process.stdin.on('end',close);
process.stdout.on('error',close);
process.once('SIGTERM', close);
