import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@sillyrealms/sdk/locale';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { ModelReader } from '../models/index.js';
import type { PresetReader } from '../presets/index.js';
import { SettingsRepository, type StoredAppSettings } from './repository.js';
import type { AppSettings, SettingsDefaults, SettingsPatch } from './types.js';

export type { AppSettings, SettingsDefaults, SettingsPatch } from './types.js';

export type SettingsReader = Pick<SettingsService, 'get' | 'getOptional'>;

const proxyUrlSchema = z.string().trim().transform(value => value || null).nullable().refine(value => {
  if (value === null) return true;
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value) || !URL.canParse(value)) return false;
  return new URL(value).port !== '0';
}, '请输入不含账号密码的 HTTP 或 HTTPS 代理地址');

const valueSchema = z.object({
  proxyUrl: proxyUrlSchema,
  locale: z.enum(SUPPORTED_LOCALES),
  coverMosaicDensity: z.number().int().min(8).max(64),
  defaultPresetId: z.string().trim().min(1).nullable(),
  defaultApiModelConfigId: z.string().trim().min(1).nullable(),
}).strict();
const defaultsSchema = valueSchema.extend({
  proxyUrl: proxyUrlSchema.default(null),
  locale: valueSchema.shape.locale.default(DEFAULT_LOCALE),
  coverMosaicDensity: valueSchema.shape.coverMosaicDensity.default(24),
});
const patchSchema = valueSchema.partial().refine(value => Object.values(value).some(item => item !== undefined), '应用默认设置更新不能为空');

function toAppSettings(record: StoredAppSettings): AppSettings {
  return {
    id: record.id,
    proxyUrl: record.proxy_url,
    locale: record.locale,
    coverMosaicDensity: record.cover_mosaic_density,
    defaultPresetId: record.default_preset_id,
    defaultApiModelConfigId: record.default_api_model_config_id,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

export class SettingsService {
  readonly #repository: SettingsRepository;
  readonly #services: { presets: PresetReader; models: ModelReader };

  constructor(db: DatabaseSync, services: { presets: PresetReader; models: ModelReader }) {
    this.#services = services;
    this.#repository = new SettingsRepository(db);
  }

  getOptional(): AppSettings | null {
    const record = this.#repository.getOptional();
    return record ? toAppSettings(record) : null;
  }

  ensure(defaults: SettingsDefaults): AppSettings {
    const current = this.getOptional();
    if (current) return current;
    const value = defaultsSchema.parse(defaults);
    if (value.defaultPresetId !== null) this.#services.presets.require(value.defaultPresetId, 'narrative');
    if (value.defaultApiModelConfigId !== null) this.#services.models.require(value.defaultApiModelConfigId, 'text-generation');
    return toAppSettings(this.#repository.ensure(value));
  }

  get(): AppSettings {
    return toAppSettings(this.#repository.get());
  }

  update(input: SettingsPatch): AppSettings {
    const patch = patchSchema.parse(input);
    const current = this.get();
    const locale = patch.locale ?? current.locale;
    const coverMosaicDensity = patch.coverMosaicDensity ?? current.coverMosaicDensity;
    const presetId = patch.defaultPresetId === undefined ? current.defaultPresetId : patch.defaultPresetId;
    const modelId = patch.defaultApiModelConfigId === undefined ? current.defaultApiModelConfigId : patch.defaultApiModelConfigId;
    if (presetId !== null) this.#services.presets.require(presetId, 'narrative');
    if (modelId !== null) this.#services.models.require(modelId, 'text-generation');
    return toAppSettings(this.#repository.update({ proxyUrl: patch.proxyUrl === undefined ? current.proxyUrl : patch.proxyUrl, locale, coverMosaicDensity, defaultPresetId: presetId, defaultApiModelConfigId: modelId }));
  }
}
