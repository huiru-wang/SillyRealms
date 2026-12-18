import { createHash } from 'node:crypto';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { buffer } from 'node:stream/consumers';

const root = new URL('../', import.meta.url);
const initial = new URL('../../data/initial/', root);
const { ZipFile } = createRequire(new URL('../../apps/server/package.json', root))('yazl');
const files = [
  'manifest.json', 'defaults.json', 'messages.json',
  'licenses/editor-licenses.txt', 'licenses/icon-license.txt',
  'components/ActionSuggestions.tsx', 'components/ComposerPredictions.tsx',
  'components/EditorTools.js', 'components/PromptField.tsx', 'components/Setting.tsx',
  'components/generation.js', 'components/promptParts.tsx',
];
const zip = new ZipFile();
const output = buffer(zip.outputStream);
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--check')) throw Error('Expected --check or no arguments');
for (const file of files.sort()) {
  const path = new URL(file, root);
  if (!(await lstat(path)).isFile()) throw Error('Invalid file ' + file);
  const bytes = await readFile(path);
  if (file.endsWith('.json')) JSON.parse(bytes.toString());
  zip.addBuffer(bytes, file, {mtime: new Date(2000, 0, 1), forceDosTimestamp: true, mode: 0o100644});
}
zip.end();
const {id, version, specVersion, agents} = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
if (id !== 'sillyrealms/action-suggestions' || !/^\d+\.\d+\.\d+$/.test(version) || specVersion !== 4 || agents)
  throw Error('Unexpected plugin manifest');
const file = 'action-suggestions-' + version + '.zip';
const target = new URL('plugins/' + file, initial);
const bytes = await output;
if (args.includes('--check')) {
  const catalog = JSON.parse(await readFile(new URL('manifest.json', initial), 'utf8'));
  const entries = catalog.plugins.filter(item => item.id === id);
  if (entries.length !== 1 || entries[0].version !== version || entries[0].file !== file || entries[0].official !== false)
    throw Error('Initial plugin entry does not match the package');
  if (!bytes.equals(await readFile(target))) throw Error('Rebuild ' + file);
} else {
  await writeFile(target, bytes);
}
console.log(file, createHash('sha256').update(bytes).digest('hex'));
