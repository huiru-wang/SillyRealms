import { AppError } from '../../platform/errors.js';
import { decodeCursor } from '../../platform/http/pagination.js';
import type { RunOptions } from './run.js';

export function runQuery(sessionId: string, query: Record<string, string | undefined>): RunOptions {
  if (
    Object.keys(query).some((key) => key !== 'limit' && key !== 'cursor') ||
    (query.limit !== undefined && !/^[1-5]$/.test(query.limit))
  )
    throw new AppError('INVALID_REQUEST');
  const options: RunOptions = {};
  if (query.limit !== undefined) options.limit = Number(query.limit);
  if (query.cursor !== undefined) {
    const position = decodeCursor(query.cursor, 'runs:' + sessionId);
    const key = position.beforeSeq;
    if (Object.keys(position).length !== 1 || typeof key !== 'number' || !Number.isSafeInteger(key) || key < 1)
      throw new AppError('INVALID_REQUEST');
    options.beforeSeq = key;
  }
  return options;
}
