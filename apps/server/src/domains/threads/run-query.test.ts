import { expect, it } from 'vitest';
import { runQuery } from './run-query.js';
import { encodeCursor } from '../../platform/http/pagination.js';

it('accepts bounded run cursors and rejects sequence-based pagination', () => {
  expect(runQuery('one', {})).toEqual({});
  expect(() => runQuery('one', { limit: '5', afterSeq: '23' })).toThrow();
  const cursor = encodeCursor('runs:one', { beforeSeq: 19 });
  expect(runQuery('one', { cursor })).toEqual({ beforeSeq: 19 });
  expect(() => runQuery('two', { cursor })).toThrow();
  expect(() => runQuery('one', { cursor, afterSeq: '0' })).toThrow();
  expect(runQuery('one', { limit: '1' })).toEqual({ limit: 1 });
  for (const limit of ['0', '1.5', '6', '100', 'five']) expect(() => runQuery('one', { limit })).toThrow();
  for (const afterSeq of ['-1', '1.2', '', 'Infinity', '9007199254740992']) {
    expect(() => runQuery('one', { afterSeq })).toThrow();
  }
});
