import { ASSET_WRITE_LIMIT, validatePackagePath } from '@sillyrealms/sdk/assets';
import type { ComponentScopes } from './component-scopes';
import type { ModelConfig } from '../features/models/types';
import type { AgentEvent, RunControls } from '@sillyrealms/sdk/agent-contract';
import type { WireEvent } from '../../../../packages/sr-sdk/src/stage-contract.ts';
import { validateAgentRequest, agentDefaultTimeoutMs, agentMaxTimeoutMs } from '@sillyrealms/sdk/agent-contract';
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
  onBusy?: (busy: boolean) => void,
) {
  const threads = 'v1/sessions/' + (sessionId ? encodeURIComponent(id(sessionId)) : '') + '/threads';
  const submitting = new Set<string>();
  let executing = 0;

  function threadPath(target: unknown = 'main') {
    if (!sessionId) throw Error('SESSION_UNAVAILABLE');
    if (typeof target !== 'string' || !target || target.trim() !== target) throw Error('INVALID_ID');
    const safe = target === '.' || target === '..' || target.startsWith('~') ? '~' + target : target;
    return threads + '/' + encodeURIComponent(safe);
  }
  function runPath(threadId: unknown, runId: unknown) {
    return threadPath(threadId) + '/runs/' + encodeURIComponent(id(runId));
  }
  async function submit(
    path: string,
    body: object,
    signal: AbortSignal,
    stream: (event: WireEvent) => void,
    target?: string,
  ) {
    if (target && submitting.has(target)) throw Error('SESSION_NOT_IDLE');
    signal.throwIfAborted();
    let pending = target;
    if (target) {
      submitting.add(target);
      if (++executing === 1) onBusy?.(true);
    }
    try {
      return await request(path, { method: 'POST', body: encodeBody(body, true), signal }, (frame) => {
        // Once accepted, the server owns exclusion. A completion subscriber may
        // legitimately start the next task before this POST reaches its result.
        if (frame.event === 'accepted' && pending) {
          submitting.delete(pending);
          pending = undefined;
        }
        stream(frame);
      });
    } finally {
      if (pending) submitting.delete(pending);
      if (target && --executing === 0) onBusy?.(false);
    }
  }

  return {
    async dispatch(
      method: unknown,
      input: unknown,
      signal: AbortSignal,
      accepted?: RunControls['onAccepted'],
      onEvent?: RunControls['onEvent'],
    ) {
      const data = object(input);
      const post = (path: string, body: object) => request(path, { method: 'POST', body: encodeBody(body), signal });
      if (
        method === 'plugin.data.get' ||
        method === 'plugin.data.list' ||
        method === 'plugin.data.set' ||
        method === 'plugin.data.delete'
      ) {
        fields(data, ['token', 'input']);
        if (!scopes) throw Error('API_NOT_ALLOWED');
        const { binding, signal: lifetime } = scopes.resolve(data.token);
        if (binding.kind !== 'plugin' || (sessionId && !binding.instance)) throw Error('API_NOT_ALLOWED');
        const query = sessionId ? '?' + new URLSearchParams({ sessionId, instance: binding.instance! }) : '';
        const path = binding.packageId.split('/').map(encodeURIComponent).join('/');
        return request('v1/plugins/' + path + '/data/' + method.slice('plugin.data.'.length) + query, {
          method: 'POST',
          body: encodeBody(object(data.input)),
          signal: AbortSignal.any([signal, lifetime]),
        });
      }
      if (method === 'assets.write') {
        fields(data, ['scope', 'relativePath', 'file']);
        if (!scopes) throw Error('API_NOT_ALLOWED');
        const { binding, signal: lifetime } = scopes.resolve(data.scope);
        if (typeof data.relativePath !== 'string' || !(data.file instanceof Blob)) throw Error('INVALID_REQUEST');
        if (data.file.size > ASSET_WRITE_LIMIT) throw Error('PAYLOAD_TOO_LARGE');
        const path = validatePackagePath(data.relativePath).split('/').map(encodeURIComponent).join('/');
        const root =
          binding.kind === 'plugin'
            ? 'plugins/' + binding.packageId.split('/').map(encodeURIComponent).join('/')
            : 'worlds/' + encodeURIComponent(binding.worldId) + '/assets';
        return request<string>('v1/assets/' + root + '/' + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: data.file,
          signal: AbortSignal.any([signal, lifetime]),
        });
      }
      if (method === 'models.describe') {
        fields(data, ['modelConfigId', 'operation']);
        if (data.operation !== 'tts') throw Error('INVALID_REQUEST');
        return request(
          'v1/api-model-configs/' + encodeURIComponent(id(data.modelConfigId)) + '/parameters?operation=tts',
          { signal },
        );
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
          if (!Number.isSafeInteger(data.limit) || Number(data.limit) < 1 || Number(data.limit) > 1000)
            throw Error('INVALID_LIMIT');
          query.set('limit', String(data.limit));
        }
        const page = await request<{ items: ModelConfig[]; nextCursor: string | null; hasMore: boolean }>(
          'v1/api-model-configs?' + query,
          { signal },
        );
        return {
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          items: page.items.map(({ id, name, providerId, modelId, taskTags }) => ({
            id,
            name,
            providerId,
            modelId,
            taskTags,
          })),
        };
      }
      if (
        method === 'agent.run' ||
        method === 'agent.execute' ||
        method === 'agent.complete' ||
        method === 'runData.get' ||
        method === 'runData.set' ||
        method === 'runData.delete'
      ) {
        fields(data, ['scope', 'request', 'timeoutMs']);
        const caller = data.scope === undefined && method === 'agent.run' ? null : scopes?.resolve(data.scope);
        if (caller === undefined) throw Error('API_NOT_ALLOWED');
        const binding = caller?.binding;
        if (sessionId && binding?.kind === 'plugin' && !binding.instance) throw Error('API_NOT_ALLOWED');
        const controls = caller ? AbortSignal.any([signal, caller.signal]) : signal;
        controls.throwIfAborted();
        const args = object(data.request);
        if (method.startsWith('runData.')) {
          const action = method.slice('runData.'.length);
          fields(args, [
            'threadId',
            'runId',
            'key',
            ...(action === 'get' ? [] : ['version']),
            ...(action === 'set' ? ['value'] : []),
          ]);
          const { threadId, runId, ...payload } = args;
          if (action === 'set') encodeBody({ value: args.value });
          return request(runPath(threadId, runId) + '/data/' + action, {
            method: 'POST',
            signal: controls,
            body: encodeBody({ binding, ...payload }, true),
          });
        }
        const complete = method === 'agent.complete';
        validateAgentRequest(method, args);
        if (!sessionId && method !== 'agent.run' && !args.modelConfigId) throw Error('INVALID_REQUEST');
        const timeoutMs = data.timeoutMs === undefined ? agentDefaultTimeoutMs : data.timeoutMs;
        if (
          typeof timeoutMs !== 'number' ||
          !Number.isSafeInteger(timeoutMs) ||
          timeoutMs < 1 ||
          timeoutMs > agentMaxTimeoutMs
        )
          throw Error('INVALID_REQUEST');
        const { threadId, ...payload } = args;
        const formal = method === 'agent.run';
        let receipt: string | undefined;
        const stream = (frame: WireEvent) => {
          controls.throwIfAborted();
          if (frame.event !== 'accepted') {
            onEvent?.(frame as AgentEvent);
            return;
          }
          if (!formal || frame.data.sessionId !== sessionId || frame.data.threadId !== (threadId ?? 'main'))
            throw Error('INVALID_RESPONSE');
          const runId = id(frame.data.runId);
          if (receipt && receipt !== runId) throw Error('INVALID_RESPONSE');
          if (!receipt) accepted?.(runId);
          receipt = runId;
        };
        if (formal) {
          const target = threadPath(threadId);
          const result = await submit(target + '/runs', { ...payload, binding, timeoutMs }, controls, stream, target);
          if (!receipt || result?.runId !== receipt || result.threadId !== (threadId ?? 'main'))
            throw Error('INVALID_RESPONSE');
          return result;
        }
        // Binding history requires a session, but only a formal run reserves a submission slot.
        if (threadId !== undefined) threadPath(threadId);
        return submit(
          complete ? 'v1/agent/complete' : 'v1/agent/execute',
          { ...args, ...(complete ? {} : { binding }), sessionId: sessionId ?? undefined, timeoutMs },
          controls,
          stream,
        );
      }
      if (!sessionId && !(typeof method === 'string' && method.startsWith('state.')))
        throw Error('SESSION_UNAVAILABLE');
      switch (method) {
        case 'threads.create':
          fields(data, ['id']);
          if (data.id === undefined) throw Error('INVALID_ID');
          threadPath(data.id);
          return post(threads, data);
        case 'threads.get':
        case 'threads.delete':
          fields(data, ['id']);
          if (data.id === undefined) throw Error('INVALID_ID');
          return request(threadPath(data.id), { method: method === 'threads.get' ? 'GET' : 'DELETE', signal });
        case 'threads.usage':
          fields(data, ['threadId']);
          return request(threadPath(data.threadId) + '/usage', { signal, cache: 'no-store' });
        case 'runs.stop':
          fields(data, ['threadId', 'runId']);
          await post(runPath(data.threadId, data.runId) + '/stop', {});
          return;
        case 'threads.list':
        case 'runs.query': {
          const listing = method === 'threads.list';
          fields(data, listing ? ['limit', 'cursor'] : ['threadId', 'limit', 'cursor']);
          const query = new URLSearchParams();
          if (data.limit !== undefined) {
            if (!Number.isInteger(data.limit) || Number(data.limit) < 1 || Number(data.limit) > (listing ? 100 : 5))
              throw Error('INVALID_LIMIT');
            query.set('limit', String(data.limit));
          }
          if (data.cursor !== undefined) query.set('cursor', id(data.cursor));
          return request((listing ? threads : threadPath(data.threadId) + '/runs') + '?' + query, {
            signal,
            cache: 'no-store',
          });
        }
        case 'runs.get':
          fields(data, ['threadId', 'runId']);
          return request(runPath(data.threadId, data.runId), { signal });
        case 'capabilities.tts':
        case 'capabilities.generateImages': {
          const image = method === 'capabilities.generateImages';
          fields(data, ['request', 'scope', 'timeoutMs']);
          const input = object(data.request);
          fields(
            input,
            image
              ? ['modelConfigId', 'prompt', 'references', 'directory', 'options', 'providerOptions']
              : ['modelConfigId', 'text', 'directory', 'voiceId', 'textFormat', 'options', 'providerOptions'],
          );
          if (!scopes) throw Error('API_NOT_ALLOWED');
          const { binding, signal: lifetime } = scopes.resolve(data.scope);
          if (binding.kind === 'plugin' && !binding.instance) throw Error('API_NOT_ALLOWED');
          return request(image ? 'v1/capabilities/image' : 'v1/capabilities/tts', {
            method: 'POST',
            body: encodeBody({ ...input, sessionId, binding, timeoutMs: data.timeoutMs }, true),
            signal: AbortSignal.any([signal, lifetime]),
          });
        }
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
