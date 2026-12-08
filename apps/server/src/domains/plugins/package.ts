import {componentEntries,extensionList} from '../../shared/stage-ui.js';
import {parseSRAssetUri} from '@sillyrealms/sdk/assets';
import type { SRPluginTranslation } from '@sillyrealms/plugin-sdk';
import { SUPPORTED_LOCALES, type AppLocale } from '@sillyrealms/sdk/locale';
import host from '../../../package.json' with { type: 'json' };
import { compareReleaseVersion, isReleaseVersion } from '@sillyrealms/sdk/release-version';
import { pluginComponents } from '../../../../../packages/sr-ui-compiler/src/modules.js';
import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parse } from 'acorn';
import { z } from 'zod';
import { pluginId, pluginVersion } from '../../shared/plugin-identity.js';

const pathSchema = z.string().regex(/^(?:[\w-]+\/)*[\w.-]+$/);
const manifestSchema = z
  .object({
    specVersion: z.literal(3),
    id: pluginId,
    version: pluginVersion,
    name: z.string().min(1),
    author: z.string().optional(),
    homepage: z.url().optional(),
    license: z.string().optional(),
    icon: pathSchema.optional(),
    minHostVersion: z.string().refine(isReleaseVersion).optional(),
    locales: z.record(z.string(), z.string()).optional(),
    description: z.string().optional(),
    main: pathSchema.endsWith('.js').optional(),
    runDataVersion: z.number().int().positive().default(1),
    components: componentEntries.optional(),
    ui: z.object({
      setting: z.string().refine(value => {
        try { return parseSRAssetUri(value, 'components').endsWith('.tsx'); }
        catch { return false; }
      }, 'Expected a component TSX URI').optional(),
      stage_extensions: extensionList.optional(),
    }).strict().optional(),
  }).strict().superRefine((manifest, ctx) => {
  const ids = new Set(manifest.components?.map(entry => entry.id));
  manifest.ui?.stage_extensions?.forEach((entry,i) => {
    if (!ids.has(entry.component)) ctx.addIssue({code:'custom',path:['ui','stage_extensions',i,'component'],message:'Component not found'});
  });
});

type Translations = Partial<Record<AppLocale, SRPluginTranslation>>;

function readTranslations(id: string, paths: Record<string, string>, read: (path: string) => string): Translations {
  const translations: Translations = {};
  for (const locale of SUPPORTED_LOCALES) {
    const path = paths[locale];
    if (path === undefined) continue;
    try {
      if (!pathSchema.safeParse(path).success) throw Error('无效的翻译文件路径');
      const data = z.record(z.string(), z.unknown()).parse(JSON.parse(read(path)));
      const translation: SRPluginTranslation = {};
      for (const field of ['name', 'description'] as const) {
        const value = data[field];
        if (typeof value === 'string' && value.trim()) translation[field] = value.trim();
      }
      if (translation.name || translation.description) translations[locale] = translation;
    } catch (error) {
      console.warn('plugin.translation.failed', { id, locale, reason: String(error) });
    }
  }
  return translations;
}

export function readPlugin(root: string, id: string) {
  if (!lstatSync(root).isDirectory()) throw Error('无效的插件目录 ' + root);
  function read(relative: string) {
    let path = root;
    for (const part of [...pluginId.parse(id).split('/'), ...relative.split('/')]) {
      if (!part || part === '..' || part === '.' || part.includes('\\')) throw Error('无效的插件路径');
      path = join(path, part);
      if (lstatSync(path).isSymbolicLink()) throw Error('插件路径包含符号链接');
    }
    if (!lstatSync(path).isFile()) throw Error('插件文件不存在 ' + relative);
    return readFileSync(path, 'utf8');
  }
  const manifest = manifestSchema.parse(JSON.parse(read('manifest.json')));
  if (id !== manifest.id) throw Error('插件 ID 无效');
  const entries = (manifest.components ?? []).map(({id,path}) => ({id,path:parseSRAssetUri(path,'components')}));
  if (
    !manifest.main &&
    !entries.length &&
    !manifest.ui?.setting
  )
    throw Error('插件缺少入口');
  if (id === 'sillyrealms/stage-components') throw Error('内置舞台组件包 ID 已保留');
  // The host release and the manifest protocol have independent versions.
  if (manifest.minHostVersion && compareReleaseVersion(manifest.minHostVersion, host.version) > 0)
    throw Error('插件需要更高版本的宿主');
  const sources: Record<string, string> = Object.create(null);
  function visit(file: string) {
    if (Object.hasOwn(sources, file)) return;
    const source = read(file);
    if (file.endsWith('.json')) {
      const json = JSON.stringify(JSON.parse(source));
      sources[file] = 'export default JSON.parse(' + JSON.stringify(json) + ');';
      return;
    }
    sources[file] = source;
    const ast = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
    const pending: unknown[] = [ast];
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      if ('type' in node && node.type === 'ImportExpression') throw Error('仅支持静态包内模块依赖');
      for (const value of Object.values(node)) if (value && typeof value === 'object') pending.push(value);
    }
    for (const node of ast.body) {
      if (!('source' in node) || !node.source) continue;
      const name = node.source.value;
      if (typeof name !== 'string' || !/^\.\.?\//.test(name) || !(/\.(js|json)$/.test(name)))
        throw Error('非法模块依赖 ' + name);
      if (name.endsWith('.json') && (node.type !== 'ImportDeclaration' || node.specifiers.length !== 1 ||
        node.specifiers[0]?.type !== 'ImportDefaultSpecifier')) throw Error('JSON 文件仅支持默认导入');
      visit(posix.join(posix.dirname(file), name));
    }
  }
  if (manifest.main) visit(manifest.main);
  const components = pluginComponents(
    entries,
    read,
  );
  let setting;
  try {
    setting = pluginComponents(manifest.ui?.setting ? [{id: 'Setting', path: parseSRAssetUri(manifest.ui.setting, 'components')}] : [], read);
  } catch (reason) {
    throw new Error('ui.setting: ' + String(reason), {cause:reason});
  }
  // The catalog is optional at runtime. Cache only within this loaded package instance.
  let translations: Translations | undefined;
  function getTranslations() {
    if (!manifest.locales) return undefined;
    return translations ??= readTranslations(id, manifest.locales, read);
  }
  return { manifest, sources, components, setting, getTranslations };
}
export type PluginPackage = ReturnType<typeof readPlugin>;
