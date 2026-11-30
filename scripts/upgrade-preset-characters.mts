import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { DATABASE_APPLICATION_ID, DATABASE_VERSION } from '../apps/server/src/infrastructure/database/connection.js';
import { parsePromptTemplate } from '../apps/server/src/lib/prompt-template.js';
import { presetDocumentSchema, systemVariableNames, replyVariableNames, type PresetDocument, type PresetNode } from '../apps/server/src/modules/presets/schema.js';

const readJson = (file: string | URL) => JSON.parse(readFileSync(file, 'utf8'));
const previous: Record<PresetDocument['type'], PresetNode[]> = readJson(new URL('./fixtures/preset-v1-character-nodes.json', import.meta.url));
const v2: Record<PresetDocument['type'], PresetNode[]> = readJson(new URL('./fixtures/preset-v2-upgrade-nodes.json', import.meta.url));
const current = Object.fromEntries(['标准叙事', '标准帮答'].map(name => {
  const doc = presetDocumentSchema.parse(readJson(new URL('../data/initial/presets/' + name + '.json', import.meta.url)));
  return [doc.type, doc.config.nodes];
})) as Record<PresetDocument['type'], PresetNode[]>;

// These released prompts predate the move of output protocols into the editable nodes.
const previousProtocolPrompts = new Map([
  ['main', 'e62133af3d351744aa157d6bd485822d860f1a7ea3b1715bc71ec8a956013324'],
  ['stateUpdate', '1a2c85def01848ab60cd5de5f4d433dceecb08dccb8740831d05f2a1b7e9b781'],
  ['characterSprite', '4e98b0b413834c2604f08518bc0dacd97b75852fee68b11032c14f1dcf7da37f'],
]);

export function upgradeDocument(raw: unknown, replacement?: unknown): PresetDocument {
  const source = structuredClone(raw) as PresetDocument;
  const version = Number(source?.config?.schemaVersion);
  if (version === 3) return presetDocumentSchema.parse(source);
  if (![1, 2].includes(version) || !Object.hasOwn(previous, source.type) || !Array.isArray(source.config.nodes)) throw new Error('预设类型、版本或节点列表无效');
  if (replacement !== undefined) {
    const doc = presetDocumentSchema.parse(replacement);
    if (doc.type !== source.type || doc.name !== source.name || doc.description !== (source.description ?? null))
      throw new Error('替换文档须保留原 type、name 和 description');
    return doc;
  }
  const names: readonly string[] = source.type === 'narrative' ? systemVariableNames : replyVariableNames;
  const oldNames = ['history.messages', 'history.summary', 'world.lore', ...(source.type === 'narrative' ? ['input.text'] : [])];
  const problems: string[] = [];
  const originalPositions = new Map(source.config.nodes.map((node, index) => [node, index]));
  if (version === 1) applyCharacterUpgrade(source, [...names, ...oldNames], problems);
  source.config.nodes.forEach(node => {
    const index = originalPositions.get(node)!;
    const old = v2[source.type].find(item => item.id === node.id);
    const target = current[source.type].find(item => item.id === node.id);
    if (old && target && ['chatHistory', 'worldInfo'].includes(node.id) && node.prompt === old.prompt) {
      node.prompt = target.prompt;
    }
    if (node.id === 'chatHistory' && node.name === old?.name && target) node.name = target.name;
    const original = node.prompt;
    const edits: {start: number; end: number}[] = [];
    try {
      parsePromptTemplate(original, [...names, ...oldNames], 'preset', (name, start, end) => {
        if (name === 'input.text') edits.push({ start, end });
        else if (oldNames.includes(name)) problems.push('nodes[' + index + '] ' + node.id +
          ' — 需要人工确认 {{' + name + '}} 的输出格式或摘要位置。\n' + JSON.stringify(node));
      });
      for (const { start, end } of edits.reverse()) {
        node.prompt = node.prompt.slice(0, start) + '{{user.input}}' + node.prompt.slice(end);
      }
    } catch (error) { problems.push('nodes[' + index + '] ' + node.id + ': ' + String(error) + '\n' + JSON.stringify(node)); }
  });
  if (problems.length) throw new Error(problems.join('\n'));
  return presetDocumentSchema.parse({ ...source, config: { ...source.config, schemaVersion: 3 } });
}

function applyCharacterUpgrade(source: PresetDocument, names: readonly string[], problems: string[]) {
  if (source.config.nodes.filter(node => node.id === 'personaInfo').length !== 1) problems.push('v1 需要一个用户信息节点，请确认原文并提供替换文档');
  const nodes: PresetNode[] = [];
  source.config.nodes.forEach((node, index) => {
    const legacy = previous[source.type].find(item => item.id === node.id);
    const report = (message: string) => problems.push('nodes[' + index + '] ' + node.id + ' — ' + message + '\n' + JSON.stringify(node));
    if (node.id === 'personaInfo') {
      if (!isDeepStrictEqual(legacy, node)) report('用户信息节点已自定义，请提供 v3 替换文档');
      return;
    }
    if (node.id === 'characterInfo' && (!node.enabled || node.prompt !== legacy?.prompt)) {
      report('角色信息已禁用或改写，请确认合并后的角色资料');
    }
    const target = v2[source.type].find(item => item.id === node.id);
    const oldProtocol = source.type === 'narrative' && previousProtocolPrompts.has(node.id) &&
      createHash('sha256').update(node.prompt).digest('hex') === previousProtocolPrompts.get(node.id);
    if (target && (node.prompt === legacy?.prompt || oldProtocol)) node.prompt = target.prompt;
    try {
      const obsolete = ['persona.content', 'characters.content', 'characterSprite.catalog', 'characters.sprites.catalog'];
      const segments = parsePromptTemplate(node.prompt, [...names, ...obsolete]);
      for (const segment of segments) {
        if (segment.type === 'variable' && obsolete.includes(segment.name)) report('需要改写 {{' + segment.name + '}}');
      }
      if (node.id === 'main' && !segments.some(part => part.type === 'variable' && part.name === 'user.id'))
        report('主提示已自定义，请确认用户身份后提供替换文档');
    }
    catch (error) { report(String(error)); }
    nodes.push(node);
  });
  source.config.nodes = nodes;
}

type Replacements = Record<string, { revision: number; document: unknown }>;
export async function upgradeDatabase(path: string, backupPath?: string, replacements: Replacements = {}) {
  // Open read-only first so an incorrect path can never create a new workspace.
  const reader = new DatabaseSync(path, { readOnly: true });
  let db = reader;
  let locked = false;
  try {
    if (reader.prepare('PRAGMA application_id').get()?.application_id !== DATABASE_APPLICATION_ID ||
        reader.prepare('PRAGMA user_version').get()?.user_version !== DATABASE_VERSION) throw new Error('需要 SillyRealms v' + DATABASE_VERSION + ' 数据库');
    if (backupPath) {
      db = new DatabaseSync(path);
      db.exec('BEGIN IMMEDIATE');
      locked = true;
    }
    const changed: {id: string; revision: number; config: PresetDocument['config']}[] = [];
    const errors: string[] = [];
    const unused = new Set(Object.keys(replacements));
    for (const row of db.prepare('SELECT id,type,name,description,revision,config_json FROM presets ORDER BY id').all()) {
      const id = String(row.id), revision = Number(row.revision);
      try {
        const config = JSON.parse(String(row.config_json));
        const replacement = Object.hasOwn(replacements, id) ? replacements[id] : undefined;
        if (Object.hasOwn(replacements, id)) {
          if (!replacement || !Number.isSafeInteger(replacement.revision) || !Object.hasOwn(replacement, 'document'))
            throw new Error('替换项需要 revision 和 document');
          if (config.schemaVersion !== 3 && replacement.revision !== revision) throw new Error('替换文档 revision 与原件不一致');
        }
        unused.delete(id);
        const doc = upgradeDocument({ type: row.type, name: row.name, description: row.description, config }, replacement?.document);
        if (config.schemaVersion !== 3) changed.push({ id, revision, config: doc.config });
      } catch (error) { errors.push(id + ' (revision ' + revision + '): ' + String(error)); }
    }
    if (unused.size) errors.push('不存在的预设 ID：' + [...unused].join(', '));
    if (errors.length) throw new Error(errors.join('\n'));
    if (backupPath && changed.length) {
      closeSync(openSync(backupPath, 'wx', 0o600));
      try { await backup(reader, backupPath); }
      catch (error) { unlinkSync(backupPath); throw error; }
      const update = db.prepare('UPDATE presets SET config_json=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?');
      for (const item of changed) {
        if (update.run(JSON.stringify(item.config), Date.now(), item.id, item.revision).changes !== 1) throw new Error('预设已变更：' + item.id);
      }
    }
    if (locked) { db.exec('COMMIT'); locked = false; }
    return changed.map(({ id, revision }) => ({ id, revision }));
  } finally {
    if (locked) db.exec('ROLLBACK');
    if (db !== reader) db.close();
    reader.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    db: { type: 'string' }, file: { type: 'string' }, check: { type: 'boolean' }, apply: { type: 'boolean' },
    backup: { type: 'string' }, output: { type: 'string' }, replacements: { type: 'string' }, replacement: { type: 'string' },
  } });
  const root = fileURLToPath(new URL('..', import.meta.url));
  const path = (file: string) => resolve(root, file);
  if (!!values.db === !!values.file || (values.check && (values.apply || values.output))) throw new Error('选择 --file 或 --db，默认只预检');
  if (values.db) {
    if (!!values.apply !== !!values.backup || values.output || values.replacement) throw new Error('写入数据库需要 --apply --backup <新文件>');
    const result = await upgradeDatabase(path(values.db), values.backup && path(values.backup), values.replacements && readJson(path(values.replacements)));
    console.log(JSON.stringify({ mode: values.apply ? 'apply' : 'check', changed: result }, null, 2));
  } else {
    if (values.apply || values.backup || values.replacements) throw new Error('文件转换使用 --output <新文件>，自定义修订使用 --replacement <文档>');
    const doc = upgradeDocument(readJson(path(values.file!)), values.replacement && readJson(path(values.replacement)));
    if (values.output) writeFileSync(path(values.output), JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
    console.log(doc.name + (values.output ? ' 已输出至 ' + values.output : ' 预检通过'));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(String(error)); process.exitCode = 1; });
}
