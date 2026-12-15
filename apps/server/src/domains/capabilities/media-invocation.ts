import {randomUUID} from 'node:crypto';
import {parseAssetPath,validatePackagePath} from '@sillyrealms/sdk/assets';
import type {TtsStages,TtsStopReason} from '@sillyrealms/sdk/tts-contract';
import type {ImageStages} from '@sillyrealms/sdk/image-contract';
import type {PluginService} from '../plugins/index.js';
import type {WorldService} from '../worlds/index.js';
import type {SessionService} from '../sessions/index.js';
import type {EventHub} from '../../infrastructure/events/event-hub.js';
import {AppError} from '../../platform/errors.js';
import {resolveStageCaller, type StageBinding} from './caller.js';

export type MediaDependencies = {
  worlds:Pick<WorldService,'captureAssetOwner'>; plugins:Pick<PluginService,'requireStagePlugin'>;
  sessions:Pick<SessionService,'require'>; events:Pick<EventHub,'publish'>;
};
export type ReferenceReader = {
  openReference(path:string, worldId:string, signal:AbortSignal):Promise<{
    body:ReadableStream<Uint8Array>; size:number; mimeType:string;
  }>;
};

export async function readMediaReference(assets:ReferenceReader, path:string, worldId:string, signal:AbortSignal, limit:number) {
  const file = await assets.openReference(path,worldId,signal);
  const reader = file.body.getReader();
  const chunks:Uint8Array[] = [];
  let bytes = 0;
  try {
    if (file.size > limit) throw new AppError('PAYLOAD_TOO_LARGE');
    for (;;) {
      signal.throwIfAborted();
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new AppError('PAYLOAD_TOO_LARGE');
      chunks.push(value);
    }
    return {bytes:Buffer.concat(chunks,bytes), mimeType:file.mimeType};
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function interruption(signal:AbortSignal, operation:'tts'|'image') {
  if (signal.reason?.name === 'TimeoutError') return new AppError(operation === 'tts' ? 'TTS_TIMEOUT' : 'IMAGE_TIMEOUT');
  if (signal.reason === 'server_shutdown') return new AppError('SERVER_SHUTTING_DOWN');
  return new AppError('RUN_STOPPED');
}
export function mediaStopReason(code:AppError['code']):TtsStopReason {
  switch (code) {
    case 'TTS_TIMEOUT': case 'IMAGE_TIMEOUT': return 'timeout';
    case 'SERVER_SHUTTING_DOWN': return 'server_shutdown';
    case 'RUN_STOPPED': return 'cancelled';
    case 'MODEL_OUTPUT_INVALID': return 'invalid_output';
    case 'MODEL_PROXY_CONNECTION_FAILED': case 'PROVIDER_ERROR': return 'provider_error';
    case 'SESSION_NOT_FOUND': case 'STAGE_PLUGIN_UNAVAILABLE': case 'NOT_FOUND':
    case 'WORLD_NOT_FOUND': case 'WORLD_UPDATE_IN_PROGRESS': case 'WORLD_REVISION_CONFLICT': return 'binding_invalid';
    case 'STORAGE_UNAVAILABLE': case 'RESOURCE_CONFLICT': case 'INVALID_REQUEST':
    case 'INVALID_WORLD_PACKAGE_PATH': case 'INVALID_WORLD_DIRECTORY': case 'AMBIGUOUS_WORLD_PACKAGE_PATH': return 'storage_error';
    default: return 'internal_error';
  }
}

type MediaStages = {image: ImageStages; tts: TtsStages};

export function mediaInvocation<Op extends keyof MediaStages>(
  operation:Op, {sessionId,binding,directory = 'generated'}:{sessionId:string; binding:StageBinding; directory?:string},
  signal:AbortSignal, {worlds,plugins,sessions,events}:MediaDependencies,
) {
  const {worldId} = sessions.require(sessionId);
  const caller = resolveStageCaller(binding,worldId,plugins);
  const owner = {kind:caller.kind,id:caller.ownerId};
  const worldCheck = caller.kind === 'world' ? worlds.captureAssetOwner(worldId) : undefined;
  const check = () => {
    if (signal.aborted) throw interruption(signal,operation);
    if (sessions.require(sessionId).worldId !== worldId) throw new AppError('WORLD_REVISION_CONFLICT');
    resolveStageCaller(binding,worldId,plugins);
    worldCheck?.();
  };
  const invocationId = randomUUID();
  const prefix = caller.kind === 'world' ? 'world' : caller.ownerId;
  const destination = directory + '/' + invocationId;
  try {
    validatePackagePath(directory);
    const root = owner.kind === 'world' ? 'worlds/' + owner.id + '/assets/' : 'plugins/' + owner.id + '/';
    parseAssetPath(root + destination + (operation === 'tts' ? '/1.wav' : '/1.webp'));
    if (owner.kind === 'world' && directory.split('/')[0]?.toLowerCase() === 'sr-stage-npm.cjs') throw Error();
  } catch { throw new AppError('INVALID_REQUEST',operation === 'tts' ? '音频目标目录无效' : '图像目标目录无效'); }
  let seq = 0;
  function emit<K extends keyof MediaStages[Op] & string>(phase:K, fields:MediaStages[Op][K]) {
    events.publish(sessionId,{event:prefix + '.' + operation + '.' + phase, data:{...fields, sessionId, invocationId,
      ownerKind:caller.kind, ownerId:caller.ownerId, componentId:caller.componentId, seq:++seq, timestamp:Date.now()}});
  }
  function failure(error:unknown) {
    if (signal.aborted) return interruption(signal,operation);
    return error instanceof AppError ? error : new AppError('INTERNAL_ERROR');
  }
  return {owner, worldId, invocationId, destination, check, emit, failure};
}
