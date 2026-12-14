import type {PresetReader} from '../presets/index.js';
import {pluginUI} from '../../shared/stage-ui.js';
import {parseSRAssetUri} from '@sillyrealms/sdk/assets';
import type { SRPluginManifest, SRPluginTranslation } from '@sillyrealms/plugin-sdk';
import { SUPPORTED_LOCALES, type AppLocale } from '@sillyrealms/sdk/locale';
import host from '../../../package.json' with { type: 'json' };
import { compareReleaseVersion, isReleaseVersion } from '@sillyrealms/sdk/release-version';
import { pluginComponents } from '../../../../../packages/sr-ui-compiler/src/modules.js';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { pluginId, pluginVersion } from '../../shared/plugin-identity.js';

const pathSchema = z.string().regex(/^(?:[\w-]+\/)*[\w.-]+$/);
const manifestSchema = z
  .object({
    specVersion: z.literal(4),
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
    presets: z.array(z.object({
      id: z.string().trim().min(1),
      path: pathSchema,
    }).strict()).optional(),
    ui: pluginUI.optional(),
  }).strict().superRefine((manifest, ctx) => {
    const ids = new Set<string>();
    manifest.presets?.forEach(({id}, index) => {
      if (ids.has(id)) ctx.addIssue({code:'custom', path:['presets', index, 'id'], message:'Duplicate preset ID'});
      ids.add(id);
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

export type ParsePreset = PresetReader['parseDocument'];

export function readPlugin(root: string, id: string, parsePreset: ParsePreset) {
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
  const manifest = manifestSchema.parse(JSON.parse(read('manifest.json'))) satisfies SRPluginManifest;
  if (id !== manifest.id) throw Error('插件 ID 无效');
  const entries = (manifest.ui?.components ?? []).map(({id,path}) => ({id,path:parseSRAssetUri(path,'components')}));
  if (
    !entries.length &&
    !manifest.ui?.settings && !manifest.ui?.message_rules?.length && !manifest.presets?.length
  )
    throw Error('插件缺少入口');
  if (id === 'sillyrealms/stage-components') throw Error('内置舞台组件包 ID 已保留');
  // The host release and the manifest protocol have independent versions.
  if (manifest.minHostVersion && compareReleaseVersion(manifest.minHostVersion, host.version) > 0)
    throw Error('插件需要更高版本的宿主');
  const components = pluginComponents(
    entries,
    read,
  );
  let setting;
  try {
    setting = pluginComponents(manifest.ui?.settings ? [{id: 'Setting', path: parseSRAssetUri(manifest.ui.settings, 'components')}] : [], read);
  } catch (reason) {
    throw new Error('ui.settings: ' + String(reason), {cause:reason});
  }
  const presets = (manifest.presets ?? []).map(({id, path}) => {
    try {
      return {id, document: parsePreset(JSON.parse(read(path)))};
    } catch (error) {
      throw Error(path + ': ' + String(error), {cause: error});
    }
  });
  // The catalog is optional at runtime. Cache only within this loaded package instance.
  let translations: Translations | undefined;
  function getTranslations() {
    if (!manifest.locales) return undefined;
    return translations ??= readTranslations(id, manifest.locales, read);
  }
  return { manifest, components, setting, presets, getTranslations };
}
export type PluginPackage = ReturnType<typeof readPlugin>;
