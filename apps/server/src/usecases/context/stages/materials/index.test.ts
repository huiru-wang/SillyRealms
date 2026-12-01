import { worldPublication } from '../../../../testing/fixtures.js';
import { describe, expect, it, vi } from 'vitest';
import { StateService } from '../../../../modules/state/service.js';
import { prepareStateMaterial } from './state-material.js';
import type { StateViews } from '../../../../modules/state/service.js';
import { renderMaterialNodes, selectNarrativeMaterials as select, type MaterialSources as PreparedSources } from './index.js';

const conditions = { evaluateWhen: StateService.prototype.evaluateWhen };
type MaterialSources = Omit<PreparedSources, 'state'> & { views: StateViews };
function selectNarrativeMaterials(input: MaterialSources, evaluator: typeof conditions) {
  const state = prepareStateMaterial(input.world, input.views, input.userCharacterId);
  return { ...select({ ...input, state }, evaluator), state };
}
function sources(): MaterialSources {
  return {
    locale: 'zh-CN',
    world: {
      id: 'world', revision: 1, specVersion: '0.4', publication: worldPublication(), name: 'World', presentation: null, cover: null,
      characters: [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: 'You are {{user.name}}.' }],
      openings: [], resources: null, lorebook: null, messageRender: null, components: null,
      stateDefinition: {
        global: [{ id: 'day', type: 'number', value: 1, description: 'Day' }],
        session: [{ id: 'unlocked', type: 'boolean', value: false, description: 'Flag' }],
        message: [{ id: 'coins', type: 'number', value: 0, description: 'Coins' }],
      },
      stageComponent: null, extensions: null, coverMosaicEnabled: false, defaultPresetId: null, defaultReplyAssistPresetId: null, defaultApiModelConfigId: null,
      state: {}, tags: [], createdAt: 0, updatedAt: 0,
    },
    userCharacterId: 'traveler', inputText: 'Enter the harbor',
    history: [{ id: 'a', role: 'assistant', text: 'The manor is nearby.', timestamp: 1 }],
    views: { global: { day: 2 }, session: { unlocked: true }, message: { coins: 5 } },
  };
}
describe('narrative material selection', () => {
  it('projects supplied rules and omits missing values from write authorization', () => {
    const input = sources();
    const field = { type: 'json', value: { items: [] }, description: 'Inventory' };
    input.world.stateDefinition = { message: [{ id: "bag", ...field }, { id: "box", ...field, rules: {} }, { id: "pack", ...field, rules: { 'pack.items[]': 'Item' } }] };
    const materials = selectNarrativeMaterials(input, conditions);
    expect(materials.state.messageRootsWithValue).toEqual([]);
    expect(materials.state.records.message.map(field => field.rules)).toEqual([undefined, {}, { 'pack.items[]': 'Item' }]);
    expect(materials.state.records.message[0]).not.toHaveProperty('value');
  });

  it('renders falsy values and declared types across all scopes', () => {
    const input = sources();
    const fields = {
      coins: { type: 'number', value: 0, min: 0, max: 10, description: 'Coins' },
      open: { type: 'boolean', value: false, description: 'Open' },
      box: { type: 'json', value: null, description: 'Box' },
      note: { type: 'string', value: '', description: 'Note' },
    };
    input.world.stateDefinition = {
      global: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
      session: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
      message: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
    };
    for (const snapshot of Object.values(input.views)) Object.assign(snapshot, { coins: 0, open: false, box: null, note: '' });
    const { data } = selectNarrativeMaterials(input, conditions);
    for (const scope of ['global', 'session', 'message'] as const) {
      const rows = data.state[scope];
      expect(rows.map(row => row.value)).toEqual([0, false, null, '']);
      expect(rows.map(row => row.type)).toEqual(['number', 'boolean', 'json', 'string']);
      expect(rows[0]).not.toHaveProperty('min');
    }
  });

  it('excludes undeclared stored values from conditions, interpolation and model writes', async () => {
    const input = sources();
    input.views.message.orphan = 17;
    input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: "Read=<%- state.message.find(r => r.id === 'orphan')?.value %>" }];
    input.world.lorebook = { entries: [{ id: 'stale', prompt: 'Never matched',
      load: { when: "state.message['orphan'].value === 17" } }] };
    const materials = selectNarrativeMaterials(input, conditions);
    expect(await renderMaterialNodes(materials, [{ id: 'role', prompt: '<%- characters[0].prompt %>' }], { input: '' })).toEqual(['Read=']);
    expect(materials.activation.lorebook).not.toContain('stale');
    expect(materials.state.messageRootsWithValue).toEqual(['coins']);
    expect(materials.state.views.message).toEqual({ coins: 5 });
  });

  it('reports the scope, root and field for obsolete stored state definitions', () => {
    const input = sources();
    input.world.stateDefinition = { message: [{ id: 'coins', type: 'number', value: 0, description: 'Coins', load: {} }] };
    expect(() => prepareStateMaterial(input.world, input.views, input.userCharacterId)).toThrow('message.coins.load');
  });

  it('renders scope records consistently in author and preset templates', async () => {
    const input = sources();
    input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: '<%- JSON.stringify(state.message) %>' }];
    const rows = await renderMaterialNodes(selectNarrativeMaterials(input, conditions), [
      { id: 'role', prompt: '<%- characters[0].prompt %>' }, { id: 'state', prompt: '<%- JSON.stringify(state.message) %>' },
    ], { input: '' });
    expect(rows[0]).toBe(rows[1]);
    expect(JSON.parse(rows[0]!)[0].value).toBe(5);
  });

  it('keeps declared identities and sprites while selecting role and lore content by candidate', async () => {
    const input = sources();
    input.world.characters.push({ id: 'npc', name: 'NPC', load: { mode: 'never' }, prompt: 'PRIVATE' });
    input.world.lorebook = { entries: [
      { id: 'b', prompt: 'later', load: { order: 1 } },
      { id: 'a', prompt: '<%- user.name %>', load: { mode: 'on_mention', keywords: ['harbor'] } },
      { id: 'masked', prompt: 'PRIVATE', load: { mode: 'on_mention', keywords: ['secret'] } },
    ] };
    input.inputText = '<sr_instruction>\nsecret\n</sr_instruction>\n\nharbor';
    const material = selectNarrativeMaterials(input, conditions);
    const [roles, lore] = await renderMaterialNodes(material, [
      { id: 'roles', prompt: '<%- JSON.stringify(characters) %>' },
      { id: 'lore', prompt: '<%- lorebook.entries.map(e => e.prompt).join("/") %>' },
    ], { input: '' });
    expect(roles).not.toContain('sprites');
    expect(roles).not.toContain('PRIVATE');
    expect(lore).toBe('Robin/later');
  });

  it('records names, rules and the actual keyword/when outcomes without reevaluating conditions or copying material content', () => {
    const input = sources();
    input.world.characters.push(
      { id: 'visitor', name: 'Visitor', prompt: 'PRIVATE_CHARACTER_PROMPT', load: {
        mode: 'on_mention', keywords: ['harbor', 'manor'], keyword_logic: 'all', when: 'state.message["coins"].value >= 5',
      } },
      { id: 'disabled', name: 'Disabled', enabled: false, prompt: 'PRIVATE_DISABLED_PROMPT', load: { when: 'state.message["coins"].value >= 5' } },
    );
    input.world.lorebook = { entries: [
      { id: 'excluded', title: 'Excluded lore', prompt: 'PRIVATE_LORE', load: {
        mode: 'on_mention', keywords: ['harbor'], exclude_keywords: ['manor'], when: 'state.message["coins"].value >= 5',
      } },
      { id: 'false', title: 'False lore', prompt: 'PRIVATE_FALSE_LORE', load: { when: 'state.message["coins"].value < 0' } },
      { id: 'bad', prompt: 'PRIVATE_BAD_LORE', load: { when: 'state.message["missing"].value > 0' } },
    ] };
    const evaluateWhen = vi.fn(conditions.evaluateWhen);
    const result = selectNarrativeMaterials(input, { evaluateWhen });
    expect(evaluateWhen).toHaveBeenCalledTimes(3);
    expect(result.selection.characters).toMatchObject([
      { id: 'traveler', name: 'Robin', role: 'user', matched: true, reason: 'matched' },
      { id: 'visitor', name: 'Visitor', role: 'character', matched: true, reason: 'matched',
        condition: { enabled: true, load: { mode: 'on_mention', when: 'state.message["coins"].value >= 5' } },
        keywordMatch: { logic: 'all', matchedKeywords: ['harbor', 'manor'], excludedKeywords: [], result: true },
        whenMatch: { result: true } },
      { id: 'disabled', matched: false, reason: 'disabled' },
    ]);
    expect(result.selection.characters[2]).not.toHaveProperty('whenMatch');
    expect(result.selection.lore).toMatchObject([
      { id: 'excluded', name: 'Excluded lore', matched: false, reason: 'excluded',
        keywordMatch: { matchedKeywords: ['harbor'], excludedKeywords: ['manor'], result: false } },
      { id: 'false', name: 'False lore', matched: false, reason: 'when_false', whenMatch: { result: false } },
      { id: 'bad', name: 'bad', matched: false, reason: 'when_evaluation_failed', whenMatch: { result: null, error: 'evaluation_failed' } },
    ]);
    expect(result.selection.lore[0]).not.toHaveProperty('whenMatch');
    expect(JSON.stringify(result.selection)).not.toContain('PRIVATE_');
    expect(JSON.stringify(result.selection)).not.toContain(input.inputText);
  });

});

it('makes only public model fields available when rendering whole records', async () => {
  const input = sources();
  input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true,
    presentation: { type: 'markdown', text: 'DISPLAY_ONLY' }, prompt: '<%- user.name %>' }];
  const [text] = await renderMaterialNodes(selectNarrativeMaterials(input, conditions),
    [{ id: 'characters', prompt: '<%- JSON.stringify(characters) %>' }], { input: '' });
  expect(JSON.parse(text!)).toEqual([{ id: 'traveler', name: 'Robin', prompt: 'Robin' }]);
});
