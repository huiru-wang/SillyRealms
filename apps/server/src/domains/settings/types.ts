import type { AppLocale } from '@sillyrealms/sdk/locale';

export type SettingsValues = {
  proxyUrl: string | null;
  locale: AppLocale;
  coverMosaicDensity: number;
  defaultAgentId: string | null;
  defaultApiModelConfigId: string | null;
};
export type SettingsDefaults = Omit<SettingsValues, 'defaultAgentId' | 'locale' | 'coverMosaicDensity' | 'proxyUrl'> & { locale?: AppLocale; coverMosaicDensity?: number };
export type SettingsPatch = Partial<SettingsValues>;
export type AppSettings = SettingsValues & {
  id: 1;
  createdAt: number;
  updatedAt: number;
};
