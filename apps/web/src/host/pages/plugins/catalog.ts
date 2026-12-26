import type {PluginManifest,PluginSource,PluginTranslations} from '../../client/plugins.js';
import type { AppLocale } from '../../../ui/locale.js';
export type PluginItem = {
  id: string;
  name?: string;
  version?: string;
  description?: string|undefined;
  translations?: PluginTranslations;
  source: PluginSource;
  installationRevision?:string;

  github?:{repository:string;commit:string;version?:string;issue?:string;
    status?:'available'|'anomaly'|'incompatible'|'current'};
  enabled: boolean;
  error?: string;
  manifest?: PluginManifest | null;
};

export function pluginDisplayText(plugin: PluginItem, locale: AppLocale) {
  const translation = plugin.translations?.[locale];
  return {
    name: translation?.name || plugin.manifest?.name || plugin.name || plugin.id,
    description: translation?.description || plugin.manifest?.description,
  };
}
