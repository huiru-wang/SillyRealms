import { lstatSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {readThemeDirectory, type BasicColors} from '@sillyrealms/sdk/theme-directory';
import { z } from 'zod';
import { pluginId, pluginVersion } from '../../shared/plugin-identity.js';

const bundledRoot = fileURLToPath(new URL('../../../../../data/initial/', import.meta.url));
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/);
const filename = z.string().min(1).regex(/^[^/\\:\x00]+$/);
const pluginEntry = z.object({
  id: pluginId, file: filename.endsWith('.zip'), version: pluginVersion,
  official: z.boolean().default(false),
}).strict();
const manifestSchema = z.object({
  defaultPresetId: id,
  defaultReplyAssistPresetId: id.optional(),
  plugins: z.array(pluginEntry).optional(),
  interfaceThemes: z.array(id).optional(),
  presets: z.array(z.object({ id, file: filename.endsWith('.json') }).strict()).min(1),
  worlds: z.array(z.object({ id, name: z.string().trim().min(1).optional(), file: filename.endsWith('.zip') }).strict()),
}).strict();

type Entry = { id: string; file: string };
export type InitialWorld = Entry & { name?: string; readBytes: () => Promise<Uint8Array> };
export type InitialPlugin = z.infer<typeof pluginEntry> & { readBytes: () => Promise<Uint8Array> };
export type InitialData = {
  defaultPresetId: string;
  defaultReplyAssistPresetId?: string;
  basicThemeColors?: BasicColors;
  plugins?: InitialPlugin[];
  presets: (Entry & { document: unknown })[];
  worlds: InitialWorld[];
};

export function resourceError(label: string, cause: unknown): Error {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new Error('INITIAL_DATA_ERROR ' + label + ': ' + reason, { cause });
}

function checkedFile(directory: string, file: string): string {
  if (!lstatSync(directory).isDirectory()) throw new Error('expected a directory');
  const path = join(directory, file);
  if (!lstatSync(path).isFile()) throw new Error('expected a regular file');
  return path;
}

export function loadInitialData(root = bundledRoot): InitialData {
  try {
    const manifestPath = checkedFile(root, 'manifest.json');
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
    if (!manifest.presets.some(preset => preset.id === manifest.defaultPresetId)) {
      throw new Error('unknown defaultPresetId ' + manifest.defaultPresetId);
    }

    if (manifest.defaultReplyAssistPresetId && !manifest.presets.some(preset => preset.id === manifest.defaultReplyAssistPresetId)) {
      throw new Error('unknown defaultReplyAssistPresetId ' + manifest.defaultReplyAssistPresetId);
    }

    function loadEntries<E extends Entry, T>(group: string, entries: readonly E[], load: (entry: E, path: string) => T): T[] {
      const seen = new Set<string>();
      const directory = join(root, group);
      return entries.map(entry => {
        try {
          if (seen.has(entry.id)) throw new Error('duplicate ID');
          seen.add(entry.id);
          return load(entry, checkedFile(directory, entry.file));
        } catch (error) {
          throw resourceError(group + '/' + entry.file + ' (' + entry.id + ')', error);
        }
      });
    }

    const basicThemeColors:BasicColors={};
    for(const id of manifest.interfaceThemes??[]){
      const dir=join(root,'interface-themes',id);
      const theme=readThemeDirectory({manifest:JSON.parse(readFileSync(checkedFile(dir,'manifest.json'),'utf8')),
        css:readFileSync(checkedFile(dir,'theme.css'),'utf8')});
      if(theme.id!==id)throw Error('Invalid basic theme '+id);
      const {definition}=theme;
      basicThemeColors[definition.baseMode]=definition.colors;
    }
    return {
      basicThemeColors,
      plugins: loadEntries('plugins', manifest.plugins ?? [], entry => ({
        ...entry, readBytes: async () => readFile(checkedFile(join(root, 'plugins'), entry.file)),
      })),
      defaultReplyAssistPresetId: manifest.defaultReplyAssistPresetId,
      defaultPresetId: manifest.defaultPresetId,
      presets: loadEntries('presets', manifest.presets, (entry, path) => ({
        ...entry, document: JSON.parse(readFileSync(path, 'utf8')) as unknown,
      })),
      worlds: loadEntries('worlds', manifest.worlds, entry => ({
        ...entry, readBytes: async () => readFile(checkedFile(join(root, 'worlds'), entry.file)),
      })),
    };
  } catch (error) {
    throw resourceError('manifest.json', error);
  }
}
