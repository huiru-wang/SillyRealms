import { worldPublication } from '../../../../testing/fixtures.js';
import { describe, expect, it } from 'vitest';
import { prepareStateMaterial } from '../capture/state-material.js';
import type { StateViews } from '../../../state/index.js';
import { renderTemplates } from '../../../../infrastructure/template-runtime/index.js';
function renderMaterialNodes(materials: ReturnType<typeof select>, nodes: {id:string; prompt:string}[], user: {input:string}) {
  return renderTemplates({nodes, data:{...materials.data, user:{...materials.data.user,...user}}, bodies:materials.bodies});
}
import { selectContextMaterials as select, type MaterialSources as PreparedSources } from './index.js';

type MaterialSources = Omit<PreparedSources, 'state' | 'scanMessages'> & { views: StateViews; inputText: string };
function selectContextMaterials(input: MaterialSources) {
  const state = prepareStateMaterial(input.world, input.views, input.userCharacterId);
  return { ...select({ ...input, state, scanMessages: [...input.history.map(row => row.text), input.inputText] }), state };
}
function sources(): MaterialSources {
  return {
    locale: 'zh-CN',
    world: {
      id: 'world', revision: 1, specVersion: '0.7', publication: worldPublication(), name: 'World', presentation: null, cover: null,
      characters: [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: 'You are {{user.name}}.' }],
      openings: [], resources: null, lorebook: null, messageRender: null, components: null,
      stateDefinition: {
        global: [{ id: 'day', type: 'number', value: 1, description: 'Day' }],
        session: [{ id: 'unlocked', type: 'boolean', value: false, description: 'Flag' }],
        run: [{ id: 'coins', type: 'number', value: 0, description: 'Coins' }],
      },
      stageComponent: null, extensions: null, coverMosaicEnabled: false, defaultPresetId: null, defaultApiModelConfigId: null,
      state: {}, tags: [], createdAt: 0, updatedAt: 0,
    },
    userCharacterId: 'traveler', inputText: 'Enter the harbor',
    history: [{ id: 'a', role: 'assistant', text: 'The manor is nearby.', timestamp: 1 }],
    views: { global: { day: 2 }, session: { unlocked: true }, run: { coins: 5 } },
  };
}
describe('narrative material selection', () => {
  it('projects supplied rules and omits missing values from write authorization', () => {
    const input = sources();
    const field = { type: 'json', value: { items: [] }, description: 'Inventory' };
    input.world.stateDefinition = { run: [{ id: "bag", ...field }, { id: "box", ...field, rules: {} }, { id: "pack", ...field, rules: { 'pack.items[]': 'Item' } }] };
    const materials = selectContextMaterials(input);
    expect(materials.state.records.run.map(field => field.rules)).toEqual([undefined, {}, { 'pack.items[]': 'Item' }]);
    expect(materials.state.records.run[0]).not.toHaveProperty('value');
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
      run: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
    };
    for (const snapshot of Object.values(input.views)) Object.assign(snapshot, { coins: 0, open: false, box: null, note: '' });
    const { data } = selectContextMaterials(input);
    for (const scope of ['global', 'session', 'run'] as const) {
      const rows = data.state[scope];
      expect(rows.map(row => row.value)).toEqual([0, false, null, '']);
      expect(rows.map(row => row.type)).toEqual(['number', 'boolean', 'json', 'string']);
      expect(rows[0]).not.toHaveProperty('min');
    }
  });

  it('excludes undeclared stored values from conditions, interpolation and model writes', async () => {
    const input = sources();
    input.views.run.orphan = 17;
    input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: "Read=<%- state.run.find(r => r.id === 'orphan')?.value %>" }];
    const materials = selectContextMaterials(input);
    expect(await renderMaterialNodes(materials, [{ id: 'role', prompt: '<%- characters[0].prompt %>' }], { input: '' })).toEqual(['Read=']);
    expect(materials.state.records.run).toMatchObject([{id:'coins',value:5}]);
  });

  it('reports the scope, root and field for obsolete stored state definitions', () => {
    const input = sources();
    input.world.stateDefinition = { run: [{ id: 'coins', type: 'number', value: 0, description: 'Coins', load: {} }] };
    expect(() => prepareStateMaterial(input.world, input.views, input.userCharacterId)).toThrow('run.coins.load');
  });

  it('renders scope records consistently in author and preset templates', async () => {
    const input = sources();
    input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true, prompt: '<%- JSON.stringify(state.run) %>' }];
    const rows = await renderMaterialNodes(selectContextMaterials(input), [
      { id: 'role', prompt: '<%- characters[0].prompt %>' }, { id: 'state', prompt: '<%- JSON.stringify(state.run) %>' },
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
      { id: 'mention', prompt: 'Found secret', load: { mode: 'on_mention', keywords: ['secret'] } },
    ] };
    input.inputText = '<sr_instruction>\nsecret\n</sr_instruction>\n\nharbor';
    const material = selectContextMaterials(input);
    const [roles, lore] = await renderMaterialNodes(material, [
      { id: 'roles', prompt: '<%- JSON.stringify(characters) %>' },
      { id: 'lore', prompt: '<%- lorebook.entries.map(e => e.prompt).join("/") %>' },
    ], { input: '' });
    expect(roles).not.toContain('sprites');
    expect(roles).not.toContain('PRIVATE');
    expect(material.dynamic.map(item => item.materialId)).toEqual(['a','mention']);
    expect(lore).toBe('later');
  });


});

it('makes only public model fields available when rendering whole records', async () => {
  const input = sources();
  input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true,
    presentation: { type: 'markdown', text: 'DISPLAY_ONLY' }, prompt: '<%- user.name %>' }];
  const [text] = await renderMaterialNodes(selectContextMaterials(input),
    [{ id: 'characters', prompt: '<%- JSON.stringify(characters) %>' }], { input: '' });
  expect(JSON.parse(text!)).toEqual([{ id: 'traveler', name: 'Robin', prompt: 'Robin' }]);
});
