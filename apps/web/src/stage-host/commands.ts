import { api } from '../api.ts';
import type { SessionCapabilities } from '../../../../packages/sr-sdk/src/stage-contract.ts';
import { statePathParts } from '@sillyrealms/sdk/state-validation';

function object(input: unknown): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    throw Error('INVALID_REQUEST');
  return input as Record<string, unknown>;
}
// Preserve JSON values across structured clone and HTTP, including per-row Server validation.
function encodeBody(body: object): string {
  return JSON.stringify(body, function (key, value) {
    const original = this[key];
    if (
      original === null ||
      typeof original === 'string' ||
      typeof original === 'boolean' ||
      Number.isFinite(original) ||
      Array.isArray(original)
    )
      return value;
    object(original);
    return value;
  });
}
function fields(input: Record<string, unknown>, keys: string[]) {
  if (Object.keys(input).some((key) => !keys.includes(key))) throw Error('INVALID_REQUEST');
}
function id(input: unknown) {
  if (typeof input !== 'string' || !input.trim() || input !== input.trim() || input === '.' || input === '..')
    throw Error('INVALID_ID');
  return input;
}
export function sessionOperations(
  sessionId: string,
  worldId: string,
  getCapabilities: () => SessionCapabilities,
  request = api
) {
  const base = 'v1/sessions/' + encodeURIComponent(id(sessionId));
  const runs = base + '/narrative/runs';
  let assistId: string | null = null;
  return {
    async dispatch(method: unknown, input: unknown, signal: AbortSignal) {
      const data = object(input);
      const post = (path: string, body: object) =>
        request(path, { method: 'POST', body: encodeBody(body), signal });
      switch (method) {
        case 'session.read':
          fields(data, []);
          return getCapabilities();
        case 'runs.query': {
          fields(data, ['limit', 'cursor']);
          const query = new URLSearchParams();
          if (data.limit !== undefined) {
            if (!Number.isInteger(data.limit) || Number(data.limit) < 1 || Number(data.limit) > 5)
              throw Error('INVALID_LIMIT');
            query.set('limit', String(data.limit));
          }
          if (data.cursor !== undefined) query.set('cursor', id(data.cursor));
          return request(runs + '?' + query, { signal, cache: 'no-store' });
        }
        case 'runs.get':
          fields(data, ['runId']);
          return request(runs + '/' + encodeURIComponent(id(data.runId)), { signal });
        case 'session.send':
          fields(data, ['text', 'expectedTipEntryId']);
          if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 100000)
            throw Error('INVALID_TEXT');
          return post(runs, {
            input: { text: data.text },
            expectedTipEntryId: data.expectedTipEntryId === null ? null : id(data.expectedTipEntryId),
          });
        case 'composer.regenerate':
          fields(data, ['runId', 'expectedAssistantEntryId', 'expectedTipEntryId']);
          return post(runs + '/regenerate', {
            runId: id(data.runId),
            expectedAssistantEntryId: id(data.expectedAssistantEntryId),
            expectedTipEntryId: id(data.expectedTipEntryId),
          });
        case 'composer.stop':
          fields(data, ['runId', 'assistantEntryId']);
          return post(runs + '/' + encodeURIComponent(id(data.runId)) + '/stop', {
            assistantEntryId: id(data.assistantEntryId),
          });
        case 'assist.start': {
          fields(data, ['requestId', 'draftText']);
          if (
            !getCapabilities().replyAssist ||
            typeof data.draftText !== 'string' ||
            data.draftText.length > 100000
          )
            throw Error('INVALID_ASSIST_REQUEST');
          const current = id(data.requestId);
          assistId = current;
          try {
            return await post(base + '/reply-assist', data);
          } catch (error) {
            if (assistId === current) assistId = null;
            throw error;
          }
        }
        case 'assist.stop':
          fields(data, ['requestId']);
          if (assistId === null || assistId !== data.requestId) throw Error('REPLY_ASSIST_NOT_FOUND');
          return post(base + '/reply-assist/' + encodeURIComponent(assistId) + '/stop', {});
        case 'state.query':
        case 'state.update': {
          const querying = method === 'state.query';
          fields(data, ['target', querying ? 'paths' : 'updates']);
          const target = object(data.target);
          fields(target, target.scope === 'message' ? ['scope', 'entryId'] : ['scope']);
          let owner: object;
          switch (target.scope) {
            case 'global':
              owner = { scope: 'global', worldId };
              break;
            case 'session':
              owner = { scope: 'session', sessionId };
              break;
            case 'message':
              owner = { scope: 'message', sessionId, entryId: id(target.entryId) };
              break;
            default:
              throw Error('INVALID_STATE_SCOPE');
          }
          if (querying) {
            if (
              data.paths !== undefined &&
              (!Array.isArray(data.paths) || data.paths.some((p) => typeof p !== 'string' || !statePathParts(p)))
            )
              throw Error('INVALID_STATE_PATH');
            return post('v1/state/query', data.paths === undefined ? owner : { ...owner, paths: data.paths });
          }
          if (!Array.isArray(data.updates)) throw Error('INVALID_STATE_UPDATES');
          return post('v1/state/update', { ...owner, updates: data.updates });
        }
        default:
          throw Error('API_NOT_ALLOWED');
      }
    },
  };
}
