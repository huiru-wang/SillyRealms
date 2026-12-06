import type { AppLocale } from '@sillyrealms/sdk/locale';
export type PluginItem = {
  id: string;
  name?: string;
  version?: string;
  description?: string;
  translations?: Partial<Record<AppLocale, {name?: string; description?: string}>>;
  official?: boolean;
  enabled: boolean;
  hooks?: string[];
  hookAuditEnabled?: boolean;
  error?: string;
  ui?: { setting?: string };
};

export function pluginDisplayText(plugin: PluginItem, locale: AppLocale) {
  const translation = plugin.translations?.[locale];
  return {
    name: translation?.name || plugin.name || plugin.id,
    description: translation?.description || plugin.description,
  };
}
