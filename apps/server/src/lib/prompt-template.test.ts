import { expect, it } from 'vitest';
import { parsePromptTemplate } from './prompt-template.js';

it.each(['state.bad.name', 'state.global.constructor', "state.message['场景.故事日']", "state.message['场景'].min"])(
  'rejects invalid state selector %s at both template entry points', name => {
    for (const mode of ['author', 'preset'] as const)
      expect(() => parsePromptTemplate('{{' + name + '}}', ['user.name'], mode)).toThrow('状态变量路径无效');
  });

it('preserves unknown author text and recognizes a later state record', () => {
  const prefix = '{{custom}} {{unclosed ';
  expect(parsePromptTemplate(prefix + "{{state.session['人设'].value.姓名}}", ['user.name'], 'author')).toEqual([
    { type: 'text', value: prefix },
    { type: 'state', scope: 'session', ids: ['人设'], multiple: false, parts: ['value', '姓名'] },
  ]);
});

it('keeps template delimiters inside a quoted state ID', () => {
  const token = "{{state.message['雨}}云'].value}}";
  expect(parsePromptTemplate(token, [])).toEqual([
    { type: 'state', scope: 'message', ids: ['雨}}云'], multiple: false, parts: ['value'] },
  ]);
});

it.each(["characters[0]", "characters['x'].load", "characters[*].sprites.asset",
  "characters[*].sprites[*].asset", "characters[*].sprites[*].description.extra",
  "characters.others", "characters[foo]", "characters['']", "characters[*].constructor"])(
  'rejects invalid character selector %s in a preset', name => {
    expect(() => parsePromptTemplate('{{' + name + '}}', [])).toThrow('角色路径无效');
  });

it('reads punctuation and escaped quotes in literal IDs and leaves character paths in author prose literal', () => {
  const token = String.raw`{{characters['x.}},[{{','a\'b','a\'b'].sprites["s\\s"].description}}`;
  expect(parsePromptTemplate(token, [])).toEqual([{ type: 'characters',
    characters: { ids: ['x.}},[{{', "a'b"], multiple: true }, field: 'sprites',
    sprites: { ids: ['s\\s'], multiple: false }, spriteField: 'description' }]);
  const author = token + ' {{user.id}}';
  expect(parsePromptTemplate(author, ['user.name'], 'author')).toEqual([{ type: 'text', value: author }]);
});

it('preserves an unfinished unknown author placeholder before a supported identity reference', () => {
  expect(parsePromptTemplate("{{characters['unfinished {{user.name}}", ['user.name'], 'author')).toEqual([
    { type: 'text', value: "{{characters['unfinished " }, { type: 'variable', name: 'user.name' },
  ]);
});

it.each(['context.messages.compaction', 'context.summary', 'context.messages.compaction[0]',
  'context.messages[0].timestamp', 'context.messages[-1]', 'context.messages[0.5]', 'context.messages[9007199254740992]',
  'context.messages[1].id', 'context.messages.assistant.content', 'lorebook.entries[0]', 'lorebook.entries[*].load',
  'lorebook.entries.content', 'history.messages', 'history.summary', 'input.text', 'world.lore'])(
  'rejects unsupported v3 template path %s', path => {
    expect(() => parsePromptTemplate('{{' + path + '}}', [])).toThrow('INVALID_NARRATIVE_TEMPLATE');
  });

it('keeps literal delimiters in lore IDs and limits new variables to preset source', () => {
  const token = "{{lorebook.entries['x}},y','x}},y'].title}}";
  expect(parsePromptTemplate(token, [])).toEqual([{ type: 'lorebook', entries: { ids: ['x}},y'], multiple: true }, field: 'title' }]);
  const source = token + ' {{context.messages[0]}} {{user.input}}';
  expect(parsePromptTemplate(source, ['user.name'], 'author')).toEqual([{ type: 'text', value: source }]);
});
