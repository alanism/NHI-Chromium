// Linux release build. Never package a developer's existing dist directories.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
const json = file => JSON.parse(readFileSync(file, 'utf8'));

function pack(temp) {
  const tracked = git('ls-tree', '-r', '--name-only', 'HEAD').split('\n');
  const runtime = [
    'AGENTS.md', 'INSTALL.md', 'scripts/install-extension.mjs', 'scripts/windows-host.mjs',
    'scripts/chromium-flags.mjs',
    ...tracked.filter(file => /^host\/[\w-]+\.mjs$|^(?:LICENSE|NOTICE)(?:\.md|\.txt)?$/.test(file)),
  ];
  const inputs = ['package.json', 'package-lock.json', 'scripts/build.mjs', 'extension/manifest.json',
    'extension/UCC-LICENSE.txt', ...runtime];
  const missing = [...inputs, 'host/native.mjs'].filter(file => !tracked.includes(file));
  if (missing.length) throw new Error('Missing release inputs in HEAD. Commit these files first: ' + missing.join(', '));
  if (git('status', '--porcelain')) throw new Error('Commit or set aside local changes before packaging HEAD.');
  const assets = tracked.filter(file =>
    /^extension\/(?:[\w-]+\.(?:js|css|html)|(?:ads|privacy|gpc)\.json|logo\.svg|icons\/\d+\.png)$/.test(file));
  const tar = join(temp, 'source.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', tar, 'HEAD', '--', ...inputs, ...assets]);
  const source = join(temp, 'source');
  mkdirSync(source);
  execFileSync('tar', ['-xf', tar, '-C', source]);
  for (const file of [...inputs, ...assets]) {
    if (!lstatSync(join(source, file)).isFile()) throw new Error('Unexpected non-file in source tree ' + file);
  }
  const {version, dependencies} = json(join(source, 'package.json'));
  if (!/^\d+\.\d+\.\d+$/.test(version) || version !== json(join(source, 'extension/manifest.json')).version) {
    throw new Error('Match the extension and package versions before publishing.');
  }
  const lock = json(join(source, 'package-lock.json'));
  for (const dep of Object.keys(dependencies)) {
    const path = 'node_modules/' + dep;
    if (!lstatSync(path, {throwIfNoEntry:false})?.isDirectory() ||
        json(join(path, 'package.json')).version !== lock.packages[path]?.version) {
      throw new Error('Run npm ci --ignore-scripts before packaging. Missing or outdated dependency ' + dep);
    }
  }
  symlinkSync(resolve('node_modules'), join(source, 'node_modules'), 'dir');
  execFileSync(process.execPath, ['scripts/build.mjs', '--extension', '--plex-only'], {cwd:source, stdio:'inherit'});

  const name = 'NHI-Reader-' + version;
  const archive = name + '.zip';
  const dist = join(source, 'dist-extension');
  const manifest = json(join(dist, 'manifest.json'));
  const bundledFont = /^(?:IBMPlex\w+-\w+|caveat-(?:latin|cyrillic)(?:-ext)?-500-normal)\.woff2$/;
  if (manifest.chrome_url_overrides || manifest.permissions.includes('search') ||
      readdirSync(join(dist, 'fonts')).some(file => !bundledFont.test(file))) {
    throw new Error('Expected the extension build with IBM Plex and Caveat fonts only.');
  }
  const files = [...runtime];
  for (const file of readdirSync(dist, {recursive:true})) {
    if (!lstatSync(join(dist, file)).isDirectory()) files.push('dist-extension/' + file);
  }
  // Pin modification times and entry order. Only list the installable files,
  // excluding the source tree, lockfile, dependency link and build scripts.
  const stamp = Number(git('show', '-s', '--format=%ct', 'HEAD'));
  const root = join(temp, name);
  mkdirSync(root);
  for (const file of files) {
    const src = join(source, file);
    if (!lstatSync(src).isFile()) throw new Error('Unexpected non-file in release: ' + file);
    const dest = join(root, file);
    mkdirSync(dirname(dest), {recursive:true});
    renameSync(src, dest);
    utimesSync(dest, stamp, stamp);
  }
  execFileSync('zip', ['-X', '-q', archive, ...files.sort().map(file => join(name, file))],
    {cwd:temp, env:{PATH:process.env.PATH, TZ:'UTC'}});
  const hash = createHash('sha256').update(readFileSync(join(temp, archive))).digest('hex');
  writeFileSync(join(temp, archive + '.sha256'), hash + '  ' + archive + '\n');
  for (const file of [archive, archive + '.sha256']) renameSync(join(temp, file), join('release', file));
  console.log('Created release/' + archive + ' and ' + archive + '.sha256');
}

mkdirSync('release', {recursive:true});
const temp = mkdtempSync('release/.build-');
try {
  pack(resolve(temp));
} catch (error) {
  console.error('Packaging failed. ' + error.message);
  process.exitCode = 1;
} finally {
  rmSync(temp, {recursive:true, force:true});
}
