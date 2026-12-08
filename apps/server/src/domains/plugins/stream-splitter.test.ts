import { expect, it } from 'vitest';
import { NarrativeSplitter, splitNarrative } from './stream-splitter.js';

it('projects identical text for every UTF-16 split and preserves final source offsets', () => {
  const tag = '<sr_ext_actions note=">">["试试"]</sr_ext_actions>';
  const raw = '🍜来了' + tag + '雨停了<sr_ext_unknown>x</sr_ext_unknown>。';
  const expected = '🍜来了雨停了。';
  for (let i = 0; i <= raw.length; i++) {
    const splitter = new NarrativeSplitter();
    expect(splitter.push(raw.slice(0, i)) + splitter.push(raw.slice(i))).toBe(expected);
  }
  const result = splitNarrative(raw);
  expect(result.content).toBe(expected);
  expect(result.matches[0]).toEqual({
    tag: 'sr_ext_actions',
    text: tag,
    payload: '["试试"]',
    start: 4,
    end: 4 + tag.length,
  });
});
it.each([
  ['一<sr_ext_actions>未完', '一'],
  ['一<sr_ex', '一'],
  ['一<sr_ext_9', '一<sr_ext_9'],
  ['一<sr_ext_actions>坏</sr_ext_other>块<sr_ext_ok>2</sr_ext_ok>好', '一好'],
  ['<sr_ext_bad x=broken>hi<sr_ext_b>1</sr_ext_b>正常', '<sr_ext_bad x=broken>hi正常'],
])('recovers public text from %s', (raw, expected) => {
  const splitter = new NarrativeSplitter();
  expect(
    raw
      .split('')
      .map((char) => splitter.push(char))
      .join(''),
  ).toBe(expected);
  expect(splitNarrative(raw).content).toBe(expected);
});
