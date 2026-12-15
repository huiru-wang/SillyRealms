import {ASSET_WRITE_LIMIT, validatePackagePath} from '@sillyrealms/sdk/assets';
import type {ComponentScopes} from './component-scopes';
import type {ModelConfig} from '../features/models/types';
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
function encodeBody(body: object, omitOptionalFields = false): string {
  return JSON.stringify(body, function (key, value) {
    const original = this[key];
    if (omitOptionalFields && original === undefined && !Array.isArray(this)) return undefined;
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
  scopes?: ComponentScopes,
) {
  const base = 'v1/sessions/' + (sessionId ? encodeURIComponent(id(sessionId)) : '');
  const runs = base + '/runs';
  const narrativeRuns = base + '/narrative/runs';
  return {
    async dispatch(method: unknown, input: unknown, signal: AbortSignal) {
      const data = object(input);
      const post = (path: string, body: object) =>
        request(path, { method: 'POST', body: encodeBody(body), signal });
      if (method === 'plugin.data.get' || method === 'plugin.data.list' ||
          method === 'plugin.data.set' || method === 'plugin.data.delete') {
        fields(data, ['token', 'input']);
        if (!scopes) throw Error('API_NOT_ALLOWED');
        const {binding, signal: lifetime} = scopes.resolve(data.token);
        if (binding.kind !== 'plugin' || (sessionId && !binding.instance)) throw Error('API_NOT_ALLOWED');
        const query = sessionId ? '?' + new URLSearchParams({sessionId, instance: binding.instance!}) : '';
        const path = binding.packageId.split('/').map(encodeURIComponent).join('/');
        return request('v1/plugins/' + path + '/data/' + method.slice('plugin.data.'.length) + query, {
          method: 'POST', body: encodeBody(object(data.input)), signal: AbortSignal.any([signal, lifetime]),
        });
      }
      if (method === 'assets.write') {
        fields(data, ['scope','relativePath','file']);
        if (!scopes) throw Error('API_NOT_ALLOWED');
        const {binding, signal: lifetime} = scopes.resolve(data.scope);
        if (typeof data.relativePath !== 'string' || !(data.file instanceof Blob)) throw Error('INVALID_REQUEST');
        if (data.file.size > ASSET_WRITE_LIMIT) throw Error('PAYLOAD_TOO_LARGE');
        const path = validatePackagePath(data.relativePath).split('/').map(encodeURIComponent).join('/');
        const root = binding.kind === 'plugin'
          ? 'plugins/' + binding.packageId.split('/').map(encodeURIComponent).join('/')
          : 'worlds/' + encodeURIComponent(binding.worldId) + '/assets';
        return request<string>('v1/assets/' + root + '/' + path, {
          method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:data.file,
          signal:AbortSignal.any([signal, lifetime]),
        });
      }
      if (method === 'models.describe') {
        fields(data,['modelConfigId','operation']);
        if (data.operation !== 'tts') throw Error('INVALID_REQUEST');
        return request('v1/api-model-configs/' + encodeURIComponent(id(data.modelConfigId)) + '/parameters?operation=tts',{signal});
      }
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
        return {nextCursor: page.nextCursor, hasMore: page.hasMore,
          items: page.items.map(({id, name, providerId, modelId, taskTags}) => ({id, name, providerId, modelId, taskTags}))};
      }
      if (!sessionId && !(typeof method === 'string' && method.startsWith('state.')))
        throw Error('SESSION_UNAVAILABLE');
      switch (method) {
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
        case 'capabilities.tts':
        case 'capabilities.generateImages': {
          const image = method === 'capabilities.generateImages';
          fields(data,['request','scope','timeoutMs']);
          const input = object(data.request);
          fields(input,image ? ['modelConfigId','prompt','references','directory','options','providerOptions'] : ['modelConfigId','text','directory','voiceId','textFormat','options','providerOptions']);
          if (!scopes) throw Error('API_NOT_ALLOWED');
          const {binding,signal:lifetime} = scopes.resolve(data.scope);
          if (binding.kind === 'plugin' && !binding.instance) throw Error('API_NOT_ALLOWED');
          return request(image ? 'v1/capabilities/image' : 'v1/capabilities/tts',{
            method:'POST', body:encodeBody({...input,sessionId,binding,timeoutMs:data.timeoutMs},true),
            signal:AbortSignal.any([signal,lifetime]),
          });
        }
        case 'capabilities.runAgent': {
          fields(data, ['request','scope','timeoutMs','trace']);
          const explicit = object(data.request);
          fields(explicit, ['modelConfigId','context','options']);
          if (!scopes) throw Error('API_NOT_ALLOWED');
          const bound = scopes.resolve(data.scope);
          if (bound.binding.kind === 'plugin' && !bound.binding.instance) throw Error('API_NOT_ALLOWED');
          const trace = data.trace === undefined ? undefined : object(data.trace);
          if (trace) {
            fields(trace, ['commandId','commandExecutionId']);
            if (typeof trace.commandId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(trace.commandId) ||
                typeof trace.commandExecutionId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(trace.commandExecutionId))
              throw Error('INVALID_REQUEST');
          }
          return request('v1/capabilities/agent', {
            method: 'POST',
            signal: AbortSignal.any([signal, bound.signal]),
            body: encodeBody({...explicit, sessionId, binding: bound.binding, trace, timeoutMs: data.timeoutMs}, true),
          });
        }
        case 'session.send':
          fields(data, ['text']);
          if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 100000)
            throw Error('INVALID_TEXT');
          return post(narrativeRuns, {
            input: { text: data.text },
          });
        case 'composer.stop':
          fields(data, ['runId']);
          return post(narrativeRuns + '/' + encodeURIComponent(id(data.runId)) + '/stop', {});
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
