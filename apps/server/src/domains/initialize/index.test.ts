import { emptyUsage } from '../agent/index.js';
import { createMaterialReader } from '../worlds/index.js';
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
import { instruction, narrativeAgent, worldPublication } from '../../testing/fixtures.js';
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
      settings: services.settings, worlds: services.worlds,
      initialWorlds: [], installWorld: createInstallInitialWorld(services), transaction: bindTransaction(database),
    };
  }

  function initialize() {
    return createInitialize(dependencies())();
  }

  it('fills initial records on first startup and does not rewrite them on later startups', async () => {
    expect(services.settings.getOptional()).toBeNull();
    expect(database.prepare("SELECT name FROM sqlite_master WHERE name='presets'").get()).toBeUndefined();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const first = await initialize();
    expect(first).not.toHaveProperty('defaultPresetId');
    expect(first.defaultApiModelConfigId).toBeNull();
    const builtin = services.agents.require('narrative');
    expect(builtin.instructions.length).toBeGreaterThan(0);
    const stored = () => database.prepare("SELECT * FROM agent_definitions WHERE id='narrative'").get();
    const original = stored();
    expect(original).toMatchObject({ revision: 1, document: expect.any(String) });
    clock.mockReturnValue(2000);
    expect(await initialize()).toEqual(first);
    expect(stored()).toEqual(original);
    expect(services.agents.require('narrative')).toEqual(builtin);
    expect(services.models.list()).toEqual([]);
  });

  it('seeds standard narration once and preserves user settings and the original instructions on restart', async () => {
    await initialize();
    const before = services.agents.detail('narrative');
    expect(() => services.agents.register(before.definition)).toThrow('Reserved agent ID');
    expect(before.definition.context.summaryPrompt).toMatch(/previousSummary/);
    expect(before.definition.context.summaryPrompt).not.toMatch(/\p{Script=Han}/u);
    const definition = {
      ...before.definition,
      name: 'My story',
      context: { maxContextTokens: 8192, maxOutputTokens: 512, summaryPrompt: 'Remember our choices.' },
      tools: [],
    };
    services.agents.update('narrative', definition, before.revision);
    const saved = services.agents.detail('narrative');
    expect(saved).toMatchObject({ definition, revision: 2, editable: true, instructionsEditable: false, deletable: false });
    const distribution = loadInitialData();
    distribution.agents[0]!.document = { ...before.definition, name: 'New distribution name' };
    database.close();
    database = openDatabase(join(dataRoot, 'database.sqlite'));
    services = createServices(database, dataRoot, memoryCredentials(), distribution);
    await initialize();
    expect(services.agents.detail('narrative')).toEqual(saved);
    expect(services.agents.require('narrative')).toEqual(definition);
    expect(services.agents.summaries('narrative', 5)).toEqual([
      expect.objectContaining({id: 'narrative', name: definition.name, updatedAt: saved.updatedAt, editable: true}),
    ]);
  });

  it('loads the distributed theme and reading style once and respects deletion after restart', async () => {
    const id = 'cream-wild-pixel-classic';
    const entry = services.initialThemes.find(theme => theme.id === id)!;
    const example = readFileSync(new URL('../../../../../docs/design/examples/themes/cream-wild-pixel-classic.zip', import.meta.url));
    expect(await entry.readBytes()).toEqual(example);
    const boot = () => createUsecases({services, events: new EventHub(), transaction: bindTransaction(database)}).initialize();
    await boot();
    expect(services.themes.list().items).toContainEqual(expect.objectContaining({file: id}));
    const reading = services.markdownStyles.read('theme-' + id);
    expect(reading.source.length).toBeGreaterThan(0);
    services.themes.remove(id);
    services.markdownStyles.remove(reading.id);
    services = createServices(database, dataRoot, memoryCredentials());
    await boot();
    expect(services.themes.list().items).toEqual([]);
    expect(services.markdownStyles.list().items).toEqual([]);
  });

  it('preserves an existing conflicting reading style while initializing the workspace', async () => {
    const id = 'cream-wild-pixel-classic';
    const style = services.markdownStyles.import('theme-' + id + '.css', Buffer.from('p {color: red}'));
    await createUsecases({services, events: new EventHub(), transaction: bindTransaction(database)}).initialize();
    expect(services.markdownStyles.read(style.id)).toEqual(style);
    expect(services.themes.list().items).toEqual([]);
  });

  it('rejects invalid or mismatched definitions before exposing any built-in', () => {
    const invalid = narrativeAgent();
    instruction(invalid.instructions, 'main').content = '<% if ( %>';
    const data = loadInitialData();
    data.agents[0]!.document = { ...invalid, id: 'narrative' };
    expect(() => createServices(database, dataRoot, memoryCredentials(), data)).toThrow('Invalid AgentDefinition');
    data.agents[0]!.document = narrativeAgent();
    expect(() => createServices(database, dataRoot, memoryCredentials(), data)).toThrow('Invalid AgentDefinition');
    expect(services.settings.getOptional()).toBeNull();
  });

  it('retains separately bound definitions with the same name across repeated initialization', async () => {
    const builtin = services.agents.require('narrative');
    const release = services.agents.register({ ...builtin, id: 'local' });
    await initialize();
    const chosen = services.models.create({ name: 'Local', providerId: 'test', modelId: 'test', credentialRef: 'ref' });
    const settings = services.settings.update({ defaultApiModelConfigId: chosen.id });
    expect(await initialize()).toEqual(settings);
    expect(services.agents.require('local').name).toBe(builtin.name);
    expect(services.agents.require('narrative')).toEqual(builtin);
    release();
    expect(() => services.agents.require('local')).toThrow('Unavailable agent');
    database.prepare('DELETE FROM app_settings WHERE id=1').run();
    expect((await initialize()).defaultApiModelConfigId).toBeNull();
    expect(services.models.get(chosen.id)).toEqual(chosen);
    expect(services.agents.require('narrative')).toEqual(builtin);
  });

  it('rolls back settings on failure and can retry the whole initialization', async () => {
    const failing = createInitialize({
      ...dependencies(),
      settings: {
        getOptional: () => services.settings.getOptional(), update: patch => services.settings.update(patch),
        ensure: defaults => {
          services.settings.ensure(defaults);
          throw new Error('settings step failed');
        },
      },
    });
    await expect(failing()).rejects.toThrow('settings step failed');
    expect(services.settings.getOptional()).toBeNull();
    expect(database.prepare("SELECT name FROM sqlite_master WHERE name='presets'").get()).toBeUndefined();
    expect((await initialize()).defaultApiModelConfigId).toBeNull();
    expect(services.agents.require('narrative').instructions.length).toBeGreaterThan(0);
  });

  it('rolls back a failed repair without changing pre-existing settings or custom data', async () => {
    const custom = narrativeAgent('Keep custom');
    services.agents.register(custom);
    const settings = services.settings.ensure({ defaultApiModelConfigId: null });
    const failing = createInitialize({
      ...dependencies(),
      settings: { getOptional: () => services.settings.getOptional(), update: patch => services.settings.update(patch), ensure: () => { throw new Error('repair failed'); } },
    });
    await expect(failing()).rejects.toThrow('repair failed');
    expect(services.agents.require(custom.id)).toEqual(custom);
    expect(services.settings.get()).toEqual(settings);
    expect(await initialize()).toEqual(settings);
    expect(services.agents.require('narrative').name).toBe('标准叙事');
    expect(services.agents.require(custom.id)).toEqual(custom);
  });

  it('installs both release ZIPs and preserves edited state and assets on restart', async () => {
    const init = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) }).initialize;
    const entry = services.initialWorlds[0]!;
    const read = vi.spyOn(entry, 'readBytes');
    await init();
    const world = services.worlds.require('sr-world-xiaofanguan');
    expect(services.worlds.list().map(item => item.id).sort()).toEqual(['sr-world-driving-lesson', 'sr-world-xiaofanguan']);
    expect(services.worlds.require('sr-world-driving-lesson')).toMatchObject({
      name: '教妹妹开车', publication: { release: { version: '1.1.0' } },
      state: { voiceDefaults: { enabled: false, modelConfigId: '', voiceId: '' } },
    });
    expect(world).toMatchObject({
      name: '小饭馆', tags: ['古风日常', '市井', '美食'], state: {}, cover: 'sr-asset://assets/cover.png',
    });
    expect(world).not.toHaveProperty('defaultAgentId');
    expect(services.sessions.list()).toEqual([]);
    expect(services.models.list()).toEqual([]);
    const original = await services.worlds.readOriginal(world.id);
    expect(original?.format).toBe('zip');
    expect(Buffer.from(original!.bytes).equals(await read.mock.results[0]!.value)).toBe(true);
    const components = await services.worlds.getComponents(world.id);
    expect(world.ui?.stage_slots?.map(slot => slot.slot)).toEqual(['header','sidebar']);
    expect(world.ui?.components?.map(entry => entry.id)).toEqual(components.items.map(entry => entry.id));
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
    await usecases.initialize();
    const exported = await usecases.exportWorld('sr-world-xiaofanguan');
    const bytes = new Uint8Array(await new Response(exported.body).arrayBuffer());
    const files = await unzipBytes(bytes);
    const { characters, state: definition } = JSON.parse(files['world.json']!.toString()).data;
    expect(characters.map((item: { user_selectable: boolean }) => item.user_selectable)).toEqual([true, false, false]);
    const world = await createImportWorld(services)({ format: 'zip', bytes }, 'local-copy');
    const model = services.models.create({ name: 'Test', providerId: 'test', modelId: 'test', credentialRef: 'test' });
    const privateRoot = { id: '组件账本', type: 'number', value: 120, description: 'SESSION_ONLY_MARKER' };
    services.worlds.update(world.id, { stateDefinition: { ...definition, session: [privateRoot],
      global: [{ ...privateRoot, id: '全局记录', description: 'GLOBAL_ONLY_MARKER' }] } });
    const session = usecases.createSession({ worldId: world.id, openingId: 'morning-service', userCharacterId: 'keeper',
      runtimeConfig: { agentId: 'narrative', apiModelConfigId: model.id } });
    expect(session.opening.message.content).toBe(services.worlds.requireOpening(world.id, 'morning-service').content);
    const { context } = usecases;
    const prepare = (entryId?: string, definition = services.agents.require('narrative')) =>
      context.prepareTurn({
        session: session.item,
        definition,
        threadId: 'main',
        throughEntryId: session.opening.message.id,
        input: entryId ? '有人听说过龙左剑吗？' : '',
        signal: new AbortController().signal,
      }).then(({ prepared }) => prepared);
    const narrative = await prepare();
    const prompt = narrative.instructions.map((i) => i.text).join('\n');
    expect(narrative.instructions.some((node) => node.id === 'messageState')).toBe(false);
    expect(definition ?? {}).not.toHaveProperty('run');
    expect(prompt).not.toMatch(/GLOBAL_ONLY_MARKER|SESSION_ONLY_MARKER/);
    function resourceMessages(prepared: typeof narrative) {
      return prepared.instructions.filter((i) => i.id === 'worldResources' && i.text).map((i) => i.text);
    }
    expect(narrative.history?.summary).toBeNull();
    expect(narrative.environment.data.lorebook).toMatchObject({
      entries: expect.arrayContaining([expect.objectContaining({ id: 'daily-life' })]),
    });
    expect([...narrative.history!.pages].flat().at(-1)).toMatchObject({
      id: session.opening.message.id,
      role: 'assistant',
    });
    expect(narrative).not.toHaveProperty('residentMaterials');
    expect(session.opening.message.role).toBe('assistant');
    const permit = services.cache.acquireRun({
      threadId: 'main',
      sessionId: session.item.id,
      worldId: world.id,
      runId: 'inn-turn',
    });
    try {
      services.threads.beginRun(
        permit,
        session.item.runtimeConfig.agentId,
        {
          id: 'inn-question',
          parentId: session.opening.message.id,
          timestamp: 1,
          payload: { message: { role: 'user', content: '有人听说过龙左剑吗？', timestamp: 1 } },
        },
      );
      const turn = await prepare('inn-question');
      const reader = createMaterialReader({ world }, turn.environment);
      expect(turn.loadedMaterials).toEqual([]);
      expect(turn.input).toBe('有人听说过龙左剑吗？');
      expect(turn.instructions.map((row) => row.text).join('\n')).toMatch(/随口一提.*先调用 read_materials.*再写正文/);
      expect(reader.catalog).toMatchObject([
        { id: 'li-niaoer', description: expect.stringMatching(/提到.*李鸟儿.*「鸟儿」.*查阅/) },
        { id: 'sealed-past', description: expect.stringMatching(/提到.*龙左剑.*武帝城.*查阅/) },
      ]);
      expect(turn.instructions.map((row) => row.text).join('\n')).not.toMatch(/东海武帝城头|基调_外刚内柔/);
      expect(reader.catalog.map(({ id, kind }) => [id, kind])).toEqual([
        ['li-niaoer', 'character'],
        ['sealed-past', 'lorebook'],
      ]);
      const [character, lorebook] = await reader.read(['li-niaoer', 'sealed-past']);
      expect(character?.material?.text).toContain('基调_外刚内柔');
      expect(lorebook?.material?.text).toContain('东海武帝城头');
      services.threads.settleRun(permit, 'cancelled', { usage: emptyUsage() });
    } finally {
      services.cache.releaseRun(permit);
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
    services.worlds.update(world.id, { resources: [{ type: 'background', items: [] }] });
    const empty = await prepare();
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
    const standard = structuredClone(services.agents.require('narrative'));
    const withResources = await prepare();
    const [catalogue] = resourceMessages(withResources);
    expect(catalogue).toBe('【background】\n- hall：正午的饭馆\n- night：入夜的饭馆\n\n【ambience】\n环境音\n- bell：门铃');
    instruction(standard.instructions,'worldResources').enabled = false;
    const disabled = await prepare(undefined,standard);
    expect(resourceMessages(disabled)).toEqual([]);

  });

  it('skips existing initial worlds without interpreting their saved resource declarations', async () => {
    const entry = services.initialWorlds[0]!;
    const world = services.worlds.create({ id: entry.id, specVersion: '0.8', name: 'Saved',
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
    const agent = narrativeAgent('Custom');
    services.agents.register(agent);
    const model = services.models.create({ name: 'Chosen', providerId: 'test', modelId: 'test', credentialRef: 'test' });
    const defaults = { defaultApiModelConfigId: model.id };
    services.settings.ensure(defaults);
    const importWorld = createImportWorld(services);
    const manual = await importWorld({ format: 'zip', bytes: await services.initialWorlds[0]!.readBytes() }, localId);
    const session = services.sessions.create({
      worldId: manual.id, runtimeConfig: { agentId: agent.id, apiModelConfigId: model.id }, userCharacterId: 'keeper',
    });
    await createInitialize({ ...dependencies(), initialWorlds: services.initialWorlds })();
    expect(services.worlds.exists('sr-world-xiaofanguan')).toBe(localId === undefined);
    expect(services.worlds.require(manual.id)).toEqual(manual);
    expect(services.sessions.get(session.id)).toEqual(session);
    expect(services.worlds.list().map(item => item.id).sort()).toEqual([manual.id, ...services.initialWorlds.slice(1).map(item => item.id)].sort());
  });

  it('retries only missing resources after a later world fails to import', async () => {
    const catalog = loadInitialData();
    const first = catalog.agents[0]!;
    catalog.agents.push({ ...first, id: 'extra-template', document: {...narrativeAgent(), id:'extra-template'} });
    const world = catalog.worlds[0]!;
    const readFirst = vi.spyOn(world, 'readBytes');
    const broken: typeof world = { id: 'extra-world', file: 'extra.zip', readBytes: () => Promise.resolve(Buffer.from('invalid')) };
    const installedIds = catalog.worlds.map(item => item.id).sort();
    catalog.worlds.push(broken);
    services = createServices(database, dataRoot, memoryCredentials(), catalog);
    const init = createUsecases({ services, events: new EventHub(), transaction: bindTransaction(database) }).initialize;
    await expect(init()).rejects.toThrow(/worlds\/extra.zip.*extra-world.*INVALID_WORLD_PACKAGE/);
    expect(services.agents.require('extra-template').name).toBe('Story');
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
    const original = readFileSync(join(directory, 'source', 'original.zip'));
    expect(original.equals(await builtin.readBytes())).toBe(true);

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
