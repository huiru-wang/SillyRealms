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
