import {ASSET_WRITE_LIMIT, validatePackagePath} from '@sillyrealms/sdk/assets';
import type {ComponentScopes} from './component-scopes';
import type {ModelConfig} from '../features/models/types';
import type {AgentEvent, RunControls} from '@sillyrealms/sdk/agent-contract';
import type {WireEvent} from '../../../../packages/sr-sdk/src/stage-contract.ts';
import {agentDefaultTimeoutMs, agentMaxTimeoutMs} from '@sillyrealms/sdk/agent-contract';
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
  const thread = 'v1/threads/' + (sessionId ? encodeURIComponent(id(sessionId)) : '');
  const runs = thread + '/runs';
  const runPath = (runId: unknown) => 'v1/runs/' + encodeURIComponent(id(runId));
  let submitting = false;

  async function submit(path: string, body: object, signal: AbortSignal, stream?: (event:WireEvent) => void) {
    const onThread = path === runs;
    if (onThread && submitting) throw Error('SESSION_NOT_IDLE');
    signal.throwIfAborted();
    if (onThread) submitting = true;
    try {
      return await request(path, {method:'POST', body:encodeBody(body, true), signal}, stream);
    } finally {
      if (onThread) submitting = false;
    }
  }

  return {
    async dispatch(method: unknown, input: unknown, signal: AbortSignal, accepted?: RunControls['onAccepted'], onEvent?: RunControls['onEvent']) {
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
      if (typeof method === 'string' && ['agent.execute','thread.run','thread.getContext','runs.start','runs.read',
        'runs.stop','runData.get','runData.set','runData.delete'].includes(method)) {
        fields(data, ['scope', 'request', 'timeoutMs']);
        if (!scopes) throw Error('API_NOT_ALLOWED');
        const {binding, signal:lifetime} = scopes.resolve(data.scope);
        if (sessionId && binding.kind === 'plugin' && !binding.instance) throw Error('API_NOT_ALLOWED');
        const controls = AbortSignal.any([signal, lifetime]);
        controls.throwIfAborted();
        const source = sessionId ? {binding, sessionId} : {binding};
        const args = object(data.request);
        if (method.startsWith('thread.') && !sessionId) throw Error('SESSION_UNAVAILABLE');
        if (method === 'thread.getContext') {
          fields(args, []);
          return request(thread + '/context', {signal: controls, cache:'no-store'});
        }
        if (method === 'runs.read' || method === 'runs.stop') {
          fields(args, ['runId']);
          const path = runPath(args.runId);
          if (method === 'runs.read') return request(path, {signal: controls, cache:'no-store'});
          await request(path + '/stop', {method:'POST', signal:controls, body:'{}'});
          return;
        }
        if (method.startsWith('runData.')) {
          const action = method.slice('runData.'.length);
          fields(args, ['runId','key', ...(action === 'get' ? [] : ['version']), ...(action === 'set' ? ['value'] : [])]);
          const {runId, ...payload} = args;
          if (action === 'set') encodeBody({value: args.value});
          return request(runPath(runId) + '/data/' + action, {
            method:'POST', signal:controls, body:encodeBody({...source,...payload}, true),
          });
        }
        fields(args, ['agentId','modelConfigId','input','options', ...(method === 'thread.run' ? [] : ['context'])]);
        const timeoutMs = data.timeoutMs === undefined ? agentDefaultTimeoutMs : data.timeoutMs;
        if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > agentMaxTimeoutMs)
          throw Error('INVALID_REQUEST');
        // The server enforces timeoutMs and returns partial usage. The bridge bounds a missing response.
        const stream = (frame:WireEvent) => {
          controls.throwIfAborted();
          if (frame.event === 'accepted') accepted?.(id(frame.data.runId));
          else onEvent?.(frame as AgentEvent);
        };
        if (method === 'thread.run') return submit(runs, {...args,binding,timeoutMs}, controls, stream);
        const path = method === 'agent.execute' ? 'v1/agent/execute' : 'v1/runs';
        return submit(path, {...args,...source,timeoutMs}, controls, stream);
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
        case 'session.send':
          fields(data, ['text']);
          if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 100000)
            throw Error('INVALID_TEXT');
          return submit(runs, {input:data.text}, signal);
        case 'composer.stop':
          fields(data, ['runId']);
          return post(runPath(data.runId) + '/stop', {});
        case 'state.query':
        case 'state.update': {
          const querying = method === 'state.query';
          fields(data, ['target', querying ? 'paths' : 'updates']);
          const target = object(data.target);
          fields(target, ['scope']);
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
