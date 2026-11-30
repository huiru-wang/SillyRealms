import { readLorebookVariable } from '../../lib/lorebook-variable.js';
import { parseLorebookReference } from '@sillyrealms/sdk/lorebook-reference';
import { parseCharacterReference } from '@sillyrealms/sdk/character-reference';
import { readCharacterVariable } from '../../lib/character-variable.js';
import { worldPublication } from '../../../../testing/fixtures.js';
import { describe, expect, it, vi } from 'vitest';
import { StateService } from '../../../../modules/state/service.js';
import { selectNarrativeMaterials, type MaterialSources } from './index.js';

const conditions = { evaluateWhen: StateService.prototype.evaluateWhen };
function sources(): MaterialSources {
  return {
    locale: 'zh-CN',
    world: {
      id: 'world', revision: 1, specVersion: '0.3', publication: worldPublication(), name: 'World', presentation: null, cover: null,
      characters: [{ id: 'traveler', name: 'Robin', user_selectable: true, content: 'You are {{user.name}}.' }],
      openings: [], lorebook: null, stateDefinition: null, messageRender: null, components: null,
      stageComponent: null, extensions: null, coverMosaicEnabled: false, defaultPresetId: null, defaultReplyAssistPresetId: null, defaultApiModelConfigId: null,
      state: {}, tags: [], createdAt: 0, updatedAt: 0,
    },
    userCharacterId: 'traveler', inputText: 'Enter the harbor',
    history: [{ id: 'a', role: 'assistant', text: 'The manor is nearby.', timestamp: 1 }],
    views: { global: { day: 2 }, session: { unlocked: true }, message: { coins: 5 } },
  };
}
function variable(input: MaterialSources, name: 'user.name' | 'state.message') {
  const value = selectNarrativeMaterials(input, conditions).variables[name];
  if (value.type !== 'text') throw new Error('Expected text variable');
  return value.value;
}

describe('narrative material selection', () => {
  it('projects supplied rules and omits missing values from write authorization', () => {
    const input = sources();
    const field = { type: 'json', value: { items: [] }, description: 'Inventory' };
    input.world.stateDefinition = { message: [{ id: "bag", ...field }, { id: "box", ...field, rules: {} }, { id: "pack", ...field, rules: { 'pack.items[]': 'Item' } }] };
    const materials = selectNarrativeMaterials(input, conditions);
    expect(materials.activeRoots).toEqual([]);
    expect(materials.records.message.map(field => field.rules)).toEqual([undefined, {}, { 'pack.items[]': 'Item' }]);
    expect(materials.records.message[0]).not.toHaveProperty('value');
  });

  it('renders falsy values and declared types across all scopes', () => {
    const input = sources();
    const fields = {
      coins: { type: 'number', value: 0, min: 0, max: 10, description: 'Coins' },
      open: { type: 'boolean', value: false, description: 'Open' },
      box: { type: 'json', value: null, description: 'Box' },
    };
    input.world.stateDefinition = {
      global: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
      session: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
      message: Object.entries(fields).map(([id, field]) => ({ id, ...field })),
    };
    for (const snapshot of Object.values(input.views)) Object.assign(snapshot, { coins: 0, open: false, box: null });
    const { variables } = selectNarrativeMaterials(input, conditions);
    for (const scope of ['state.global', 'state.session', 'state.message'] as const) {
      const facts = variables[scope].value;
      const rows = JSON.parse(String(facts));
      expect(rows.map((row: {value: unknown}) => row.value)).toEqual([0, false, null]);
      expect(rows.map((row: {type: string}) => row.type)).toEqual(['number', 'boolean', 'json']);
      expect(rows[0]).not.toHaveProperty('min');
    }
  });

  it('shares whole-scope records between author content and presets', () => {
    const input = sources();
    input.world.characters = [{ id: 'traveler', name: 'Robin', user_selectable: true, content: '{{state.message}}' }];
    input.world.stateDefinition = {
      message: [{ id: 'coins', type: 'number', value: 0, description: 'Coins', min: 0 }],
    };
    const { variables, characters } = selectNarrativeMaterials(input, conditions);
    expect(characters.get('traveler')?.content).toEqual(variables['state.message'].value);
    expect(JSON.parse(String(characters.get('traveler')?.content))).toEqual([
      { id: 'coins', type: 'number', value: 5, description: 'Coins' },
    ]);
  });

  it('interpolates only original author prompts and keeps state descriptions literal', () => {
    const input = sources();
    const prompt = '名={{user.name}}/代号={{state.session[\"人设\"].value.代号}}/城市={{state.global[\"day\"].value}}/钱={{state.message[\"coins\"].value}}';
    input.world.characters = [
      { id: 'traveler', name: '{{state.message[\"coins\"].value}}', user_selectable: true, content: prompt },
      { id: 'npc', name: 'NPC', content: prompt },
    ];
    input.world.lorebook = { entries: [{ id: 'lore', content: prompt + '{{ weather.today }}' }] };
    input.world.stateDefinition = {
      session: [
        { id: "人设", type: 'json', value: { 代号: '' }, description: 'ID', rules: { 人设: 'profile', '人设.代号': 'name' } },
      ],
      global: [{ id: "day", type: 'number', value: 1, description: 'Day', rules: { day: 'day' } }],
      message: [
        { id: "coins", type: 'number', value: 0, description: '{{state.global[\"day\"].value}}', rules: { coins: 'coins' } },
      ],
    };
    input.views.session.人设 = { 代号: '<{{user.name}}>' };
    input.views.message.coins = 0;
    const result = selectNarrativeMaterials(input, conditions);
    const expected = '名={{state.message[\"coins\"].value}}/代号=&lt;{{user.name}}&gt;/城市=2/钱=0';
    expect(result.characters.get('traveler')?.content).toBe(expected);
    expect(result.characters.get('npc')?.content).toBe(expected);
    expect(result.lore.get('lore')?.content).toBe(expected + '{{ weather.today }}');
    expect(result.records.message[0]?.description).toBe('{{state.global[\"day\"].value}}');
    expect(result.activeRoots).toEqual(['coins']);
  });

  it('keeps enabled/load rules, role exclusion and stable author order while replacing user macros once', () => {
    const input = sources();
    input.world.characters.push(
      { id: 'later', name: 'Later', order: 2, content: 'Second {{user.name}}', load: { mode: 'on_mention', keywords: ['manor', 'harbor'], keyword_logic: 'all' } },
      { id: 'early', name: 'Early', order: 1, content: 'First <{{user.name}}>', load: { when: 'state.session["unlocked"].value && state.message["coins"].value >= 5' } },
      { id: 'tie', name: 'Tie', order: 2, content: 'Third', load: { mode: 'always' } },
      { id: 'disabled', name: 'Disabled', enabled: false, content: 'Disabled must not appear' },
      { id: 'never', name: 'Never', content: 'Never must not appear', load: { mode: 'never' } },
      { id: 'excluded', name: 'Excluded', content: 'Excluded must not appear', load: { mode: 'on_mention', keywords: ['harbor'], exclude_keywords: ['manor'] } },
    );
    expect(selectNarrativeMaterials(input, conditions).characters.get('traveler')?.content).toBe('You are Robin.');
    expect([...selectNarrativeMaterials(input, conditions).characters.values()].flatMap(row => row.content === undefined ? [] : [row.content])).toEqual(['You are Robin.', 'First &lt;Robin&gt;', 'Second Robin', 'Third']);
    input.world.characters[0] = { id: 'traveler', name: 'Robin', user_selectable: true, content: 'Hidden traveler', load: { mode: 'never' } };
    expect(variable(input, 'user.name')).toBe('Robin');
    expect(selectNarrativeMaterials(input, conditions).characters.get('traveler')?.content).toBeUndefined();
  });

  it('applies lore load order, keyword logic, exclusions and read-only condition failures', () => {
    const input = sources();
    input.world.lorebook = { entries: [
      { id: 'second', content: 'Later', load: { order: 2, mode: 'on_mention', keywords: ['absent', 'harbor'], keyword_logic: 'any' } },
      { id: 'first', content: 'Hello {{user.name}}', load: { order: 1, when: 'state.global["day"].value === 2' } },
      { id: 'disabled', content: 'Disabled', enabled: false },
      { id: 'false', content: 'False', load: { when: 'state.message["coins"].value < 0' } },
      { id: 'bad', content: 'Bad', load: { when: 'state.message["missing"].value > 0' } },
    ] };
    const materials = selectNarrativeMaterials(input, conditions);
    expect([...materials.lore.values()].map(item => item.content)).toEqual(['Hello Robin', 'Later']);
    expect(materials.diagnostics).toEqual([{ id: 'bad', reason: 'when_evaluation_failed', path: 'lorebook.bad' }]);
    expect(input.views.message).toEqual({ coins: 5 });
  });

  it('ignores user instruction blocks when matching activation keywords', () => {
    const input = sources();
    input.inputText = '<sr_instruction>\nsecret trigger\n</sr_instruction>\n\nLook around';
    input.world.lorebook = { entries: [
      { id: 'secret', content: 'Must stay inactive', load: { mode: 'on_mention', keywords: ['secret trigger'] } },
      { id: 'action', content: 'Active', load: { mode: 'on_mention', keywords: ['Look around'] } },
    ] };
    expect(selectNarrativeMaterials(input, conditions).lore.get('action')?.content).toBe('Active');
    expect(selectNarrativeMaterials(input, conditions).variables['user.input']).toEqual({ type: 'text', value: input.inputText });
  });

  it('exposes active state declarations and existing values without initializing absent roots or emitting updates', () => {
    const input = sources();
    input.world.stateDefinition = {
      message: [
        { id: "coins", type: 'number', value: 0, min: 0, description: 'Coins for {{user.name}}', rules: { coins: 'Record changes for {{user.name}}.' } },
        { id: "absent", type: 'string', value: 'Do not initialize this', description: 'Missing snapshot', rules: { absent: 'A rule' } },
        { id: "hidden", type: 'boolean', value: false, description: 'Hidden', rules: { hidden: 'A rule' }, load: { mode: 'never' } },
      ],
    };
    const materials = selectNarrativeMaterials(input, conditions);
    expect(materials.activeRoots).toEqual(['coins']);
    const text = variable(input, 'state.message');
    expect(text).toContain('"value": 5');
    expect(text).toContain('Coins for Robin');
    expect(variable(input, 'state.message')).toContain('Record changes for Robin.');
    expect(materials.records.message[1]).not.toHaveProperty('value');
    expect(text).not.toContain('Do not initialize this');
    expect(text).not.toContain('<state_update>');
    expect(input.views.message).toEqual({ coins: 5 });
  });

  it('filters identically named roots independently and only exposes message rules for writing', () => {
    const input = sources();
    const field = { type: 'string', value: 'Initial', description: 'Current name', rules: { name: 'Write rule' } };
    input.world.stateDefinition = {
      global: [{ id: "name", ...field, load: { mode: 'on_mention', keywords: ['harbor'] } }],
      session: [{ id: "name", ...field, load: { when: 'state.session["unlocked"].value' } }],
      message: [{ id: "name", ...field }],
    };
    input.views.global.name = 'World name';
    input.views.session.name = 'Traveler name';
    input.views.message.name = 'Local name';
    const { variables, activeRoots } = selectNarrativeMaterials(input, conditions);
    expect(variables['state.global'].value).toContain('World name');
    expect(variables['state.session'].value).toContain('Traveler name');
    expect(variables['state.session'].value).toContain('Write rule');
    expect(variables['state.message'].value).toContain('Local name');
    expect(variables['state.message'].value).toContain('Write rule');
    expect(variables['state.message'].value).toContain('Write rule');
    expect(activeRoots).toEqual(['name']);
    input.inputText = 'Elsewhere';
    input.views.session.unlocked = false;
    const filtered = selectNarrativeMaterials(input, conditions);
    expect(filtered.variables['state.global'].value).toBe('[]');
    expect(filtered.variables['state.session'].value).toBe('[]');
    expect(filtered.activeRoots).toEqual(['name']);
  });

  it.each([[59, 'Guarded'], [60, 'Trusted'], [80, 'Close']] as const)(
    'renders character, persona and lore branches from affinity %s without changing their source',
    (affinity, attitude) => {
      const input = sources();
      const source = [
        "Alice: {% if state.message['alice'].value.affinity >= 80 %}Close",
        "{% elif state.message['alice'].value.affinity >= 60 %}Trusted",
        '{% else %}Guarded{% endif %}',
        "{% if state.message['alice'].value.injured === true %}/injured{% endif %}",
        '/{{state.message[\"alice\"].value.affinity}}',
      ].join('');
      input.world.characters[0] = { id: 'traveler', name: 'Robin', user_selectable: true,
        content: "{% if state.session['unlocked'].value %}Ready {{user.name}}{% endif %}" };
      input.world.characters.push({ id: 'alice', name: 'Alice', content: source });
      input.world.lorebook = { entries: [{ id: 'attitude', content:
        "{% if state.message['alice'].value.affinity >= 60 %}Known to {{user.name}}{% else %}Hidden{% endif %}",
      }] };
      input.world.stateDefinition = { message: [{ id: "alice", type: 'json', value: { affinity: 0, injured: false }, description: 'Alice state' }] };
      input.views.message.alice = { affinity, injured: true };
      const before = structuredClone(input);
      const result = selectNarrativeMaterials(input, conditions);
      expect(result.characters.get('traveler')?.content).toBe('Ready Robin');
      expect(result.characters.get('alice')?.content).toBe('Alice: ' + attitude + '/injured/' + affinity);
      expect(result.lore.get('attitude')?.content).toBe(affinity >= 60 ? 'Known to Robin' : 'Hidden');
      expect(result.activeRoots).toEqual(['alice']);
      expect(input).toEqual(before);
    },
  );

  it('keeps condition reads separate from visible interpolation and never executes inserted state text', () => {
    const input = sources();
    const inserted = '{% if true %}literal{% endif %} {{user.name}} {{state.message[\"hidden\"].value}}';
    input.world.stateDefinition = {
      message: [
        { id: "mood", type: 'string', value: '', description: 'Mood' },
        { id: "hidden", type: 'boolean', value: false, description: 'Control flag', load: { mode: 'never' } },
      ],
    };
    input.views.message.mood = inserted;
    input.views.message.hidden = true;
    input.world.characters.push({ id: 'alice', name: 'Alice', content: [
      "{% if state.message['hidden'].value %}visible={{state.message[\"hidden\"].value}};mood={{state.message[\"mood\"].value}}",
      "{% else %}{% if state.message['missing'].value > 0 %}unreachable{% endif %}{% endif %}",
    ].join('') });
    input.world.characters.push({ id: 'disabled', name: 'Disabled', load: { mode: 'never' },
      content: "{% if state.message['missing'].value > 0 %}not rendered{% endif %}" });
    const result = selectNarrativeMaterials(input, conditions);
    expect(result.characters.get('alice')?.content).toBe('visible=;mood=' + inserted);
    expect(result.activeRoots).toEqual(['mood']);
    expect(result.variables['state.message'].value).not.toContain('Control flag');
  });

  it.each(['character', 'lore'] as const)('reports a selected %s condition failure instead of using else', source => {
    const input = sources();
    const content = "Heading\n{% if state.message['missing'].value >= 60 %}trusted{% else %}wrong fallback{% endif %}";
    if (source === 'character') input.world.characters.push({ id: 'alice', name: 'Alice', content });
    else input.world.lorebook = { entries: [{ id: 'attitude', content }] };
    let error: unknown;
    try { if (source === 'character') JSON.stringify(selectNarrativeMaterials(input, conditions).characters.get('alice')); else JSON.stringify(selectNarrativeMaterials(input, conditions).lore.get('attitude')); } catch (caught) { error = caught; }
    expect(error).toMatchObject({ code: 'INVALID_NARRATIVE_TEMPLATE' });
    expect(String(error)).toContain(source === 'character'
      ? 'characters[1].content (id: "alice")' : 'lorebook.entries[0].content (id: "attitude")');
    expect(String(error)).toMatch(/line 2|第 2 行/);
    expect(String(error)).not.toContain('wrong fallback');
  });

  it('records names, rules and the actual keyword/when outcomes without reevaluating conditions or copying material content', () => {
    const input = sources();
    input.world.characters.push(
      { id: 'visitor', name: 'Visitor', content: 'PRIVATE_CHARACTER_PROMPT', load: {
        mode: 'on_mention', keywords: ['harbor', 'manor'], keyword_logic: 'all', when: 'state.message["coins"].value >= 5',
      } },
      { id: 'disabled', name: 'Disabled', enabled: false, content: 'PRIVATE_DISABLED_PROMPT', load: { when: 'state.message["coins"].value >= 5' } },
    );
    input.world.lorebook = { entries: [
      { id: 'excluded', title: 'Excluded lore', content: 'PRIVATE_LORE', load: {
        mode: 'on_mention', keywords: ['harbor'], exclude_keywords: ['manor'], when: 'state.message["coins"].value >= 5',
      } },
      { id: 'false', title: 'False lore', content: 'PRIVATE_FALSE_LORE', load: { when: 'state.message["coins"].value < 0' } },
      { id: 'bad', content: 'PRIVATE_BAD_LORE', load: { when: 'state.message["missing"].value > 0' } },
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

describe('presentation isolation from model material', () => {
  it('uses only content for persona and role text while retaining state and sprite descriptions', () => {
    const input = sources();
    input.world.presentation = { type: 'markdown', text: 'WORLD_DISPLAY_ONLY' };
    input.world.characters = [
      { id: 'traveler', name: 'Robin', user_selectable: true, content: 'PERSONA_FACTS',
        presentation: { type: 'markdown', text: 'USER_DISPLAY_ONLY' } },
      { id: 'npc', name: 'NPC', content: 'NPC_FACTS', sprites: [{ id: 'default', description: 'SPRITE_MEANING', asset: 'https://example.org/hidden-asset.png' }],
        presentation: { type: 'component', component: 'DISPLAY_COMPONENT_ONLY' } },
    ];
    input.world.openings = [{ id: 'start', name: 'Start', content: 'OPENING_NOT_A_SEPARATE_NODE',
      presentation: { type: 'markdown', text: 'OPENING_DISPLAY_ONLY' } }];
    input.world.stateDefinition = { message: [{ id: "cash", type: 'number', value: 0, description: 'STATE_MEANING' }] };
    input.views.message.cash = 3;

    const result = selectNarrativeMaterials(input, conditions);
    expect(result.characters.get('traveler')?.content).toBe('PERSONA_FACTS');
    expect(result.characters.get('npc')?.content).toBe('NPC_FACTS');
    const material = JSON.stringify([result.variables, ...result.characters.values()]);
    expect(material).toContain('STATE_MEANING');
    expect(material).toContain('SPRITE_MEANING');
    for (const hidden of ['WORLD_DISPLAY_ONLY', 'USER_DISPLAY_ONLY', 'DISPLAY_COMPONENT_ONLY',
      'OPENING_DISPLAY_ONLY', 'OPENING_NOT_A_SEPARATE_NODE', 'hidden-asset.png']) expect(material).not.toContain(hidden);
  });
});

describe('character record projections', () => {
  it('preserves each selection dimension, optional fields and per-character lazy content', () => {
    const input = sources();
    input.world.characters = [
      { id: 'traveler', name: '重名', user_selectable: true, avatar: 'sr-asset://avatar.png',
        content: '{% if true %}{{user.name}} {{user.id}}{% endif %}',
        sprites: [{ id: 'default', description: '甲', asset: 'sr-asset://a.png' }] },
      { id: '__proto__', name: '重名', order: -1, content: '秘密正文', load: { mode: 'never' },
        sprites: [{ id: 'default', description: '乙', asset: 'sr-asset://b.png' }] },
      { id: 'child', name: 'Child', content: '' },
    ];
    const evaluateWhen = vi.fn(conditions.evaluateWhen);
    const materials = selectNarrativeMaterials(input, { evaluateWhen });
    const read = (source: string) => readCharacterVariable(parseCharacterReference(source), materials.characters);
    expect(materials.variables['user.id'].value).toBe('traveler');
    expect(JSON.parse(read('characters[*].id'))).toEqual(['__proto__', 'traveler', 'child']);
    expect(JSON.parse(read("characters[*].sprites['default'].description"))).toEqual(['乙', '甲', null]);
    expect(JSON.parse(read("characters['missing','traveler','traveler','child'].sprites[*].id"))).toEqual([['default'], []]);
    expect(JSON.parse(read('characters[*].avatar'))).toEqual([null, 'sr-asset://avatar.png', null]);
    expect(read("characters['missing'].sprites[*]")).toBe('');
    expect(read("characters['重名'].name")).toBe('');
    expect(read("characters['__proto__'].content")).toBe('');
    expect(evaluateWhen).not.toHaveBeenCalled();
    expect(read("characters['traveler'].content")).toBe('重名 {{user.id}}');
    expect(read('characters')).toBe(read('characters[*]'));
    const records = JSON.parse(read('characters'));
    expect(records).toEqual([
      { id: '__proto__', name: '重名', sprites: [{ id: 'default', description: '乙' }] },
      { id: 'traveler', name: '重名', avatar: 'sr-asset://avatar.png', content: '重名 {{user.id}}', sprites: [{ id: 'default', description: '甲' }] },
      { id: 'child', name: 'Child', content: '', sprites: [] },
    ]);
    expect(evaluateWhen).toHaveBeenCalledTimes(1);
  });
});

it('projects only active lore records and renders each selected body once per candidate', () => {
  const input = sources(), evaluateWhen = vi.fn(conditions.evaluateWhen);
  input.world.lorebook = {entries: [
    {id:'dock', title:'渡口', content:'码头', load:{order:1}},
    {id:'ferry', title:'渡口', content:'{% if true %}船费三枚银币{% endif %}'},
    {id:'notes', content:'笔记'},
    {id:'hidden', title:'秘密', content:'密道', load:{mode:'never'}},
    {id:'bad', content:"{% if state.message['missing'].value > 0 %}错误{% endif %}"},
  ]};
  const { lore } = selectNarrativeMaterials(input, {evaluateWhen});
  const read = (path: string) => readLorebookVariable(parseLorebookReference(path), lore);
  expect(JSON.parse(read('lorebook.entries[*].id'))).toEqual(['ferry','notes','bad','dock']);
  expect(JSON.parse(read("lorebook.entries['dock','hidden','notes','dock'].title"))).toEqual(['渡口',null]);
  expect(read("lorebook.entries['渡口']")).toBe('');
  expect(read("lorebook.entries['hidden']")).toBe('');
  expect(evaluateWhen).not.toHaveBeenCalled();
  expect(read("lorebook.entries['ferry'].content")).toBe('船费三枚银币');
  expect(JSON.parse(read("lorebook.entries['ferry']"))).toEqual({id:'ferry',title:'渡口',content:'船费三枚银币'});
  expect(evaluateWhen).toHaveBeenCalledTimes(1);
  expect(() => read('lorebook.entries')).toThrow('lorebook.entries[4].content');
});
