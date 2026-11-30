import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { loadInitialData } from '../../infrastructure/initial-data/catalog.js';
import { ModelService } from '../models/service.js';
import { SettingsService } from '../settings/service.js';
import { PresetService, capabilityEnabled, type CreatePresetInput } from './service.js';
import { narrativePreset as preset } from '../../testing/fixtures.js';

let db: DatabaseSync;
let presets: PresetService;
let models: ModelService;
let settings: SettingsService;
beforeEach(() => {
  db = openDatabase(':memory:');
  models = new ModelService(db);
  presets = new PresetService(db, models);
  settings = new SettingsService(db, { presets, models });
  settings.ensure({ defaultPresetId: null, defaultApiModelConfigId: null });
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

describe('typed preset persistence', () => {
  it('owns a fresh default template and preserves a saved default across repeated ensures', () => {
    const template = presets.getDefault();
    expect(template).toMatchObject({
      type: 'narrative', name: '标准叙事',
      config: { schemaVersion: 3, contextStrategy: { maxContextTokens: 65536, maxOutputTokens: 4096 } },
    });
    template.config.nodes[0]!.prompt = 'changed by caller';
    expect(presets.getDefault().config.nodes[0]!.prompt).not.toBe('changed by caller');
    expect(presets.list()).toEqual([]);
    const first = presets.require(presets.ensureBuiltins());
    expect(first.id).toBe('sr-default-preset');
    for (const installed of [first, presets.require(presets.defaultReplyAssistId!)]) {
      for (const config of [installed.config, presets.getDefault(installed.type).config]) {
        expect(config.nodes.find(node => node.id === 'characterInfo')?.prompt).toBe('{{characters}}');
      }
    }
    const changed = presets.update(first.id, { name: 'My saved default' });
    expect(presets.require(presets.ensureBuiltins())).toEqual(changed);
    expect(presets.list()).toHaveLength(1);
  });

  it('removes obsolete input limits from installed assist presets and keeps their bindings', () => {
    presets.ensureBuiltins();
    const id = presets.defaultReplyAssistId!;
    const previous = presets.require(id, 'reply_assist');
    db.prepare("UPDATE presets SET config_json=json_set(config_json, '$.contextStrategy.maxContextTokens', 12000) WHERE id=?").run(id);
    presets.ensureBuiltins();
    const current = presets.require(id, 'reply_assist');
    expect(current).toEqual({ ...previous, revision: previous.revision + 1, updatedAt: current.updatedAt });
    expect(current.config.contextStrategy).not.toHaveProperty('maxContextTokens');
    presets.ensureBuiltins();
    expect(presets.require(id)).toEqual(current);
    expect(presets.toDocument(current).config.contextStrategy).toEqual(current.config.contextStrategy);
    const invalid = { ...current.config, contextStrategy: { ...current.config.contextStrategy, maxContextTokens: 12000 } };
    expect(() => presets.update(id, { config: invalid })).toThrow();
  });

  it('uses the manifest-selected portable document for both its template and its installed record', () => {
    const catalog = loadInitialData();
    const document = presets.toDocument(preset('Another default'));
    catalog.presets.push({ id: 'alternative', file: 'alternative.json', document });
    catalog.defaultPresetId = 'alternative';
    const service = new PresetService(db, models, catalog);
    expect(service.getDefault().name).toBe('Another default');
    expect(service.ensureBuiltins()).toBe('alternative');
    expect(service.require('alternative')).toMatchObject(service.getDefault());
    service.update('alternative', { name: 'Edited' });
    expect(service.getDefault().name).toBe('Another default');
    catalog.presets.find(item => item.id === 'alternative')!.document = {};
    expect(() => new PresetService(db, models, catalog)).toThrow('presets/alternative.json (alternative)');
  });

  it('keeps an existing same-name preset while reserving the fixed default identity', () => {
    const existing = presets.create({ ...preset('标准叙事'), id: 'custom' });
    const seeded = presets.require(presets.ensureBuiltins());
    expect(seeded).toMatchObject({ id: 'sr-default-preset', name: '标准叙事(1)' });
    expect(presets.require(existing.id)).toEqual(existing);
    expect(presets.require(presets.ensureBuiltins())).toEqual(seeded);
    expect(presets.list()).toHaveLength(2);
  });

  it('round-trips the one versioned config and preserves omitted fields on a partial update', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const created = presets.create({ ...preset(), id: 'preset-story' });
    expect(created).toEqual({ ...preset(), apiModelConfigId: null, id: 'preset-story', revision: 1, createdAt: 1000, updatedAt: 1000 });
    const stored = db.prepare('SELECT config_json FROM presets WHERE id=?').get(created.id)!;
    expect(JSON.parse(String(stored.config_json))).toEqual(created.config);
    expect(created).not.toHaveProperty('config_json');
    expect(created.config).not.toHaveProperty('context_strategy');
    clock.mockReturnValue(2000);
    const updated = presets.update(created.id, { name: 'Renamed' })!;
    expect(updated).toMatchObject({ name: 'Renamed', description: 'Narrative preset', createdAt: 1000, updatedAt: 2000 });
    expect(updated.config).toEqual(created.config);
    expect(presets.update(created.id, { description: null })!.description).toBeNull();
    expect(presets.list({ limit: 1 })).toHaveLength(1);
    expect(presets.update('missing', { name: 'Missing' })).toBeNull();
  });

  it('lists the current binding name and keeps narrative model bindings local', () => {
    models.create({id:'m', name:'Writing', providerId:'provider', modelId:'remote', credentialRef:'ref'});
    const local = presets.create({...preset(), apiModelConfigId:'m'});
    const summary = () => presets.listPage().items.find(item => item.id === local.id);
    expect(summary()).toMatchObject({apiModelConfigId:'m', apiModelConfigName:'Writing'});
    models.update('m', {name:'Renamed'});
    expect(summary()?.apiModelConfigName).toBe('Renamed');
    expect(presets.importDocument(presets.toDocument(local)).apiModelConfigId).toBeNull();
    expect(() => presets.update(local.id, {apiModelConfigId:'missing'})).toThrow('MODEL_CONFIG_NOT_FOUND');
    presets.update(local.id, {apiModelConfigId:null});
    expect(summary()).toMatchObject({apiModelConfigId:null, apiModelConfigName:null});
  });

  it('rejects stale saves even when both updates share the same millisecond', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    const first = presets.create(preset());
    const saved = presets.update(first.id, { name: 'First edit' }, first.revision)!;
    expect(saved.revision).toBe(2);
    expect(() => presets.update(first.id, { name: 'Lost edit' }, first.revision)).toThrow('PRESET_REVISION_CONFLICT');
    expect(presets.require(first.id).name).toBe('First edit');
    expect(presets.listPage().items[0]).not.toHaveProperty('config');
  });

  it('preserves unspecified model parameters and permits empty summaries for sliding windows', () => {
    const input = preset();
    delete input.config.modelParameters.temperature;
    input.config.contextStrategy.strategy = 'sliding_window';
    input.config.contextStrategy.summaryPrompt = '';
    const saved = presets.create(input);
    expect(saved.config.modelParameters).not.toHaveProperty('temperature');
    expect(saved.config.contextStrategy.summaryPrompt).toBe('');
    expect(() => presets.update(saved.id, { config: { ...saved.config, contextStrategy: { ...input.config.contextStrategy, strategy: 'rolling_summary' } } })).toThrow();
  });

  it('preserves numeric overrides in storage and portable files, and can clear them', () => {
    const input = preset();
    const parameters = { temperature: 0.735, topP: 0, frequencyPenalty: -2, presencePenalty: 2, thinkingEnabled: false };
    input.config.modelParameters = parameters;
    const saved = presets.create(input);
    expect(presets.require(saved.id).config.modelParameters).toEqual(parameters);
    const document = presets.toDocument(saved);
    expect(document.config.modelParameters).toEqual(parameters);
    expect(presets.importDocument(document).config.modelParameters).toEqual(parameters);
    for (const patch of [{ topP: 1.1 }, { presencePenalty: -3 }, { frequencyPenalty: null }, { topP: '1' }]) {
      expect(() => presets.importDocument({ ...document, config: { ...document.config, modelParameters: { ...document.config.modelParameters, ...patch } } })).toThrow();
    }
    presets.update(saved.id, { config: { ...saved.config, modelParameters: { thinkingEnabled: false } } });
    expect(presets.toDocument(presets.require(saved.id)).config.modelParameters).toEqual({ thinkingEnabled: false });
  });

  it.each(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const)('persists and imports/exports the %s thinking depth', level => {
    const input = preset();
    input.config.modelParameters = { thinkingEnabled: true, thinkingLevel: level };
    const saved = presets.create(input);
    expect(presets.require(saved.id).config.modelParameters).toEqual(input.config.modelParameters);
    const stored = db.prepare('SELECT config_json FROM presets WHERE id=?').get(saved.id)!;
    expect(JSON.parse(String(stored.config_json)).modelParameters).toEqual({ thinkingEnabled: true, thinkingLevel: level });
    const document = presets.toDocument(saved);
    expect(document.config.modelParameters).toEqual({ thinkingEnabled: true, thinkingLevel: level });
    expect(presets.importDocument(document).config.modelParameters).toEqual(input.config.modelParameters);
  });

  it('keeps old presets unspecified and rejects unknown thinking depths', () => {
    const saved = presets.create(preset());
    expect(saved.config.modelParameters).not.toHaveProperty('thinkingLevel');
    const document = presets.toDocument(saved);
    expect(document.config.modelParameters).not.toHaveProperty('thinkingLevel');
    expect(presets.importDocument(document).config.modelParameters).not.toHaveProperty('thinkingLevel');
    for (const value of ['off', 'ultra', '', 3, null]) {
      expect(() => presets.importDocument({
        ...document, config: { ...document.config, modelParameters: { ...document.config.modelParameters, thinkingLevel: value } },
      })).toThrow();
    }
  });

  it('enforces same-type names, rejects unimplemented types and legacy config shells', () => {
    const input = preset();
    const created = presets.create(input);
    expect(() => presets.create(input)).toThrow();
    expect(() => presets.create({ ...preset('Image'), type: 'image' } as never)).toThrow();
    expect(() => presets.create({
      ...preset('Legacy'), config: { schemaVersion: 4, nodes: input.config.nodes },
    } as never)).toThrow();
    expect(() => presets.create({ ...preset('Tagged'), tags: ['invalid'] } as never)).toThrow();
    expect(() => presets.create({ ...preset('Old params'), modelParameters: { temperature: 1 } } as never)).toThrow();
    expect(() => presets.update(created.id, {})).toThrow();
    expect(presets.get(created.id)!.config).toEqual(input.config);
  });

  it('permits custom nodes between required nodes while enforcing flat, ordered system nodes', () => {
    const valid = preset();
    valid.config.nodes.splice(2, 0, {
      id: 'extra', name: 'Extra', kind: 'text', role: 'assistant', enabled: false, prompt: '{{lorebook.entries[*].content}}',
    });
    expect(presets.create(valid).config.nodes[2]?.id).toBe('extra');

    const unordered = preset('Unordered');
    unordered.config.nodes.reverse();
    expect(() => presets.create(unordered)).toThrow(/顺序/);

    const disabled = preset('Disabled');
    disabled.config.nodes[0]!.enabled = false;
    expect(() => presets.create(disabled)).toThrow(/必须启用/);

    const duplicate = preset('Duplicate');
    duplicate.config.nodes.push({ ...duplicate.config.nodes[0]! });
    expect(() => presets.create(duplicate)).toThrow(/不能重复/);

    const nested = preset('Nested');
    Object.assign(nested.config.nodes[0]!, { children: [] });
    expect(() => presets.create(nested)).toThrow();
  });

  it('validates template syntax and accepts repeated references and escaped literals', () => {
    const unknown = preset('Unknown');
    unknown.config.nodes[0]!.prompt = '{{not.allowed}}';
    expect(() => presets.create(unknown)).toThrow(/未知系统变量/);
    for (const variable of ['persona.content', 'persona.prompt', 'characters.content', 'characters.prompts', 'characterSprite.catalog', 'characters.sprites.catalog']) {
      const old = preset('Deprecated ' + variable);
      old.config.nodes[0]!.prompt = '{{' + variable + '}}';
      expect(() => presets.create(old)).toThrow(/未知系统变量|角色路径无效/);
    }
    const current = preset('Current role content');
    current.config.nodes[0]!.prompt = '{{user.id}} / {{characters[*].content}}';
    expect(presets.create(current).config.nodes[0]!.prompt).toBe(current.config.nodes[0]!.prompt);
    const unfinished = preset('Unfinished');
    unfinished.config.nodes[0]!.prompt = '{{world.lore';
    expect(() => presets.create(unfinished)).toThrow(/缺少结束标记/);
    const misplaced = preset('Misplaced');
    misplaced.config.nodes[0]!.prompt = '{{user.input}}';
    expect(presets.create(misplaced).config.nodes).toEqual(misplaced.config.nodes);
    const duplicated = preset('Duplicated');
    duplicated.config.nodes.find(node => node.id === 'chatHistory')!.prompt = '{{context.messages}}{{context.messages}}';
    expect(presets.create(duplicated).config.nodes).toEqual(duplicated.config.nodes);
    const literal = preset('Literal');
    literal.config.nodes[0]!.prompt = '\\{{unknown.literal}}';
    expect(presets.create(literal).name).toBe('Literal');
  });

  it('validates narrative parameters and context budgets before any write', () => {
    for (const configure of [
      (input: ReturnType<typeof preset>) => { input.config.contextStrategy.maxContextTokens = 1; },
      (input: CreatePresetInput) => { input.config.contextStrategy.maxOutputTokens = Number.MAX_SAFE_INTEGER + 1; },
      (input: CreatePresetInput) => { input.config.modelParameters.temperature = 3; },
      (input: CreatePresetInput) => { input.config.contextStrategy.summaryPrompt = ' '; },
    ]) {
      const input = preset();
      configure(input);
      expect(() => presets.create(input)).toThrow();
    }
    expect(presets.list()).toEqual([]);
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

  it('checks both default references before writing and allows explicitly clearing them', () => {
    const presetId = presets.create(preset()).id;
    const modelId = model().id;
    expect(settings.get()).toMatchObject({ id: 1, defaultPresetId: null, defaultApiModelConfigId: null });
    settings.update({ defaultPresetId: presetId, defaultApiModelConfigId: modelId });
    const previous = settings.get();
    expect(Object.keys(previous).every(key => !key.includes('_'))).toBe(true);
    expect(() => settings.update({ defaultPresetId: null, defaultApiModelConfigId: 'missing' })).toThrow('MODEL_CONFIG_NOT_FOUND');
    expect(settings.get()).toEqual(previous);
    expect(() => settings.update({ defaultPresetId: 'missing' })).toThrow('PRESET_NOT_FOUND');
    expect(settings.get()).toEqual(previous);
    expect(() => presets.delete(presetId)).toThrow();
    expect(() => models.delete(modelId)).toThrow();

    settings.update({ defaultPresetId: null });
    expect(settings.get().defaultApiModelConfigId).toBe(modelId);
    expect(presets.delete(presetId)).toBe(true);
    settings.update({ defaultApiModelConfigId: null });
    expect(models.delete(modelId)).toBe(true);
  });
});

describe('declared postprocess prompt resolution', () => {
  it('provides explicit default nodes and variables without hardcoding capabilities into main', () => {
    const config = presets.require(presets.ensureBuiltins()).config;
    const prompts = Object.fromEntries(config.nodes.map(node => [node.id, node.prompt]));
    const facts = config.nodes.find(node => node.id === 'worldState')!;
    expect(facts).toMatchObject({ kind: 'system', enabled: true });
    expect(facts.prompt).toContain('【消息状态】\n{{state.message}}');
    expect(prompts.stateUpdate).not.toContain('{{');
    expect(prompts.actionSuggestions).toContain('优先生成三个');
    expect(prompts.characterSprite).toContain('sprites 中的素材 id');
    expect(config.nodes.filter(node => node.kind === 'postprocess').map(node => node.id))
      .toEqual(['stateUpdate', 'actionSuggestions', 'characterSprite']);
    const main = config.nodes.find(node => node.id === 'main')!.prompt;
    expect(main).toContain('本轮实际构建的能力');
    expect(main).not.toMatch(/state_update|action_suggestions|character_sprite/);
  });

  it('honors disabled and absent nodes without rewriting the preset or injecting defaults', () => {
    const current = presets.require(presets.ensureBuiltins());
    const config = structuredClone(current.config);
    config.nodes = config.nodes.filter(node => node.id !== 'stateUpdate');
    config.nodes.find(node => node.id === 'actionSuggestions')!.enabled = false;
    config.nodes.find(node => node.id === 'characterSprite')!.prompt = 'Custom {{characters[*].sprites[*]}}';
    const stored = presets.update(current.id, { config }, current.revision)!;
    const before = structuredClone(stored);
    expect(capabilityEnabled(stored.config, 'stateUpdate')).toBe(false);
    expect(capabilityEnabled(stored.config, 'actionSuggestions')).toBe(false);
    expect(capabilityEnabled(stored.config, 'characterSprite')).toBe(true);
    expect(presets.require(stored.id)).toEqual(before);
    expect(capabilityEnabled({ nodes: [] }, 'characterSprite')).toBe(false);
  });

  it('rejects legacy variables rather than migrating them and preserves escaped literals', () => {
    const document = presets.toDocument(preset());
    const node = document.config.nodes[0]!;
    node.prompt = '{{ state.entries }}';
    expect(() => presets.importDocument(document)).toThrow('状态变量路径无效');
    node.prompt = String.raw`literal \{{state.entries}} and {{state.message}}`;
    const imported = presets.importDocument(document);
    expect(presets.toDocument(imported).config.nodes[0]!.prompt).toBe(node.prompt);
    node.prompt = '{{state.session[\"人设\"].value.姓名}}';
    expect(presets.toDocument(presets.importDocument(document)).config.nodes[0]!.prompt).toBe(node.prompt);
    node.prompt = '{{state.session.人设..姓名}}';
    expect(() => presets.importDocument(document)).toThrow('状态变量路径无效');
  });

  it.each(['stateUpdate', 'actionSuggestions', 'characterSprite'] as const)('stores a blank %s prompt independently of enablement', id => {
    const config = presets.getDefault().config;
    const node = config.nodes.find(node => node.id === id)!;
    node.prompt = ' \n\t';
    expect(presets.create({ ...preset('Enabled'), config }).config.nodes.find(item => item.id === id)?.prompt).toBe(node.prompt);
    expect(capabilityEnabled(config, id)).toBe(true);
    node.enabled = false;
    expect(presets.create({ ...preset(), config }).config.nodes.find(item => item.id === id)?.prompt).toBe(node.prompt);
    expect(capabilityEnabled(config, id)).toBe(false);
  });

  it.each(['stateUpdate', 'main', 'worldState', 'actionSuggestions', 'characterSprite'])('rejects an unknown state selector in %s on save and import', id => {
    const value = presets.getDefault();
    value.config.nodes.find(node => node.id === id)!.prompt = '{{state.update.message}}';
    expect(() => presets.create(value)).toThrow('状态变量路径无效');
    const document = presets.toDocument(presets.getDefault());
    document.config.nodes.find(node => node.id === id)!.prompt = '{{state.update.message}}';
    expect(() => presets.importDocument(document)).toThrow('状态变量路径无效');
  });

  it.each(['{{user.input}}', '{{context.messages}}', '{{context.messages[0]}}'])('accepts conversational material in all nodes on save and import: %s', prompt => {
    const config = presets.getDefault().config;
    for (const node of config.nodes) node.prompt = prompt;
    const saved = presets.create({ ...preset(), config });
    expect(presets.importDocument(presets.toDocument(saved)).config.nodes).toEqual(saved.config.nodes);
  });

  it('round-trips the configured capability order', () => {
    const config = presets.getDefault().config;
    const character = config.nodes.pop()!;
    config.nodes.splice(config.nodes.findIndex(node => node.id === 'actionSuggestions'), 0, character);
    const saved = presets.create({ ...preset(), config });
    expect(presets.importDocument(presets.toDocument(saved)).config.nodes).toEqual(config.nodes);
  });
});
