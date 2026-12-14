import type {PackageUI} from '../../sr-sdk/src/stage-ui.js';

/** Display text supplied by one manifest locale file. Omitted fields use the manifest defaults. */
export type SRPluginTranslation = { name?: string; description?: string };

export type SRPluginManifest = {
  id: string;
  version: string;
  name: string;
  description?: string;
  author?: string;
  homepage?: string;
  license?: string;
  icon?: string;
  minHostVersion?: string;
  locales?: Record<string, string>;
  specVersion: 4;
  presets?: {id: string; path: string}[];
  ui?: PackageUI & {settings?: string};
};
