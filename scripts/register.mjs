import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, isAbsolute } from 'node:path';
const [profile, host] = process.argv.slice(2);
if (!profile || !isAbsolute(profile)) throw new Error('Use an absolute profile path.');
const dir = join(profile, 'NativeMessagingHosts');
mkdirSync(dir, {recursive:true,mode:0o700});
const spec = {
  name:'org.nhi.chromium', description:'NHI AI and local browser controls', type:'stdio',
  path: host || fileURLToPath(new URL('../host/native.mjs',import.meta.url)),
  allowed_origins:['chrome-extension://hmepfaiekicdokaaipajikklkaepjelc/']
};
const file = join(dir, spec.name + '.json');
writeFileSync(file + '.' + process.pid, JSON.stringify(spec,null,2), {mode:0o600, flag:'wx'});
renameSync(file + '.' + process.pid, file);
