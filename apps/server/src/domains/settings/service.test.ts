import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { ModelService } from '../models/index.js';
import { SettingsService } from './service.js';

let db: DatabaseSync, models: ModelService, settings: SettingsService;
beforeEach(() => {
  db = openDatabase(':memory:');
  models = new ModelService(db);
  settings = new SettingsService(db, { models, requireAgent:()=>{throw Error("unexpected agent")} });
});
afterEach(() => db.close());

describe('settings initialization', () => {
  it('distinguishes missing settings and creates the singleton only after reference validation', () => {
    expect(settings.getOptional()).toBeNull();
    expect(() => settings.get()).toThrow('APP_SETTINGS_MISSING');
    expect(() => settings.ensure({ defaultPresetId: 'missing', defaultApiModelConfigId: null } as never)).toThrow();
    expect(settings.getOptional()).toBeNull();
    expect(() => settings.ensure({ defaultApiModelConfigId: 'missing' })).toThrow('MODEL_CONFIG_NOT_FOUND');
    expect(settings.getOptional()).toBeNull();
    const created = settings.ensure({ defaultApiModelConfigId: null });
    expect(created).toMatchObject({ id: 1, locale: 'zh-CN', coverMosaicDensity: 24,  defaultApiModelConfigId: null });
    expect(settings.get()).toEqual(created);
  });

  it.each(['zh-CN', 'en', 'ja'] as const)('persists %s without resetting it when other settings change or initialization repeats', locale => {
    settings.ensure({ defaultApiModelConfigId: null });
    const saved = settings.update({ locale });
    expect(saved.locale).toBe(locale);
    expect(settings.update({ defaultApiModelConfigId: null })).toMatchObject({ locale, defaultApiModelConfigId: null });
    expect(settings.ensure({ locale: 'zh-CN',  defaultApiModelConfigId: null }))
      .toMatchObject({ locale, defaultApiModelConfigId: null });
    expect(new SettingsService(db, { models, requireAgent:()=>{throw Error("unexpected agent")} }).get().locale).toBe(locale);
  });

  it('returns existing choices unchanged instead of treating ensure as an update', () => {
    settings.ensure({ defaultApiModelConfigId: null });
    const cleared = settings.update({ defaultApiModelConfigId: null });
    expect(settings.ensure({ defaultApiModelConfigId: 'ignored-missing' })).toEqual(cleared);
    expect(settings.getOptional()).toEqual(cleared);
    expect(db.prepare('SELECT count(*) AS count FROM app_settings').get()!.count).toBe(1);
  });
});

describe('cover mosaic density', () => {
  it('persists density independently of language, defaults and repeated initialization', () => {
    settings.ensure({ defaultApiModelConfigId: null });
    for (const coverMosaicDensity of [8, 32, 64]) {
      expect(settings.update({ coverMosaicDensity })).toMatchObject({
        coverMosaicDensity, locale: 'zh-CN',
      });
      expect(new SettingsService(db, { models, requireAgent:()=>{throw Error("unexpected agent")} }).get().coverMosaicDensity).toBe(coverMosaicDensity);
    }
    expect(settings.update({ locale: 'ja', defaultApiModelConfigId: null })).toMatchObject({
      coverMosaicDensity: 64, locale: 'ja',
    });
    expect(settings.ensure({ coverMosaicDensity: 8,  defaultApiModelConfigId: null }))
      .toMatchObject({ coverMosaicDensity: 64, locale: 'ja', defaultApiModelConfigId: null });
  });

  it('accepts an explicit initialization density and rejects invalid values without changing stored settings', () => {
    for (const coverMosaicDensity of [null, '24', 7, 65, 8.5, NaN, Infinity]) {
      expect(() => settings.ensure({ coverMosaicDensity,  defaultApiModelConfigId: null } as never)).toThrow();
      expect(settings.getOptional()).toBeNull();
    }
    const initial = settings.ensure({ coverMosaicDensity: 40,  defaultApiModelConfigId: null });
    expect(initial.coverMosaicDensity).toBe(40);
    for (const coverMosaicDensity of [null, '24', 7, 65, 8.5, NaN, Infinity]) {
      expect(() => settings.update({ coverMosaicDensity } as never)).toThrow();
      expect(settings.get()).toEqual(initial);
    }
    for (const value of [7, 65, 8.5]) {
      expect(() => db.prepare('UPDATE app_settings SET cover_mosaic_density=? WHERE id=1').run(value)).toThrow();
    }
    expect(settings.get()).toEqual(initial);
  });
});

describe('model configurations and application defaults', () => {
  function model(name = 'Local') {
    return models.create({ name, providerId: 'provider', modelId: 'model', credentialRef: 'vault:model' });
  }

  it('persists references rather than credentials and updates only selected fields', () => {
    const value = model();
    expect(Object.keys(value).every(key => !key.includes('_'))).toBe(true);
    expect(models.get(value.id)).toEqual(value);
    expect(models.update(value.id, { name: 'Renamed' })).toMatchObject({
      name: 'Renamed', providerId: 'provider', modelId: 'model', credentialRef: 'vault:model',
    });
    expect(() => models.create({
      name: 'Secret', providerId: 'provider', modelId: 'model', credentialRef: 'vault:model', apiKey: 'not-a-real-key',
    } as never)).toThrow();
    expect(() => models.update(value.id, { credentialRef: ' ' })).toThrow();
    expect(models.get(value.id)!.credentialRef).toBe('vault:model');
    expect(models.list()).toHaveLength(1);
    expect(models.delete(value.id)).toBe(true);
    expect(models.get(value.id)).toBeNull();
    expect(models.delete(value.id)).toBe(false);
  });

  it('checks default references before writing and allows explicitly clearing them', () => {
    settings.ensure({ defaultApiModelConfigId: null });
    const modelId = model().id;
    expect(settings.get()).toMatchObject({ id: 1, defaultApiModelConfigId: null });
    settings.update({ defaultApiModelConfigId: modelId });
    const previous = settings.get();
    expect(Object.keys(previous).every(key => !key.includes('_'))).toBe(true);
    expect(() => settings.update({ defaultApiModelConfigId: 'missing' })).toThrow('MODEL_CONFIG_NOT_FOUND');
    expect(settings.get()).toEqual(previous);
    expect(() => settings.update({ defaultPresetId: 'missing' } as never)).toThrow();
    expect(settings.get()).toEqual(previous);
    expect(() => models.delete(modelId)).toThrow();

    settings.update({ locale: 'en' });
    expect(settings.get().defaultApiModelConfigId).toBe(modelId);
    settings.update({ defaultApiModelConfigId: null });
    expect(models.delete(modelId)).toBe(true);
  });
});
