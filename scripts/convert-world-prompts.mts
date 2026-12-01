import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCard } from '../apps/server/src/modules/worlds/parser.ts';
import { extractWorldArchive } from '../apps/server/src/modules/worlds/archive.ts';
import { prepareWorldSourcePackage, worldImportLimits } from '../apps/server/src/modules/worlds/service.ts';

type Row = Record<string, unknown>;
type SpriteMapping = { characterId: string; oldId: string; id: string; asset: string };

function object(value: unknown, path: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(path + ': expected an object');
  return value as Row;
}

function rows(value: unknown, path: string): Row[] {
  if (!Array.isArray(value)) throw new Error(path + ': expected an array');
  return value.map((row, i) => object(row, path + '[' + i + ']'));
}

function authorId(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(path + ': expected a nonempty ID');
  return value.trim();
}

function renameContent(row: Row, path: string) {
  if ('prompt' in row) throw new Error(path + '.prompt: unexpected in a 0.3 source');
  if ('content' in row) {
    row.prompt = row.content;
    delete row.content;
  }
}

/** Convert a copy; reserve existing resource IDs before allocating any sprite IDs. */
export function convertWorld03(input: unknown) {
  const source = object(input, '$');
  if (source.spec_version !== '0.3') throw new Error('Expected spec_version 0.3');
  const data = structuredClone(object(source.data, '$.data'));
  const resources = 'resources' in data ? rows(data.resources, 'resources') : [];
  const used = new Set(resources.map(r => authorId(r.id, 'resources.id')));
  const mapping: SpriteMapping[] = [];

  for (const character of rows(data.characters, 'characters')) {
    const characterId = authorId(character.id, 'characters.id');
    renameContent(character, 'characters.' + characterId);
    const oldIds = new Set<string>();
    for (const sprite of 'sprites' in character ? rows(character.sprites, 'characters.' + characterId + '.sprites') : []) {
      const oldId = authorId(sprite.id, 'sprites.id');
      if (oldIds.has(oldId) || typeof sprite.asset !== 'string' ||
        Object.keys(sprite).some(key => !['id', 'description', 'asset'].includes(key))) {
        throw new Error('Invalid sprite declaration: ' + characterId + '/' + oldId);
      }
      oldIds.add(oldId);
      const base = characterId + '-' + oldId;
      let id = base;
      for (let suffix = 2; used.has(id); suffix++) id = base + '-' + suffix;
      used.add(id);
      resources.push({ id, type: 'sprite', characterId, asset: sprite.asset, prompt: sprite.description });
      mapping.push({ characterId, oldId, id, asset: sprite.asset });
    }
    delete character.sprites;
  }
  if ('resources' in data || resources.length) data.resources = resources;
  if ('lorebook' in data) {
    for (const entry of rows(object(data.lorebook, 'lorebook').entries, 'lorebook.entries')) {
      renameContent(entry, 'lorebook.entries.' + entry.id);
    }
  }
  return { card: parseCard({ ...source, spec_version: '0.4', data }), mapping };
}

async function run() {
  const [source, destination, ...extra] = process.argv.slice(2);
  if (!source || !destination || extra.length) throw Error('world:convert-04 <旧 JSON 或 ZIP> <新文件>');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const input = resolve(root,source), output = resolve(root,destination);
  const extension = extname(input).toLowerCase();
  if (!['.json','.zip'].includes(extension) || extname(output).toLowerCase() !== extension) throw Error('输入与输出须使用相同的 JSON 或 ZIP 格式');
  const temp = await mkdtemp(join(tmpdir(),'sr-card-04-'));
  try {
    let manifest = input;
    if (extension === '.zip') {
      if ((await stat(input)).size > worldImportLimits.zip) throw Error('World ZIP exceeds size limit');
      const pkg = join(temp,'package');
      await mkdir(pkg);
      await extractWorldArchive(input,pkg);
      manifest = join(pkg,'world.json');
    }
    if ((await stat(manifest)).size > worldImportLimits.json) throw Error('World JSON exceeds size limit');
    const sourceText = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(manifest));
    const { card, mapping } = convertWorld03(JSON.parse(sourceText));
    const json = JSON.stringify(card,null,2)+'\n';
    if (Buffer.byteLength(json) > worldImportLimits.json) throw Error('Converted world JSON exceeds size limit');
    if (extension === '.zip') {
      await writeFile(manifest,json);
      const archive = await prepareWorldSourcePackage(join(temp,'package'));
      try { await copyFile(archive.path,output,constants.COPYFILE_EXCL); } finally { await archive.cleanup(); }
    } else await writeFile(output,json,{flag:'wx'});
    console.log(JSON.stringify({file:basename(output),sprites:mapping},null,2));
  } finally { await rm(temp,{recursive:true,force:true}); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
