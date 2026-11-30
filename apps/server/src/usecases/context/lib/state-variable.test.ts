import { expect, it } from 'vitest';
import { parseStateReference } from '@sillyrealms/sdk/state-reference';
import { readStateVariable } from './state-variable.js';

it('selects visible records by ID and reads only public fields and own nested values', () => {
  const records = { global: [], session: [], message: [
    { id: '店', type: 'json', value: { dishes: ['面'], open: false }, description: 'menu' },
    { id: '天气', type: 'json', value: null, description: 'weather' },
  ] };
  const read = (selector: string) => readStateVariable(parseStateReference('state.message' + selector), records);
  expect(read("['店'].value.dishes[0]")).toBe('面');
  expect(read("['店'].value.open")).toBe('false');
  expect(read("['天气'].value")).toBe('null');
  expect(read("['未知'].value")).toBe('');
  expect(JSON.parse(read("[*].rules"))).toEqual([null, null]);
  expect(JSON.parse(read("['天气','店'].id"))).toEqual(['天气','店']);
  expect(JSON.parse(read("['店']"))).toEqual(records.message[0]);
  for (const selector of ["['店.dishes']", "['店'].load", "['店'].value.constructor"])
    expect(() => read(selector)).toThrow();
});
