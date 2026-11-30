import { describe, expect, it } from 'vitest';
import { cardToWorld, parseCard, worldToCard } from './parser.js';
import { worldCardFixture } from './test-fixtures.js';

describe('world card protocol', () => {
  it('accepts ordered current records and rejects ambiguous or obsolete state shapes', () => {
    const raw = worldCardFixture();
    const root = { id: '天气', type: 'json', value: { key: 0, initial: false }, description: '天气' };
    const withState = (state: unknown) => ({ ...raw, data: { ...raw.data, state } });
    expect(parseCard(withState({ global: [root], message: [root] })).data.state?.message).toEqual([root]);
    for (const state of [
      { schema_version: 2, scopes: {} }, { message: { 天气: root } },
      { message: [root, root] }, { message: [{ ...root, scope: 'message' }] },
      { message: [{ ...root, initial: null }] }, { message: [{ ...root, id: '天气.当前' }] },
    ]) expect(() => parseCard(withState(state))).toThrow('$.data.state');
    expect(() => parseCard({ ...raw, spec_version: '0.2' })).toThrow('$.spec_version');
    for (const patch of [
      { initial_state: {} }, { state: [{ key: '天气', value: null }] },
      { state: [{ id: '天气', value: null }, { id: '天气', value: false }] },
    ]) {
      const card = withState({ message: [root] });
      expect(() => parseCard({ ...card, data: { ...card.data, openings: [{ ...raw.data.openings[0], ...patch }] } }))
        .toThrow('$.data.openings[0]');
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
    const content = '{% if false %}' + token + '{% endif %}';
    const field = data.state.global[0]!;
    const withField = (changes: Partial<typeof field>) => ({ ...data.state, global: [{ ...field, ...changes }] });
    const cases = [
      ['characters[0].content', { characters: [{ ...data.characters[0], content }] }],
      ['lorebook.entries[0].content', { lorebook: { entries: [{ id: 'dock', content }] } }],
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

  it('preserves optional sprite metadata and permits the same sprite ID in different characters', () => {
    const raw = worldCardFixture();
    const sprites = [
      { id: 'default', asset: 'https://images.example/alice/default.webp', description: '平静站立' },
      { id: 'smile', asset: 'sr-asset://assets/alice/smile.webp', description: '微笑' },
    ];
    const card = parseCard({ ...raw, data: { ...raw.data, characters: [
      { ...raw.data.characters[0], sprites },
      { id: 'bob', name: 'Bob', sprites: [{ ...sprites[0], asset: 'http://images.example/bob.webp' }] },
      { id: 'carol', name: 'Carol', sprites: [] },
      { id: 'dave', name: 'Dave' },
    ] } });
    expect(card.data.characters[0]?.sprites).toEqual(sprites);
    expect(cardToWorld(card).characters).toEqual(card.data.characters);
    expect(card.data.characters[2]?.sprites).toEqual([]);
    expect(card.data.characters[3]).not.toHaveProperty('sprites');
  });

  it('rejects invalid sprite declarations at their character field', () => {
    const raw = worldCardFixture();
    const sprite = { id: 'default', asset: 'https://images.example/alice.webp', description: '平静' };
    const invalid = [
      [{ ...sprite, id: 'smile' }],
      [sprite, { ...sprite }],
      [{ ...sprite, id: ' ' }],
      [{ ...sprite, description: ' ' }],
      [{ ...sprite, asset: '' }],
      [{ ...sprite, asset: 'file:///private/picture.webp' }],
      [{ ...sprite, asset: 'data:image/png;base64,AQ==' }],
      [{ ...sprite, asset: 'assets/picture.webp' }],
      [{ ...sprite, asset: 'sr-asset://components/picture.webp' }],
      [{ ...sprite, asset: 'sr-asset://assets/../secret' }],
      [{ ...sprite, asset: 'https://' }],
      [{ ...sprite, position: 'left' }],
      null,
    ];
    for (const sprites of invalid) {
      expect(() => parseCard({ ...raw, data: { ...raw.data,
        characters: [{ ...raw.data.characters[0], sprites }],
      } })).toThrow('$.data.characters[0].sprites');
    }
  });

  it('accepts optional and partial rule maps and rejects malformed entries at import', () => {
    const raw = worldCardFixture();
    const parse = (fields: object) => parseCard({ ...raw, data: { ...raw.data,
      state: { message: [{ id: "bag", type: 'json', value: { items: [], gold: 5 }, description: 'Bag', ...fields }] },
      openings: [{ ...raw.data.openings[0], state: [{ id: "bag", value: { items: [{ extra: 1 }] } }] }],
    } });
    for (const fields of [{}, { rules: {} }, { rules: { 'bag.gold': 'Gold' } }]) {
      expect(parse(fields).data.state?.message?.[0]).toMatchObject(fields);
    }
    for (const rules of [null, [], 'text', { bag: 1 }, { bag: ' ' }, { 'other.gold': 'Gold' }, { 'bag.items[0]': 'Item' }]) {
      expect(() => parse({ rules })).toThrow('INVALID_WORLD_CARD');
    }
  });

  it('accepts the current spec_version and rejects the retired spec marker', () => {
    const raw = worldCardFixture();
    const card = parseCard(raw);
    expect(() => parseCard({ ...raw, spec: 'world_card' })).toThrow('INVALID_WORLD_CARD');
    expect(card).toEqual(raw);
    expect(card).not.toHaveProperty('spec');
    const content = cardToWorld(card);
    expect(content.specVersion).toBe('0.3');
    expect(content.characters).toEqual(raw.data.characters);
    expect(content.state).toEqual({ coins: 3 });
    expect(content.stateDefinition).toEqual(raw.data.state);
  });

  it('validates component references and package component paths', () => {
    const raw = worldCardFixture();
    expect(() => parseCard({ ...raw, data: { ...raw.data, stage_component: 'absent' } })).toThrow('Component not found');
    expect(() => parseCard({ ...raw, data: { ...raw.data, components: [{ id: 'intro', path: '../intro.tsx' }] } })).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({ ...raw, data: { ...raw.data, description: 'plain text' } })).toThrow('INVALID_WORLD_CARD');
  });

  it('validates state definitions and opening values without executing when expressions', () => {
    const raw = worldCardFixture();
    expect(() => parseCard({
      ...raw, data: { ...raw.data, state: { global: [{ id: "coins", type: 'number', value: 'invalid', description: '金币', rules: { coins: '按叙事中的交易变化' } }] } },
    })).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({
      ...raw, data: { ...raw.data, characters: [{ ...raw.data.characters[0], load: { when: 'process.exit()' } }] },
    })).toThrow('Unsupported when expression');
    const poisoned = JSON.parse(JSON.stringify(raw));
    poisoned.data.openings[0].initial_state = JSON.parse('{"__proto__":{"polluted":true}}');
    expect(() => parseCard(poisoned)).toThrow('INVALID_WORLD_CARD');
    expect(() => parseCard({
      ...raw, data: { ...raw.data, openings: [{ ...raw.data.openings[0], state: [{ id: "absent", value: 1 }] }] },
    })).toThrow('STATE_NOT_FOUND');
  });
});


describe('author conditional template import', () => {
  it('preserves nested templates and custom placeholders through import and export without reading state', () => {
    const raw = worldCardFixture();
    const source = [
      '{{user.name}} / {{custom.note}}',
      "{% if state.message['not_declared'].value >= 60 %}",
      'Trusted {{state.message[\"not_declared\"].value}}',
      "{% elif state.message['not_declared'].value >= 30 %}",
      '{% if true %}Cautious{% else %}Unused{% endif %}',
      '{% else %}Stranger{% endif %}',
    ].join('\n');
    const card = parseCard({ ...raw, data: { ...raw.data,
      characters: [{ ...raw.data.characters[0], content: source }],
      lorebook: { entries: [{ id: 'relationship', content: source }] },
    } });
    expect(card.data.characters[0]?.content).toBe(source);
    expect(card.data.lorebook?.entries[0]?.content).toBe(source);
    const world = cardToWorld(card);
    expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])).toEqual(card);
  });

  it.each([
    ['character', '$.data.characters[0].content'],
    ['lore', '$.data.lorebook.entries[0].content'],
  ] as const)('reports the %s content field and template line for invalid syntax', (target, path) => {
    const raw = worldCardFixture();
    for (const directive of ['{% else %}', '{% if process.exit() %}x{% endif %}']) {
      const content = 'First line\n' + directive;
      const parse = () => parseCard({ ...raw, data: { ...raw.data,
        ...(target === 'character'
          ? { characters: [{ ...raw.data.characters[0], content }] }
          : { lorebook: { entries: [{ id: 'broken', content }] } }),
      } });
      expect(parse).toThrow(path);
      expect(parse).toThrow('line 2, column 1');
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
      characters: [{ ...raw.data.characters[0], content: 'Model facts {{user.name}}', presentation }],
      openings: [{ ...raw.data.openings[0], presentation }],
      components: [{ id: 'Intro', component: 'export default ()=>null' }],
      message_render: { rules: [{ id: 'display', roles: ['assistant'], pattern: 'BEGIN', replacement: { type: 'markdown', text: '**Start**' } }] },
    } });
    const world = cardToWorld(card);
    expect(worldToCard({ ...world, tags: world.tags ?? [] } as Parameters<typeof worldToCard>[0])).toEqual(card);
    expect(card.data.characters[0]).toMatchObject({ content: 'Model facts {{user.name}}', presentation });
    expect(card.data.characters[0]).not.toHaveProperty('prompt');
    expect(card.data).not.toHaveProperty('description');
  });

  it('rejects deprecated fields instead of silently dropping the author content', () => {
    const raw = worldCardFixture();
    const base = raw.data;
    const invalidData = [
      { ...base, lorebook: { entries: [], oldEntries: [] } },
      { ...base, lorebook: { entries: [{ id: 'lore', content: 'Story', keywords: ['lost'] }] } },
      { ...base, lorebook: { entries: [{ id: 'lore', content: 'Story', load: { keyword: 'lost' } }] } },
      { ...base, characters: [{ ...base.characters[0], load: { keyword: 'lost' } }] },
      { ...base, description: { type: 'component', component: 'Intro' } },
      { ...base, characters: [{ ...base.characters[0], prompt: 'Would be silently lost' }] },
      { ...base, characters: [{ ...base.characters[0], description: 'Old introduction' }] },
      { ...base, openings: [{ ...base.openings[0], type: 'component', component: 'Intro' }] },
      { ...base, presentation: 'Old shorthand' },
      { ...base, presentation: { type: 'markdown', content: 'Wrong payload' } },
      { ...base, presentation: { type: 'markdown', text: ' ' } },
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
