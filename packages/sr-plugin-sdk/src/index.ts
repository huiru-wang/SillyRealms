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
  /** @deprecated Kept for compatibility with existing manifests. */
  runDataVersion?: number;
  specVersion:3; components?: {id:string;path:string}[];
  ui?: {setting?:string;stage_extensions?: {id:string;slot:'header'|'sidebar'|'floating'|'story.before'|'story.after'|'composer.button';component:string}[]};
};
