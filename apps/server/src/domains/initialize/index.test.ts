import { prepareContext, prepareReplyAssistContext, type ContextDependencies } from '../context/index.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import { loadInitialData } from '../../infrastructure/initial-data/catalog.js';
import { createUsecases } from '../../app/usecases.js';
import { createServices, type Services } from '../../app/services.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { promptNode, narrativePreset, worldPublication } from '../../testing/fixtures.js';
import { unzipBytes, worldCardFixture, zipBytes } from '../../testing/world-archive.js';
import { createImportWorld, createInstallInitialWorld } from '../worlds/index.js';
import { createInitialize } from './index.js';

describe('application initialization', () => {
  let database: DatabaseSync, services: Services, dataRoot: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), 'sr-v2-initialize-'));
    database = openDatabase(join(dataRoot, 'database.sqlite'));
    services = createServices(database, dataRoot, memoryCredentials());
  });
  afterEach(() => {
    vi.restoreAllMocks();
    database.close();
    rmSync(dataRoot, { recursive: true, force: true });
  });

  function dependencies() {
    return {
      presets: services.presets, settings: services.settings, worlds: services.worlds,
      initialWorlds: [], installWorld: createInstallInitialWorld(services), transaction: bindTransaction(database),
    };
  }

  function initialize() {
    return createInitialize(dependencies())();
  }

  it('fills initial records on first startup and does not rewrite them on later startups', async () => {
    expect(services.settings.getOptional()).toBeNull();
    expect(services.presets.list()).toEqual([]);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const first = await initialize();
    expect(first.defaultPresetId).toBe('sr-default-preset');
    expect(first.defaultApiModelConfigId).toBeNull();
    expect(first.defaultReplyAssistPresetId).toBe('sr-default-reply-assist-preset');
    expect(services.presets.require(first.defaultReplyAssistPresetId!)).toMatchObject({type:'reply_assist',apiModelConfigId:null});
    const preset = services.presets.require(first.defaultPresetId!);
    expect(preset.config.nodes.length).toBeGreaterThan(0);
    clock.mockReturnValue(2000);
    expect(await initialize()).toEqual(first);
    expect(services.presets.list()).toEqual([preset]);
    expect(services.models.list()).toEqual([]);
  });

  it('rejects a stored built-in with invalid EJS syntax without rewriting it', async () => {
    const settings = await initialize();
    const id = settings.defaultReplyAssistPresetId!;
    const config = services.presets.require(id).config;
    promptNode(config.nodes, 'main').prompt = '<% if ( %>';
    const source = JSON.stringify(config);
    database.prepare('UPDATE presets SET config_json=? WHERE id=?').run(source, id);
    await expect(initialize()).rejects.toThrow('INITIAL_DATA_ERROR');
    expect(database.prepare('SELECT config_json FROM presets WHERE id=?').get(id)?.config_json).toBe(source);
  });

  it('restores a missing built-in preset without replacing custom default selections', async () => {
    await initialize();
    const preset = services.presets.create(narrativePreset('Custom'));
    const model = services.models.create({
      name: 'Chosen', providerId: 'test', modelId: 'test-model', credentialRef: 'test-ref',
    });
    const settings = services.settings.update({ defaultPresetId: preset.id, defaultApiModelConfigId: model.id });
    services.presets.delete('sr-default-preset');
    expect(await initialize()).toEqual(settings);
    const restored = services.presets.require('sr-default-preset');
    expect(restored).toMatchObject(services.presets.getDefault());
    expect(services.presets.require(preset.id)).toEqual(preset);
    expect(services.models.require(model.id)).toEqual(model);
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require(restored.id)).toEqual(restored);
    expect(services.presets.list()).toHaveLength(2);
  });

  it('restores missing initial data while preserving explicitly empty defaults', async () => {
    await initialize();
    const settings = services.settings.update({ defaultPresetId: null, defaultApiModelConfigId: null, defaultReplyAssistPresetId: null });
    services.presets.delete('sr-default-preset');
    expect(await initialize()).toEqual(settings);
    expect(services.presets.list().map(preset => preset.id)).toEqual(['sr-default-preset']);
    expect(services.models.list()).toEqual([]);
  });

  it('does not reset a user-edited built-in preset or its revision and timestamps', async () => {
    await initialize();
    const current = services.presets.require('sr-default-preset');
    const edited = services.presets.update(current.id, {
      name: 'My narrative', description: 'User description',
      config: { ...current.config, modelParameters: { ...current.config.modelParameters, temperature: 0.7 } },
    });
    const settings = services.settings.get();
    vi.spyOn(Date, 'now').mockReturnValue(current.updatedAt + 10_000);
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require(current.id)).toEqual(edited);
    expect(services.presets.list()).toHaveLength(1);
  });

  it('recreates only missing settings when the built-in preset already exists and was edited', async () => {
    await initialize();
    const edited = services.presets.update('sr-default-preset', { name: 'Personalized built-in' });
    database.prepare('DELETE FROM app_settings WHERE id=1').run();
    vi.spyOn(Date, 'now').mockReturnValue(edited!.updatedAt + 10_000);
    const settings = await initialize();
    expect(settings).toMatchObject({ defaultPresetId: 'sr-default-preset', defaultApiModelConfigId: null });
    expect(services.presets.list()).toEqual([edited]);
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require('sr-default-preset')).toEqual(edited);
  });

  it('uses the stable built-in ID and preserves a custom preset with the same name', async () => {
    const template = services.presets.getDefault();
    const custom = services.presets.create({ ...template, id: 'custom-same-name', description: 'Keep this custom record' });
    const settings = await initialize();
    expect(settings.defaultPresetId).toBe('sr-default-preset');
    const builtin = services.presets.require('sr-default-preset');
    expect(builtin.name).toBe(template.name + '(1)');
    expect(services.presets.require(custom.id)).toEqual(custom);
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require(builtin.id)).toEqual(builtin);
    expect(services.presets.list()).toHaveLength(2);
  });

  it('restores an accidentally removed built-in preset still referenced by settings', async () => {
    const settings = await initialize();
    // Emulate external data loss in the temporary test database; normal deletes are FK-protected.
    database.exec('PRAGMA foreign_keys=OFF');
    database.prepare('DELETE FROM presets WHERE id=?').run('sr-default-preset');
    database.exec('PRAGMA foreign_keys=ON');
    expect(services.presets.get('sr-default-preset')).toBeNull();
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require('sr-default-preset')).toMatchObject(services.presets.getDefault());
    expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('rolls back both owners on failure and can retry the whole initialization', async () => {
    const failing = createInitialize({
      ...dependencies(),
      settings: {
        ensure: defaults => {
          services.settings.ensure(defaults);
          throw new Error('settings step failed');
        },
      },
    });
    await expect(failing()).rejects.toThrow('settings step failed');
    expect(services.settings.getOptional()).toBeNull();
    expect(services.presets.list()).toEqual([]);
    expect((await initialize()).defaultPresetId).toBe('sr-default-preset');
    expect(services.presets.list()).toHaveLength(1);
  });

  it('rolls back a failed repair without changing pre-existing settings or custom data', async () => {
    const custom = services.presets.create(narrativePreset('Keep custom'));
    const settings = services.settings.ensure({ defaultPresetId: custom.id, defaultApiModelConfigId: null });
    const failing = createInitialize({
      ...dependencies(),
      settings: { ensure: () => { throw new Error('repair failed'); } },
    });
    await expect(failing()).rejects.toThrow('repair failed');
    expect(services.presets.list()).toEqual([custom]);
    expect(services.settings.get()).toEqual(settings);
    expect(await initialize()).toEqual(settings);
    expect(services.presets.require('sr-default-preset')).toMatchObject(services.presets.getDefault());
    expect(services.presets.require(custom.id)).toEqual(custom);
  });

  it('installs the release ZIP and preserves edited state and assets on restart', async () => {
    const init = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) }).initialize;
    const entry = services.initialWorlds[0]!;
    const read = vi.spyOn(entry, 'readBytes');
    await init();
    const world = services.worlds.require('sr-world-xiaofanguan');
    expect(services.worlds.list().map(item => item.id).sort()).toEqual(['sr-world-driving-lesson', 'sr-world-xiaofanguan']);
    expect(world).toMatchObject({
      name: '小饭馆', tags: ['古风日常', '市井', '美食'], state: {}, cover: 'sr-asset://assets/cover.png',
      defaultPresetId: 'sr-default-preset', defaultApiModelConfigId: null,
    });
    expect(services.sessions.list()).toEqual([]);
    expect(services.models.list()).toEqual([]);
    const original = await services.worlds.readOriginal(world.id);
    expect(original?.format).toBe('zip');
    expect(Buffer.from(original!.bytes).equals(await read.mock.results[0]!.value)).toBe(true);
    const components = await services.worlds.getComponents(world.id);
    expect(components.errors).toEqual({});
    expect(components.items.map(item => item.id)).toEqual(['InnHeader', 'InnIntroduction', 'InnLedger']);
    const cover = (await services.worlds.resolvePackageFile(world.id, 'assets/cover.png')).path;
    expect(readFileSync(cover).subarray(1, 4).toString()).toBe('PNG');

    services.worlds.updateManagement(world.id, { name: '自己的饭馆', expectedRevision: world.revision });
    services.worlds.setState(world.id, { coins: 17 });
    const edited = services.worlds.require(world.id);
    writeFileSync(cover, 'user asset');
    expect(read).toHaveBeenCalledOnce();
    database.close();
    database = openDatabase(join(dataRoot, 'database.sqlite'));
    services = createServices(database, dataRoot, memoryCredentials());
    const reopened = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) }).initialize;
    const readOnRestart = vi.spyOn(services.initialWorlds[0]!, 'readBytes');
    await reopened();
    expect(readOnRestart).not.toHaveBeenCalled();
    expect(services.worlds.require(world.id)).toEqual(edited);
    expect(existsSync(join(dataRoot,'components'))).toBe(false);
    expect(readFileSync(cover, 'utf8')).toBe('user asset');

    await services.worlds.delete(world.id);
    await reopened();
    expect(readOnRestart).toHaveBeenCalledOnce();
    expect(services.worlds.require(world.id)).toMatchObject({ name: world.name, state: world.state });
    expect(readFileSync(cover).subarray(1, 4).toString()).toBe('PNG');
  });

  it('opens a session with the selectable role from the exported release ZIP', async () => {
    const usecases = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) });
    const { defaultPresetId, defaultReplyAssistPresetId } = await usecases.initialize();
    const exported = await usecases.exportWorld('sr-world-xiaofanguan');
    const bytes = new Uint8Array(await new Response(exported.body).arrayBuffer());
    const files = await unzipBytes(bytes);
    const { characters, state: definition } = JSON.parse(files['world.json']!.toString()).data;
    expect(characters.map((item: { user_selectable: boolean }) => item.user_selectable)).toEqual([true, false, false]);
    const world = await createImportWorld(services)({ format: 'zip', bytes }, 'local-copy');
    const model = services.models.create({ name: 'Test', providerId: 'test', modelId: 'test', credentialRef: 'test' });
    const driving=services.worlds.require('sr-world-driving-lesson');
    const opening=driving.openings[0] as {id:string;user_character_ids?:string[]};
    expect(usecases.createSession({worldId:driving.id,openingId:opening.id,userCharacterId:opening.user_character_ids?.[0] ?? 'brother',
      runtimeConfig:{narrativePresetId:defaultPresetId!,apiModelConfigId:model.id}}).item.worldId).toBe(driving.id);
    const privateRoot = { id: '组件账本', type: 'number', value: 120, description: 'SESSION_ONLY_MARKER' };
    services.worlds.update(world.id, { stateDefinition: { ...definition, session: [privateRoot],
      global: [{ ...privateRoot, id: '全局记录', description: 'GLOBAL_ONLY_MARKER' }] } });
    services.presets.update(defaultReplyAssistPresetId!, { apiModelConfigId: model.id });
    const session = usecases.createSession({ worldId: world.id, openingId: 'morning-service', userCharacterId: 'keeper',
      runtimeConfig: { narrativePresetId: defaultPresetId!, apiModelConfigId: model.id } });
    expect(session.opening.message.content).toBe(services.worlds.requireOpening(world.id, 'morning-service').content);
    const modelClient: ContextDependencies['modelClient'] = {
      resolve: () => ({ providerId: 'test', modelId: 'test', name: 'Test', api: 'test', input: ['text'],
        contextWindow: 128000, maxTokens: 16384, reasoning: false, thinkingLevels: ['off'],
        thinkingLevelMap: null, promptCache: null, supportsMidConversationSystemMessages: true }),
      assertMessageOrder: vi.fn(),
    };
    const deps = { ...services, modelClient, summarize: async () => ({ ok: false as const }) };
    const request = { sessionId: session.item.id, signal: new AbortController().signal };
    const narrative = await prepareContext(deps, request);
    if (!narrative.ok) throw new Error(narrative.failure.code);
    const replyInput = { ...request, presetId: defaultReplyAssistPresetId!, draftText: '' };
    const reply = (await prepareReplyAssistContext(deps, replyInput));
    for (const messages of [narrative.request.messages, reply.messages]) {
      const prompt = messages.map(message => message.content).join('\n');
      expect(prompt).toContain('- id: 时日与场景');
      expect(prompt).not.toMatch(/GLOBAL_ONLY_MARKER|SESSION_ONLY_MARKER/);
    }
    function resourceMessages(prepared: typeof narrative & { ok: true }) {
      const node = prepared.diagnostics.nodes.find(node => node.id === 'worldResources')!;
      return node.messageIndexes.map(index => prepared.request.messages[index]!.content);
    }
    const [directory] = resourceMessages(narrative);
    expect(world.resources!.map(group => [group.type, group.items.length])).toEqual([['人物立绘', 18], ['场景背景', 5]]);
    for (const item of world.resources![0]!.items) {
      const [characterId, pictureId] = item.id.split(':');
      expect(world.characters).toContainEqual(expect.objectContaining({ id: characterId }));
      expect(item.asset).toBe(`sr-asset://assets/sprites/${characterId}/${pictureId}.webp`);
    }
    expect(directory!.split('\n\n').map(section => section.split('\n').slice(0, 3))).toEqual([
      ['【人物立绘】', '立绘资源 ID 由角色 ID 和立绘 ID 组成，格式为「角色id:立绘id」，例如 li-yuer:counting。按角色当前的动作或神态选择立绘。', '- keeper:default：站定迎客，目光温和，手自然垂落。'],
      ['【场景背景】', '按剧情发生的地点和时段选择场景背景。', '- hall-morning：清晨开门迎客，适合前堂早市和客人进店的场景。'],
    ]);
    expect(directory!.split('\n').filter(line => line.startsWith('- '))).toHaveLength(23);
    expect(reply.messages.some(m => m.content.includes('keeper:default'))).toBe(false);
    services.worlds.update(world.id, { resources: [{ type: 'background', items: [] }] });
    const empty = await prepareContext(deps, request);
    if (!empty.ok) throw new Error(empty.failure.code);
    expect(resourceMessages(empty)).toEqual([]);
    services.worlds.update(world.id, { resources: [
      { type: 'background', items: [
        { id: 'hall', asset: 'https://example.org/private.webp', prompt: '正午的饭馆' },
        { id: 'night', asset: 'https://example.org/night.webp', prompt: '入夜的饭馆' },
      ] },
      { type: 'ambience', prompt: '环境音', items: [
        { id: 'bell', asset: 'https://example.org/bell.ogg', prompt: '门铃' },
      ] },
    ] });
    const standard = services.presets.require(defaultPresetId!, 'narrative');
    services.presets.update(standard.id, {config:standard.config});
    const withResources = await prepareContext(deps, request);
    if (!withResources.ok) throw new Error(withResources.failure.code);
    const [catalogue] = resourceMessages(withResources);
    expect(catalogue).toBe('【background】\n- hall：正午的饭馆\n- night：入夜的饭馆\n\n【ambience】\n环境音\n- bell：门铃');
    promptNode(standard.config.nodes,'worldResources').enabled = false;
    services.presets.update(standard.id, {config:standard.config});
    const disabled = await prepareContext(deps, request);
    if (!disabled.ok) throw new Error(disabled.failure.code);
    expect(resourceMessages(disabled)).toEqual([]);

    const replyConfig = services.presets.require(replyInput.presetId, 'reply_assist').config;
    promptNode(replyConfig.nodes, 'currentState').prompt = "余额=<%- state.session.find(r => r.id === '组件账本').value %>,目录=<%= typeof resources %>";
    services.presets.update(replyInput.presetId, { config: replyConfig });
    expect((await prepareReplyAssistContext(deps, replyInput)).messages.some(message => message.content === '余额=120,目录=undefined')).toBe(true);
  });

  it('skips existing initial worlds without interpreting their saved resource declarations', async () => {
    const entry = services.initialWorlds[0]!;
    const world = services.worlds.create({ id: entry.id, specVersion: '0.7', name: 'Saved',
      publication: worldPublication(), characters: [{ id: 'me', name: 'Me', user_selectable: true }],
      openings: [{ id: 'start', name: 'Start', content: 'Hello' }],
    });
    database.prepare('UPDATE worlds SET resources_json = ? WHERE id = ?').run('[{"id":"old"}]', world.id);
    const read = vi.spyOn(entry, 'readBytes');
    await createInitialize({ ...dependencies(), initialWorlds: [entry] })();
    expect(read).not.toHaveBeenCalled();
    expect(() => services.worlds.require(world.id)).toThrow('$.data.resources[0]');
  });

  it('keeps exactly one inn after deletion, a manual upload of its bundled ZIP, and restart', async () => {
    const make = () => createUsecases({services, events:new EventHub(), transaction:bindTransaction(database)});
    const app = make();
    await app.initialize();
    const entry = services.initialWorlds.find(item => item.id === 'sr-world-xiaofanguan')!;
    await app.deleteWorld(entry.id, {deleteSessions:false});
    const manual = await app.importWorld({format:'zip', bytes:await entry.readBytes()});
    expect(manual.id).toBe(entry.id);
    database.close();
    database = openDatabase(join(dataRoot, 'database.sqlite'));
    services = createServices(database, dataRoot, memoryCredentials());
    await make().initialize();
    expect(services.worlds.importCandidates(entry.id, manual.name).map(item => item.id)).toEqual([manual.id]);
  });

  it.each([undefined, 'old-random-id'])('skips a manually installed world on restart (local ID override %s)', async localId => {
    const preset = services.presets.create(narrativePreset('Custom'));
    const model = services.models.create({ name: 'Chosen', providerId: 'test', modelId: 'test', credentialRef: 'test' });
    const defaults = { defaultPresetId: preset.id, defaultApiModelConfigId: model.id };
    services.settings.ensure(defaults);
    const importWorld = createImportWorld(services);
    const manual = await importWorld({ format: 'zip', bytes: await services.initialWorlds[0]!.readBytes() }, localId);
    const session = services.sessions.create({
      worldId: manual.id, runtimeConfig: { narrativePresetId: preset.id, apiModelConfigId: model.id }, userCharacterId: 'keeper',
    });
    await createInitialize({ ...dependencies(), initialWorlds: services.initialWorlds })();
    expect(services.worlds.exists('sr-world-xiaofanguan')).toBe(localId === undefined);
    expect(services.worlds.require(manual.id)).toEqual(manual);
    expect(services.sessions.get(session.id)).toEqual(session);
    expect(services.worlds.list().map(item => item.id).sort()).toEqual([manual.id, ...services.initialWorlds.slice(1).map(item => item.id)].sort());
  });

  it('retries only missing resources after a later world fails to import', async () => {
    const catalog = loadInitialData();
    const first = catalog.presets[0]!;
    catalog.presets.push({ ...first, id: 'extra-template' });
    const world = catalog.worlds[0]!;
    const readFirst = vi.spyOn(world, 'readBytes');
    const broken: typeof world = { id: 'extra-world', file: 'extra.zip', readBytes: () => Promise.resolve(Buffer.from('invalid')) };
    const installedIds = catalog.worlds.map(item => item.id).sort();
    catalog.worlds.push(broken);
    services = createServices(database, dataRoot, memoryCredentials(), catalog);
    const init = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) }).initialize;
    await expect(init()).rejects.toThrow(/worlds\/extra.zip.*extra-world.*INVALID_WORLD_PACKAGE/);
    expect(services.presets.require('extra-template').name).toBe('标准叙事(1)');
    expect(services.worlds.list().map(item => item.id).sort()).toEqual(installedIds);
    const fixture = worldCardFixture();
    fixture.data.id = broken.id; fixture.data.name = 'Extra';
    broken.readBytes = () => zipBytes([{name:'world.json', data:JSON.stringify(fixture)}]);
    await init();
    expect(readFirst).toHaveBeenCalledOnce();
    expect(services.worlds.list().map(item => item.id).sort()).toEqual([...installedIds, broken.id].sort());
  });

  it('replaces an orphan directory only when the built-in world is missing from the database', async () => {
    const builtin = services.initialWorlds[0]!;
    const directory = join(dataRoot, 'worlds', builtin.id);
    const marker = join(directory, 'local-file');
    mkdirSync(directory, { recursive: true });
    writeFileSync(marker, 'old');
    const init = createInitialize({ ...dependencies(), initialWorlds: [builtin] });
    await init();
    expect(services.worlds.get(builtin.id)).toBeTruthy();
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(directory, 'source', 'original.zip'))).toEqual(Buffer.from(await builtin.readBytes()));

    writeFileSync(marker, 'keep');
    await init();
    expect(readFileSync(marker, 'utf8')).toBe('keep');
  });

  it('restores the orphan directory if creating the database record fails', async () => {
    const builtin = services.initialWorlds[0]!;
    const directory = join(dataRoot, 'worlds', builtin.id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'local-file'), 'keep');
    vi.spyOn(services.worlds, 'create').mockImplementationOnce(() => { throw new Error('write failed'); });
    const init = createInitialize({ ...dependencies(), initialWorlds: [builtin] });
    await expect(init()).rejects.toThrow();
    expect(services.worlds.get(builtin.id)).toBeNull();
    expect(readFileSync(join(directory, 'local-file'), 'utf8')).toBe('keep');
    await init();
    expect(services.worlds.get(builtin.id)).toBeTruthy();
  });
});
