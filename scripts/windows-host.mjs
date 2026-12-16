import { spawnSync } from 'node:child_process';
import { win32 } from 'node:path';

function localPath(path) {
  // The browser starts command scripts through cmd.exe. A percent expansion
  // can change a quoted path, and CR/LF or quotation marks can end the command.
  if (typeof path !== 'string' || !/^[a-z]:[\\/][^"\x00-\x1f<>:|?*%]+$/i.test(path)) {
    throw new Error('Use an absolute Windows drive path without quotes, control characters or percent signs.');
  }
  return win32.normalize(path);
}

export function windowsLauncher(nodePath, hostPath) {
  const node = localPath(nodePath);
  const host = localPath(hostPath);
  if (!/\\host\\native\.mjs$/i.test(host)) throw new Error('Expected host\\native.mjs under the launcher folder.');
  // %~dp0 preserves non-ASCII user profile names independently of the cmd
  // code page. Pass the original extension origin for native.mjs to verify.
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    ...(/[^\x00-\x7f]/.test(node) ? ['chcp 65001 >nul 2>&1'] : []),
    'set "NHI_AGENTS=0"',
    'set "NHI_PROFILE="',
    'set "OPENAI_API_KEY="',
    'set "ANTHROPIC_API_KEY="',
    'set "META_API_KEY="',
    'set "MODEL_API_KEY="',
    'set "DEEPSEEK_API_KEY="',
    '"' + node + '" "%~dp0host\\native.mjs" "%~1"',
    '',
  ].join('\r\n');
}

function reg(args) {
  if (process.platform !== 'win32') throw new Error('Windows registration requires Windows.');
  const binary = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  return spawnSync(binary, args, {
    windowsHide:true, timeout:10000, encoding:'utf8', input:'N\r\n',
  });
}

// HKCU\Software is shared by 32-bit and 64-bit Windows programs.
export function windowsRegistry(browser, action, manifest, run = reg) {
  const product = browser === 'chromium' ? 'Chromium' : browser === 'chrome' ? 'Google\\Chrome' : null;
  if (!product || !['check','preflight','install','uninstall'].includes(action)) {
    throw new Error('Unsupported Windows browser or registry action.');
  }
  const key = 'HKCU\\Software\\' + product + '\\NativeMessagingHosts\\org.nhi.chromium';
  const path = localPath(manifest);
  function invoke(command, ...args) {
    const result = run([command, key, '/ve', ...args]);
    if (result.error || (result.status !== 0 && !(command === 'query' && result.status === 1))) {
      throw new Error('Could not ' + command + ' the NHI native host registration for ' + browser + '.');
    }
    return result;
  }
  // Let reg.exe do the exact comparison, independent of the locale and the
  // console code page used to display a Windows username in the path.
  const exists = invoke('query').status === 0;
  const match = exists && invoke('query', '/f', path, '/d', '/e', '/t', 'REG_SZ');
  const ours = exists && match.status === 0 && /\sREG_SZ\s+\S/.test(match.stdout);
  if (action === 'check') return ours;
  if (exists && !ours) throw new Error('Another native host owns ' + key + '. Its registration was left unchanged.');
  if (action === 'install' && !exists) {
    // Query may have failed on permissions. Never force an overwrite, even
    // if another installer creates the value after preflight.
    invoke('add', '/t', 'REG_SZ', '/d', path);
  } else if (action === 'uninstall' && ours) {
    invoke('delete', '/f');
  }
  return true;
}
