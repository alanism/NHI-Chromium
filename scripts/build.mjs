import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, basename, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const {values} = parseArgs({options:{extension:{type:'boolean'}, 'plex-only':{type:'boolean'}}});
const out = values.extension ? 'dist-extension' : 'dist';
const root = process.env.NHI_FONT_DIR || join(homedir(), 'Projects/fonts');
rmSync(out, { recursive: true, force: true });
cpSync('extension', out, { recursive: true });
if (values.extension) {
  // An existing browser keeps its own new tab page and search settings.
  const path = join(out, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  delete manifest.chrome_url_overrides;
  manifest.permissions = manifest.permissions.filter(permission => permission !== 'search');
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
  for (const file of ['start.html', 'start.js', 'start.css', 'logo.svg']) rmSync(join(out, file));
}
mkdirSync(join(out, 'fonts'));
mkdirSync(join(out, 'vendor'));
for (const [src, dest] of [
  ['@mozilla/readability/Readability.js', 'Readability.js'],
  ['@mozilla/readability/LICENSE.md', 'Readability.LICENSE.md'],
  ['dompurify/dist/purify.min.js', 'purify.min.js'],
  ['dompurify/LICENSE', 'DOMPurify.LICENSE'],
  ['@ibm/plex-sans/LICENSE.txt', 'IBM-Plex.LICENSE.txt'],
  ['@fontsource/caveat/LICENSE', 'Caveat.LICENSE.txt'],
]) cpSync('node_modules/' + src, join(out, 'vendor', dest));

// Margin notes have their own on-demand face, independent of the reader font menu.
const hand = 'node_modules/@fontsource/caveat';
const ranges = JSON.parse(readFileSync(join(hand, 'unicode.json'), 'utf8'));
const handwriting = ['cyrillic-ext', 'cyrillic', 'latin-ext', 'latin'].map(subset => {
  const file = 'caveat-' + subset + '-500-normal.woff2';
  cpSync(join(hand, 'files', file), join(out, 'fonts', file));
  return {file, weight:500, style:'normal', unicodeRange:ranges[subset]};
});

const catalogue = [];
for (const kind of ['Sans', 'Serif', 'Mono']) {
  const id = kind.toLowerCase();
  const faces = [];
  for (const [style, weight] of Object.entries({Regular:400, Italic:400, Medium:500, SemiBold:600, Bold:700})) {
    const file = 'IBMPlex' + kind + '-' + style + '.woff2';
    cpSync('node_modules/@ibm/plex-' + id + '/fonts/complete/woff2/' + file, join(out, 'fonts', file));
    faces.push({ file, weight, style: style === 'Italic' ? 'italic' : 'normal' });
  }
  catalogue.push({ id, name:'IBM Plex ' + kind, faces });
}

function* fontFiles(dir) {
  for (const entry of readdirSync(dir, {withFileTypes:true})) {
    if (entry.name.startsWith('.') || entry.name === 'baseline') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* fontFiles(path);
    if (entry.isFile() && /\.(otf|ttf|woff2?)$/i.test(path)) yield path;
  }
}
const locals = new Map();
if (!values['plex-only'] && existsSync(root)) for (const path of fontFiles(root)) {
  const ext = extname(path);
  const bytes = statSync(path).size;
  if (bytes > 12 * 1024 * 1024 || bytes === 0) continue;
  let name = basename(path, ext);
  try {
    const output = execFileSync('fc-scan', ['--format=%{fullname[0]}\\n',path], {encoding:'utf8'}).split('\n')[0];
    if (output) name = output;
  } catch (error) {
    if (error.code !== 'ENOENT') continue;
  }
  name = name.replace(/-/g,' ').replace(/\s+Regular$/, '').trim();
  const id = 'local-' + createHash('sha256').update(name).digest('hex').slice(0, 16);
  // Collections often include a desktop and a web export of the same face.
  if (!locals.has(id) || ext === '.woff2') locals.set(id, {id, name, path, ext});
}
for (const {path, name, id, ext} of [...locals.values()].sort((a,b)=>a.name.localeCompare(b.name))) {
  const file = id + ext;
  cpSync(path, join(out, 'fonts', file));
  catalogue.push({id, name, local:true, faces:[{file, weight:400, style:'normal'}]});
}
writeFileSync(join(out, 'catalogue.js'),
  'export const fonts = ' + JSON.stringify(catalogue,null,2) + ';\n' +
  'export const handwriting = ' + JSON.stringify(handwriting,null,2) + ';\n');
let styles = '';
for (const {id,faces} of catalogue) for (const {file,weight,style} of faces) {
  styles += `@font-face{font-family:"NHI-${id}";src:url("fonts/${file}");font-style:${style};font-weight:${weight};font-display:swap}\n`;
}
writeFileSync(join(out, 'type.css'),styles);
console.log('Built NHI Reader in ' + out + ' with IBM Plex Sans, Serif, Mono, Caveat and ' + locals.size + ' local faces.');
