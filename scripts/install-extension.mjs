// Per-user native host and extension. Never patch a browser's Preferences.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { editFlags, hasExtension } from './chromium-flags.mjs';
import { windowsLauncher, windowsRegistry } from './windows-host.mjs';

const source = fileURLToPath(new URL('../',import.meta.url));
const id = 'hmepfaiekicdokaaipajikklkaepjelc';
const origin = 'chrome-extension://' + id + '/';
const hostName = 'org.nhi.chromium';
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const stat = file => lstatSync(file,{throwIfNoEntry:false});
const json = value => JSON.stringify(value,null,2) + '\n';
const env = process.env;

function locations(browser) {
  const chrome = browser === 'chrome';
  const support = join(homedir(),'Library','Application Support');
  const config = env.XDG_CONFIG_HOME || join(homedir(),'.config');
  const data = win ? env.LOCALAPPDATA : mac ? support : env.XDG_DATA_HOME || join(homedir(),'.local','share');
  if (!data || ![config,data,env.CHROME_CONFIG_HOME || config].every(p=>isAbsolute(p))) {
    throw new Error('Use absolute user configuration and data directories.');
  }
  const home = join(data,'nhi-reader',browser);
  const app = join(home,'app');
  const profile = mac ? join(support, chrome ? 'Google/Chrome' : 'Chromium')
    : join(env.CHROME_CONFIG_HOME || config, chrome ? 'google-chrome' : 'chromium');
  return {
    home, app, extension:join(app,'extension'), flags:join(config,'chromium-flags.conf'),
    manifest:join(win ? app : join(profile,'NativeMessagingHosts'),hostName+'.json'),
    launcher:join(app,win ? 'native.cmd' : 'native'),
  };
}

// The regular browser doesn't inherit the dedicated app's provider keys,
// agent socket, or login shell PATH. Pin Node itself for desktop launches.
const clear = 'NHI_AGENTS NHI_PROFILE OPENAI_API_KEY ANTHROPIC_API_KEY META_API_KEY MODEL_API_KEY DEEPSEEK_API_KEY';
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
function launcherScript(paths) {
  const host = join(paths.app,'host','native.mjs');
  if (win) return windowsLauncher(process.execPath,host);
  return ['#!/bin/sh', 'unset ' + clear, 'export NHI_AGENTS=0',
    ...(mac ? [] : ['export NHI_PROFILE=' + quote(paths.home)]),
    'exec ' + quote(process.execPath) + ' ' + quote(host) + ' "$@"', ''].join('\n');
}

function fileText(file) {
  const info = stat(file);
  if (!info) return;
  if (!info.isFile()) throw new Error('Refusing to replace a link or non-file at ' + file);
  return readFileSync(file,'utf8');
}

function put(file, text) {
  if (text === undefined) return rmSync(file,{force:true});
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp,text,{flag:'wx',mode:stat(file)?.mode ?? 0o600});
    renameSync(temp,file);
  } finally { rmSync(temp,{force:true}); }
}

function flagsSupported(browser) {
  if (browser !== 'chromium' || process.platform !== 'linux') return false;
  const launcher = '/usr/bin/chromium';
  // Only automate a launcher we can confirm reads this per-user file.
  if (!existsSync(launcher) || stat(launcher).size > 1024*1024) return false;
  const text = readFileSync(launcher,'utf8');
  return text.startsWith('#!') && text.includes('chromium-flags.conf') &&
    !/--(?:load-extension|disable-extensions)/.test(env.CHROMIUM_USER_FLAGS || '');
}

function verifyExtension(extension) {
  const m = JSON.parse(fileText(join(extension,'manifest.json')));
  const derived = createHash('sha256').update(Buffer.from(m.key,'base64')).digest('hex')
    .slice(0,32).replace(/./g,n=>String.fromCharCode(97+parseInt(n,16)));
  if (derived !== id || m.chrome_url_overrides || m.permissions.includes('search') ||
      !m.permissions.includes('nativeMessaging') || !existsSync(join(extension,'catalogue.js'))) {
    throw new Error('Expected the regular NHI Reader extension build.');
  }
  return m.version;
}

function handshake(paths) {
  // Never send or print credentials. Status is an offline operation.
  const childEnv = {...env};
  for (const name of clear.split(' ')) delete childEnv[name];
  const child = win
    ? spawn(process.execPath,[join(paths.app,'host','native.mjs'),origin],{env:childEnv,windowsHide:true})
    : spawn(paths.launcher,[origin]);
  return new Promise((resolve,reject)=>{
    const fail = () => finish(new Error('Native host status failed. Rerun the installer with Node.js 22 or newer.'));
    const timer = setTimeout(fail,15000);
    function finish(error,result) {
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    child.on('error',fail);
    child.stdin.on('error',fail);
    child.on('close',fail);
    child.stderr.resume();
    let data = Buffer.alloc(0);
    child.stdout.on('data',chunk=>{
      data = Buffer.concat([data,chunk]);
      if (data.length < 4 || data.length < data.readUInt32LE(0)+4) return;
      try {
        const {id,result} = JSON.parse(data.subarray(4).toString());
        if (id !== 'check' || result.agents !== false || result.providers.length !== 4) return fail();
        finish(null,result.storage);
      } catch { fail(); }
    });
    const message = Buffer.from('{"type":"status","id":"check"}');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(message.length);
    child.stdin.write(Buffer.concat([header,message]));
  });
}

async function check(browser, paths, mode) {
  const version = verifyExtension(paths.extension);
  const spec = JSON.parse(fileText(paths.manifest) || '{}');
  if (spec.name !== hostName || spec.path !== paths.launcher || spec.type !== 'stdio' ||
      JSON.stringify(spec.allowed_origins) !== JSON.stringify([origin]) ||
      !existsSync(paths.launcher) || (win && !windowsRegistry(browser,'check',paths.manifest))) {
    throw new Error('Native host registration is missing or incorrect.');
  }
  if (mode === 'flags' && !hasExtension(fileText(paths.flags) || '',paths.extension)) {
    throw new Error('NHI is missing from chromium-flags.conf. Rerun the installer.');
  }
  const storage = await handshake(paths);
  console.log('NHI Reader ' + version + ' for ' + browser + ' · native host OK · agents off · key storage ' + storage);
  console.log('Extension folder: ' + paths.extension);
  if (mode === 'flags') console.log('Startup configured. Fully quit and reopen Chromium to load changes.');
  else console.log('In chrome://extensions enable Developer mode and choose Load unpacked for this folder, or Reload if already loaded.');
  console.log('Check NHI Reader in the browser and pin it from Extensions. This check verifies the files and helper, not a running browser.');
}

async function run() {
  const {values:options} = parseArgs({options:{
    browser:{type:'string',default:'chromium'}, manual:{type:'boolean'}, 'plex-only':{type:'boolean'},
    check:{type:'boolean'}, uninstall:{type:'boolean'}, help:{type:'boolean'},
  }});
  if (options.help) return console.log('node scripts/install-extension.mjs [--browser=chromium|chrome] [--manual] [--plex-only] [--check | --uninstall]');
  const browser = options.browser;
  if (!['chromium','chrome'].includes(browser) || (options.uninstall && options.check)) throw new Error('Invalid options. Use --help.');
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Use Node.js 22 or newer.');
  const paths = locations(browser);
  const {home,app,extension,flags,manifest,launcher} = paths;
  const marker = '.nhi-reader.json';
  for (const dir of [home,app]) {
    const existing = stat(dir);
    if (existing && !existing.isDirectory()) throw new Error('Unexpected directory or link at ' + dir);
  }
  const installed = stat(app) && JSON.parse(fileText(join(app,marker)) || '{}');
  if (installed && (installed.id !== id || installed.browser !== browser)) throw new Error('Unmanaged folder at ' + app);
  if (options.check) {
    if (!installed) throw new Error('NHI Reader is not installed for ' + browser);
    return check(browser,paths,installed.mode);
  }
  if (options.uninstall && !installed) return console.log('NHI Reader is already uninstalled for ' + browser);
  const previous = fileText(manifest);
  if (previous !== undefined && (!installed || JSON.parse(previous).path !== launcher)) {
    throw new Error('Another native host is registered. Left unchanged: ' + manifest);
  }
  if (win) windowsRegistry(browser,'preflight',manifest);

  const auto = !options.uninstall && !options.manual && flagsSupported(browser);
  const mode = auto ? 'flags' : 'manual';
  const manageFlags = auto || installed?.mode === 'flags';
  const before = manageFlags ? fileText(flags) : undefined;
  const after = manageFlags ? editFlags(before || '',extension,auto) : undefined;
  const changeFlags = manageFlags && after !== (before || '');
  if (options.uninstall) {
    if (changeFlags) put(flags,after);
    if (win) windowsRegistry(browser,'uninstall',manifest);
    else put(manifest,undefined);
    rmSync(app,{recursive:true});
    console.log('Removed NHI Reader for ' + browser + '. Remove any manual copy in chrome://extensions and restart the browser.');
    console.log('The standalone app and saved keys were left in place.');
    return;
  }
  if (existsSync(join(source,'scripts','build.mjs'))) {
    execFileSync(process.execPath,[join(source,'scripts','build.mjs'),'--extension',...(options['plex-only'] ? ['--plex-only'] : [])],{stdio:'inherit'});
  }
  const bundle = join(source,'dist-extension');
  verifyExtension(bundle);
  mkdirSync(home,{recursive:true,mode:0o700});
  const stage = mkdtempSync(join(home,'.install-'));
  const backup = join(home,'.previous-' + randomUUID());
  let moved = false, replaced = false, registered = false, changed = false;
  try {
    cpSync(bundle,join(stage,'extension'),{recursive:true});
    mkdirSync(join(stage,'host'));
    for (const name of readdirSync(join(source,'host')).filter(n=>n.endsWith('.mjs'))) {
      cpSync(join(source,'host',name),join(stage,'host',name));
    }
    writeFileSync(join(stage,'package.json'),json({type:'module'}));
    writeFileSync(join(stage,marker),json({id,browser,mode}));
    writeFileSync(join(stage,win ? 'native.cmd' : 'native'),launcherScript(paths),{mode:0o700});
    const spec = json({name:hostName,description:'NHI Reader AI',type:'stdio',path:launcher,allowed_origins:[origin]});
    if (installed) { renameSync(app,backup); moved = true; }
    renameSync(stage,app);
    replaced = true;
    put(manifest,spec);
    registered = true;
    if (win) windowsRegistry(browser,'install',manifest);
    if (changeFlags) {
      if (fileText(flags) !== before) throw new Error('Chromium flags changed during installation. Try again.');
      if (before !== undefined && !stat(flags+'.pre-nhi')) writeFileSync(flags+'.pre-nhi',before,{flag:'wx',mode:0o600});
      put(flags,after);
      changed = true;
    }
    await check(browser,paths,mode);
  } catch (error) {
    if (changed) put(flags,before);
    if (registered && !win) put(manifest,previous);
    if (registered && win && !installed) windowsRegistry(browser,'uninstall',manifest);
    if (replaced) rmSync(app,{recursive:true});
    if (moved) renameSync(backup,app);
    throw error;
  } finally { rmSync(stage,{recursive:true,force:true}); }
  if (moved) rmSync(backup,{recursive:true});
}

try { await run(); }
catch (error) { console.error('NHI Reader: ' + error.message); process.exitCode = 1; }
