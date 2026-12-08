import type {ModelConfig, ModelCatalog} from '../features/models/types';
import { api } from '../api.ts';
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
  sessionId: string | null,
  worldId: string | null,
  request = api,
  pluginIds: ReadonlySet<string> = new Set(),
) {
  const base = 'v1/sessions/' + (sessionId ? encodeURIComponent(id(sessionId)) : '');
  const runs = base + '/narrative/runs';
  let catalog: ModelCatalog | undefined;
  let assistId: string | null = null;
  function pluginPath(value: unknown) {
    const pluginId = id(value);
    if (!pluginIds.has(pluginId)) throw Error('API_NOT_ALLOWED');
    return 'v1/plugins/' + pluginId.split('/').map(encodeURIComponent).join('/');
  }
  return {
    async dispatch(method: unknown, input: unknown, signal: AbortSignal) {
      const data = object(input);
      const post = (path: string, body: object) =>
        request(path, { method: 'POST', body: encodeBody(body), signal });
      if (method === 'models.list') {
        fields(data, ['task', 'cursor', 'limit']);
        const query = new URLSearchParams();
        for (const key of ['task', 'cursor']) {
          if (data[key] === undefined) continue;
          if (typeof data[key] !== 'string' || !data[key]) throw Error('INVALID_REQUEST');
          query.set(key, data[key]);
        }
        if (data.limit !== undefined) {
          if (!Number.isSafeInteger(data.limit) || Number(data.limit) < 1 || Number(data.limit) > 1000) throw Error('INVALID_LIMIT');
          query.set('limit', String(data.limit));
        }
        const page = await request<{items: ModelConfig[]; nextCursor: string | null; hasMore: boolean}>(
          'v1/api-model-configs?' + query, {signal});
        if (data.task === 'text-to-speech' && page.items.length && !catalog)
          catalog = await request<ModelCatalog>('v1/providers/models', {signal});
        return {nextCursor: page.nextCursor, hasMore: page.hasMore, items: page.items.map(({id,name,providerId,modelId,taskTags}) => {
          const tts = data.task === 'text-to-speech' && catalog?.items.find(group => group.providerId === providerId)
            ?.models.find(model => model.modelId === modelId)?.tts;
          return {id, name, providerId, modelId, taskTags, ...(tts && {tts})};
        })};
      }
      if (!sessionId && !(typeof method === 'string' && (method.startsWith('plugin.kv.') || method.startsWith('state.'))))
        throw Error('SESSION_UNAVAILABLE');
      switch (method) {
        case 'plugin.runData.getRecord': {
          fields(data, ['pluginId', 'runId']);
          return post(pluginPath(data.pluginId) + '/run-data/query', { sessionId, runId: id(data.runId) });
        }
        case 'plugin.kv.delete':
        case 'plugin.kv.get':
        case 'plugin.kv.list':
        case 'plugin.kv.set': {
          const field = method === 'plugin.kv.list' ? 'pattern' : 'key';
          const writing = method === 'plugin.kv.set';
          fields(data, writing ? ['pluginId', 'key', 'value'] : ['pluginId', field]);
          const path = pluginPath(data.pluginId) + '/kv';
          const key = data[field];
          if (typeof key !== 'string' || !key.length || key.length > 256) throw Error('INVALID_REQUEST');
          const query = new URLSearchParams(sessionId ? {sessionId} : {});
          if (writing) return request(path + '?' + query, {method: 'PUT', body: encodeBody({key, value: data.value}), signal});
          query.set(field, key);
          return request(path + '?' + query, {method: method === 'plugin.kv.delete' ? 'DELETE' : undefined, signal, cache: 'no-store'});
        }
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
          fields(data, []);
          return request(runs + '/regenerate', { method: 'POST', signal });
        case 'composer.stop':
          fields(data, ['runId', 'assistantEntryId']);
          return post(runs + '/' + encodeURIComponent(id(data.runId)) + '/stop', {
            assistantEntryId: id(data.assistantEntryId),
          });
        case 'assist.start': {
          fields(data, ['requestId', 'draftText']);
          if (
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
          fields(target, target.scope === 'run' ? ['scope', 'runId'] : ['scope']);
          let owner: object;
          switch (target.scope) {
            case 'global':
              if (!worldId) throw Error('WORLD_UNAVAILABLE');
              owner = { scope: 'global', worldId };
              break;
            case 'session':
              if (!sessionId) throw Error('SESSION_UNAVAILABLE');
              owner = { scope: 'session', sessionId };
              break;
            case 'run':
              if (!sessionId) throw Error('SESSION_UNAVAILABLE');
              owner = { scope: 'run', sessionId, ...(target.runId === undefined ? {} : { runId: id(target.runId) }) };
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
