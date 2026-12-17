import { describe, expect, expectTypeOf, it } from 'vitest';
import { cardToWorld, parseCard, parseCardBytes, worldToCard } from './parser.js';
import { worldCardFixture } from '../../testing/world-archive.js';

describe('world card protocol', () => {
  it('rejects cross-kind material ID collisions and any load.when field', () => {
    const {data, ...card} = worldCardFixture();
    const character = data.characters[0]!;
    const lore = {id:'tower', prompt:'Tower'};
    const parse = (c: unknown, e: unknown) => parseCard({...card,data:{...data,characters:[c],lorebook:{entries:[e]}}});
    expect(()=>parse(character,{...lore,id:character.id})).toThrow('Duplicate material ID');
    for (const when of ['', 'true']) {
      expect(()=>parse({...character,load:{when}},lore)).toThrow('Unrecognized key: "when"');
      expect(()=>parse(character,{...lore,load:{when}})).toThrow('Unrecognized key: "when"');
    }
  });
  it('uses the same load fields for characters and lore and requires a readable on-demand body', () => {
    const {data, ...card} = worldCardFixture();
    const character = {...data.characters[0]!, prompt:'Profile'};
    const lore = {id:'tower', prompt:'History'};
    const parse = (c: unknown, e: unknown) => parseCard({...card, data:{...data,characters:[c],lorebook:{entries:[e]}}});
    const load = {mode:'on_demand',description:'When asked about its history',order:-5};
    expect(parse({...character,load},{...lore,load}).data.characters[0]?.load).toEqual(load);
    expect(() => parse({...character,order:5}, lore)).toThrow('order');
    expect(() => parse({...character,load,prompt:' '}, lore)).toThrow('prompt');
    for (const invalid of [{mode:'on_demand'}, {...load,keywords:['Tower']}, {...load,scan_depth:2}]) {
      expect(() => parse({...character,load:invalid}, lore)).toThrow();
      expect(() => parse(character, {...lore,load:invalid})).toThrow();
    }
  });
  it('accepts ordered current records and rejects ambiguous or obsolete state shapes', () => {
    const raw = worldCardFixture();
    const root = { id: '天气', type: 'json', value: { key: 0, initial: false }, description: '天气' };
    const withState = (state: unknown) => ({ ...raw, data: { ...raw.data, state } });
    expect(parseCard(withState({ global: [root], session: [root] })).data.state?.session).toEqual([root]);
    for (const scope of ['global', 'session']) {
      for (const load of [{}, { mode: 'always' }, { mode: 'never' }, { when: 'true' }]) {
        expect(() => parseCard(withState({ [scope]: [{ ...root, load }] }))).toThrow(scope + '.天气.load');
      }
    }
    for (const state of [
      { schema_version: 2, scopes: {} }, { message: [root] }, { run: [root] }, { session: { 天气: root } },
      { session: [root, root] }, { session: [{ ...root, scope: 'run' }] },
      { session: [{ ...root, initial: null }] }, { session: [{ ...root, id: '天气.当前' }] },
    ]) expect(() => parseCard(withState(state))).toThrow('$.data.state');
    expect(() => parseCard({ ...raw, spec_version: '0.4' })).toThrow('$.spec_version');
    for (const patch of [
      { state: [{ id: '天气', value: null }] }, { initial_state: {} }, { state: [{ key: '天气', value: null }] },
      { state: [{ id: '天气', value: null }, { id: '天气', value: false }] },
    ]) {
      const card = withState({ session: [root] });
      expect(() => parseCard({ ...card, data: { ...card.data, openings: [{ ...raw.data.openings[0], ...patch }] } }))
        .toThrow('$.data.openings[0]');
    }
  });

  it('validates each opening role against the playable roster and preserves its order', () => {
    const raw = worldCardFixture();
    const characters = [...raw.data.characters, { id: 'second', name: 'Second', user_selectable: true }, { id: 'npc', name: 'NPC' }];
    const parse = (ids: unknown) => parseCard({ ...raw, data: { ...raw.data, characters,
      openings: [{ id: 'start', name: 'Start', content: 'Hello', user_character_ids: ids }] } });
    const path = '$.data.openings[0].user_character_ids';
    for (const value of [[], null, 'traveler']) expect(() => parse(value)).toThrow(path);
    for (const value of ['missing', 'npc', 'traveler', ' ', 1]) {
      expect(() => parse(['traveler', value])).toThrow(path + '[1]');
    }
    for (const ids of [['second'], ['second', 'traveler']]) {
      const card = parse(ids);
      const world = cardToWorld(card);
      expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])
        .data.openings[0]?.user_character_ids).toEqual(ids);
    }
  });

  it('requires a selectable character under the current field name', () => {
    const { data, spec_version } = worldCardFixture();
    const character = { id: 'traveler', name: '旅人' };
    for (const flags of [{}, { user_selectable: false }, { user_selectable: 1 },
      { player_selectable: true }, { user_selectable: true, player_selectable: true }]) {
      expect(() => parseCard({ spec_version, data: { ...data, characters: [{ ...character, ...flags }] } }))
        .toThrow('$.data.characters');
    }
  });

  it.each(['{{user}}', '{{ user }}'])('rejects %s in world template sources with the field path', token => {
    const { data, spec_version } = worldCardFixture();
    const field = data.state.global[0]!;
    const withField = (changes: Partial<typeof field>) => ({ ...data.state, global: [{ ...field, ...changes }] });
    const cases = [
      ['openings[0].content', { openings: [{ ...data.openings[0], content: token }] }],
      ['state.global[0].description', { state: withField({ description: token }) }],
      ['state.global[0].rules["coins"]', { state: withField({ rules: { coins: token } }) }],
    ] as const;
    for (const [path, patch] of cases) {
      expect(() => parseCard({ spec_version, data: { ...data, ...patch } }))
        .toThrow('$.data.' + path);
      expect(() => parseCard({ spec_version, data: { ...data, ...patch } })).toThrow('{{user.name}}');
    }
  });

  it.each([true, false])('preserves an explicit cover mosaic flag (%s) and all author extensions', enabled => {
    const raw = worldCardFixture();
    const extensions = { cover_mosaic_enabled: enabled, author: { version: '1.0', notes: ['keep', 2, false] } };
    const card = parseCard({ ...raw, data: { ...raw.data, extensions } });
    expect(card.data.extensions).toEqual(extensions);
    expect(cardToWorld(card).extensions).toEqual(extensions);
    expect(parseCard(raw).data).not.toHaveProperty('extensions');
  });

  it('requires an extension object and a boolean for the reserved cover flag', () => {
    const raw = worldCardFixture();
    for (const extensions of [null, [], 'text', 1]) {
      expect(() => parseCard({ ...raw, data: { ...raw.data, extensions } })).toThrow('$.data.extensions');
    }
    for (const enabled of [null, 'true', 'false', 0, 1, [], {}]) {
      expect(() => parseCard({ ...raw, data: { ...raw.data, extensions: { cover_mosaic_enabled: enabled } } }))
        .toThrow('$.data.extensions.cover_mosaic_enabled');
    }
  });

  it.each(['0.8'])('validates ordered resource groups for world %s', version => {
    const raw = worldCardFixture();
    const parse = (resources: unknown) => parseCard({ spec_version: version, data: { ...raw.data, resources } });
    const item = { id: 'smile', asset: 'sr-asset://assets/smile.webp', prompt: '微笑' };
    const group = { type: 'sprite', items: [item] };
    const custom = { type: '__proto__', prompt: '环境音', items: [] };
    const legacy = { ...raw, spec_version: version, data: { ...raw.data, resources: [{ ...custom, media: 'audio' }] } };
    expect(()=>parseCardBytes(Buffer.from(JSON.stringify(legacy)))).toThrow();
    for (const groups of [[], [group, custom],
      [{ ...group, items: [item, { ...item, id: 'shared' }] }]]) {
      expect(parse(groups).data.resources).toEqual(groups);
    }
    const old = { ...item, type: 'sprite', characterId: 'traveler' };
    for (const invalid of [null, [old], [group, old], [group, group], [{ ...group, extra: true }],
      [group, { ...group, type: 'background' }], [{ ...group, characterId: 'traveler' }],
      [{ ...group, type: ' ' }], [{ ...group, media: 'audio' }], [{ ...custom, prompt: ' ' }],
      [{ ...custom, media: 'image' }], [{ ...group, media: 'image' }], [{ ...custom, prompt: undefined }], [{ type: 'sprite' }],
      ...[{ characterId: 'traveler' }, { prompt: ' ' }, { asset: 'sr-asset://assets/bad.ogg' },
        { asset: 'file:///bad.png' }, { asset: 'https://me@host.test/image' }].map(fields => [
        { ...group, items: [{ ...item, ...fields }] },
      ])]) {
      expect(() => parse(invalid)).toThrow('$.data.resources');
    }
    expect(() => parseCard({ ...raw, data: { ...raw.data, characters: [{ ...raw.data.characters[0], sprites: [] }] } })).toThrow();
  });

  it('accepts optional and partial rule maps and rejects malformed entries at import', () => {
    const raw = worldCardFixture();
    const parse = (fields: object) => parseCard({ ...raw, data: { ...raw.data,
      state: { session: [{ id: "bag", type: 'json', value: { items: [], gold: 5 }, description: 'Bag', ...fields }] },
    } });
    for (const fields of [{}, { rules: {} }, { rules: { 'bag.gold': 'Gold' } }]) {
      expect(parse(fields).data.state?.session?.[0]).toMatchObject(fields);
    }
    for (const rules of [null, [], 'text', { bag: 1 }, { bag: ' ' }, { 'other.gold': 'Gold' }, { 'bag.items[0]': 'Item' }]) {
      expect(() => parse({ rules })).toThrow('INVALID_WORLD_CARD');
    }
  });

  it('validates v0.8 UI references and rejects obsolete versions',()=>{
    const data = worldCardFixture().data;
    const components = [{id:'Book',path:'sr-asset://components/Book.tsx'}];
    const entry={id:'book',slot:'story.after',component:'Book'};
    const read=(items:unknown[])=>parseCard({spec_version:'0.8',data:{...data,ui:{components,stage_slots:items}}});
    const capsule = {id:'dice',slot:'composer.button',component:'Book'};
    const card = read([entry, capsule]);
    const world = cardToWorld(card);
    expect(world.ui?.stage_slots).toEqual([entry, capsule]);
    expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])).toEqual(card);
    expect(() => read([{id:'dice',slot:'composer.button',label:'掷骰'}])).toThrow();
    expect(()=>read([{...entry,component:'Missing'}])).toThrow('stage_slots[0].component');
    for(const slot of ['overlay','composer.actions']) expect(()=>read([{...entry,slot}])).toThrow('slot');
    expect(()=>read([entry,entry])).toThrow('Duplicate ID');
    for (const spec_version of ['0.5','0.6','0.7','0.9', undefined]) expect(()=>parseCard({spec_version,data})).toThrow();
  });
  it('accepts the current spec_version and rejects the retired spec marker', () => {
    const raw = worldCardFixture();
    const card = parseCard(raw);
    expect(() => parseCard({ ...raw, spec: 'world_card' })).toThrow('INVALID_WORLD_CARD');
    expect(card).toEqual(raw);
    expect(card).not.toHaveProperty('spec');
    const content = cardToWorld(card);
    expect(content.specVersion).toBe('0.8');
    expect(content.characters).toEqual(raw.data.characters);
    expect(content.state).toEqual({ coins: 3 });
    expect(content.stateDefinition).toEqual(raw.data.state);
  });

  it('validates component references and package component paths', () => {
    const raw = worldCardFixture();
    expect(() => parseCard({ ...raw, data: { ...raw.data, ui:{stage_main: 'absent'} } })).toThrow('Component not found');
    expect(() => parseCard({ ...raw, data: { ...raw.data, ui: {components: [{ id: 'intro', path: '../intro.tsx' }]} } })).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({ ...raw, data: { ...raw.data, description: 'plain text' } })).toThrow('INVALID_WORLD_CARD');
  });

  it('validates state definitions and rejects opening overrides without executing when expressions', () => {
    const raw = worldCardFixture();
    expect(() => parseCard({
      ...raw, data: { ...raw.data, state: { global: [{ id: "coins", type: 'number', value: 'invalid', description: '金币', rules: { coins: '按叙事中的交易变化' } }] } },
    })).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({
      ...raw, data: { ...raw.data, characters: [{ ...raw.data.characters[0], load: { when: 'process.exit()' } }] },
    })).toThrow('Unrecognized key: "when"');
    const poisoned = JSON.parse(JSON.stringify(raw));
    poisoned.data.openings[0].initial_state = JSON.parse('{"__proto__":{"polluted":true}}');
    expect(() => parseCard(poisoned)).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({
      ...raw, data: { ...raw.data, openings: [{ ...raw.data.openings[0], state: [{ id: "absent", value: 1 }] }] },
    })).toThrow('Unrecognized key: "state"');
  });
});


describe('author conditional template import', () => {
  it('preserves nested templates and custom placeholders through import and export without reading state', () => {
    const raw = worldCardFixture();
    const source = [
      '{{user.name}} / {{custom.note}}',
      "{% if state.session['not_declared'].value >= 60 %}",
      'Trusted {{state.session[\"not_declared\"].value}}',
      "{% elif state.session['not_declared'].value >= 30 %}",
      '{% if true %}Cautious{% else %}Unused{% endif %}',
      '{% else %}Stranger{% endif %}',
    ].join('\n');
    const card = parseCard({ ...raw, data: { ...raw.data,
      characters: [{ ...raw.data.characters[0], prompt: source }],
      lorebook: { entries: [{ id: 'relationship', prompt: source }] },
    } });
    expect(card.data.characters[0]?.prompt).toBe(source);
    expect(card.data.lorebook?.entries[0]?.prompt).toBe(source);
    const world = cardToWorld(card);
    expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])).toEqual(card);
  });

  it.each([
    ['character', '$.data.characters[0].prompt'],
    ['lore', '$.data.lorebook.entries[0].prompt'],
  ] as const)('reports the %s content field and template line for invalid syntax', (target, path) => {
    const raw = worldCardFixture();
    for (const directive of ['<% } else { %>', '<% if () { %>x<% } %>']) {
      const content = 'First line\n' + directive;
      const parse = () => parseCard({ ...raw, data: { ...raw.data,
        ...(target === 'character'
          ? { characters: [{ ...raw.data.characters[0], prompt: content }] }
          : { lorebook: { entries: [{ id: 'broken', prompt: content }] } }),
      } });
      expect(parse).toThrow(path);
      expect(parse).toThrow('line 2');
    }
  });

  it('leaves opening and presentation text outside conditional template validation', () => {
    const raw = worldCardFixture();
    const literal = 'Literal {% else %} and {{custom.note}}';
    const card = parseCard({ ...raw, data: { ...raw.data,
      presentation: { type: 'markdown', text: literal },
      characters: [{ ...raw.data.characters[0], presentation: { type: 'markdown', text: literal } }],
      openings: [{ ...raw.data.openings[0], content: literal, presentation: { type: 'markdown', text: literal } }],
    } });
    expect(card.data.openings[0]?.content).toBe(literal);
    expect(card.data.presentation).toEqual({ type: 'markdown', text: literal });
    expect(card.data.characters[0]?.presentation).toEqual({ type: 'markdown', text: literal });
    expect(card.data.openings[0]?.presentation).toEqual({ type: 'markdown', text: literal });
  });
});

describe('world content and presentation contract', () => {
  it('round-trips all presentation positions and the message replacement text without changing model content', () => {
    const raw = worldCardFixture();
    const presentation = { type: 'component' as const, component: 'Intro' };
    const card = parseCard({ ...raw, data: { ...raw.data,
      presentation: { type: 'markdown', text: '# World introduction' },
      characters: [{ ...raw.data.characters[0], prompt: 'Model facts {{user.name}}', presentation }],
      openings: [{ ...raw.data.openings[0], presentation }],
      ui: {components: [{ id: 'Intro', path: 'sr-asset://components/Intro.tsx' }],
      message_rules: [{ id: 'display', roles: ['assistant'], pattern: 'BEGIN', replacement: { type: 'markdown', text: '**Start**' } }] },
    } });
    const world = cardToWorld(card);
    expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])).toEqual(card);
    expect(card.data.characters[0]).toMatchObject({ prompt: 'Model facts {{user.name}}', presentation });
    expect(card.data.characters[0]).not.toHaveProperty('content');
    expect(card.data).not.toHaveProperty('description');
  });

  it('rejects deprecated fields instead of silently dropping the author content', () => {
    const raw = worldCardFixture();
    const base = raw.data;
    const invalidData = [
      { ...base, lorebook: { entries: [], oldEntries: [] } },
      { ...base, lorebook: { entries: [{ id: 'lore', prompt: 'Story', keywords: ['lost'] }] } },
      { ...base, lorebook: { entries: [{ id: 'lore', prompt: 'Story', load: { keyword: 'lost' } }] } },
      { ...base, characters: [{ ...base.characters[0], load: { keyword: 'lost' } }] },
      { ...base, description: { type: 'component', component: 'Intro' } },
      { ...base, characters: [{ ...base.characters[0], content: 'Would be silently lost' }] },
      { ...base, characters: [{ ...base.characters[0], description: 'Old introduction' }] },
      { ...base, openings: [{ ...base.openings[0], type: 'component', component: 'Intro' }] },
      { ...base, presentation: 'Old shorthand' },
      { ...base, presentation: { type: 'markdown', content: 'Wrong payload' } },
      { ...base, presentation: { type: 'markdown', text: ' ' } },
      { ...base, components: [] },
      { ...base, ui: { settings: 'sr-asset://components/Setting.tsx' } },
      { ...base, ui: { stage_extensions: [] } },
      { ...base, ui: { message_rules: [{ id: 'bad', roles: ['assistant'], pattern: 'x', replacement: { type: 'markdown', content: 'Old payload' } }] } },
      { ...base, message_render: { rules: [{ id: 'old', roles: ['assistant'], pattern: 'x', replacement: { type: 'markdown', content: 'Old payload' } }] } },
    ];
    for (const data of invalidData) expect(() => parseCard({ ...raw, data })).toThrow('INVALID_WORLD_CARD');
  });

  it.each(['world', 'character', 'opening'] as const)('rejects an unresolved %s presentation reference', slot => {
    const raw = worldCardFixture();
    const presentation = { type: 'component', component: 'Missing' };
    const data = { ...raw.data,
      ...(slot === 'world' ? { presentation } : {}),
      ...(slot === 'character' ? { characters: [{ ...raw.data.characters[0], presentation }] } : {}),
      ...(slot === 'opening' ? { openings: [{ ...raw.data.openings[0], presentation }] } : {}),
    };
    expect(() => parseCard({ ...raw, data })).toThrow('Component not found');
  });
});

it('keeps the SDK and strict world schema aligned, including optional declaration keys', () => {
  type UI = import('@sillyrealms/sdk/stage-ui').WorldUI;
  type CardUI = NonNullable<ReturnType<typeof parseCard>['data']['ui']>;
  expectTypeOf<CardUI>().toEqualTypeOf<{ [K in keyof UI]: UI[K] }>();
  const raw = worldCardFixture();
  for (const ui of [null, [], {stage_main:null}, {components:null}, {message_rules:{rules:[]}},
    {components:[{id:'Intro',component:'inline'}]}, {stage_component:'Main'}, {stage_slots:[],settings:'settings.tsx'}]) {
    expect(() => parseCard({...raw,data:{...raw.data,ui}})).toThrow('$.data.ui');
  }
  expect(() => parseCard({...raw,ui:{}})).toThrow('INVALID_WORLD_CARD');
  for (const key of ['components','message_render','stage_component','stage_extensions','stageComponent','stageExtensions','messageRender']) {
    expect(() => parseCard({...raw,data:{...raw.data,ui:{},[key]:[]}})).toThrow('INVALID_WORLD_CARD');
  }
});
