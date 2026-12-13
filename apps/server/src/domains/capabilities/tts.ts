import {randomUUID} from 'node:crypto';
import {parseAssetPath,validatePackagePath} from '@sillyrealms/sdk/assets';
import {ttsFileLimit,type TtsResult,type TtsStages,type TtsStopReason} from '@sillyrealms/sdk/tts-contract';
import type {createModelOps} from '../models/index.js';
import type {PluginService} from '../plugins/index.js';
import type {WorldService} from '../worlds/index.js';
import type {SessionService} from '../sessions/index.js';
import type {EventHub} from '../../infrastructure/events/event-hub.js';
import {AppError} from '../../platform/errors.js';
import {resolveStageCaller} from './caller.js';
import type {TtsSubmission} from './tts-request.js';

type Assets = {
  openReference(path:string, worldId:string, signal:AbortSignal):Promise<{
    body:ReadableStream<Uint8Array>; size:number; mimeType:string;
  }>;
  write(owner:{kind:'world'|'plugin'; id:string}, path:string, bytes:Uint8Array,
    signal:AbortSignal, check:() => void):Promise<string>;
};
type Dependencies = {
  assets:Assets; modelOps:Pick<ReturnType<typeof createModelOps>,'prepare'|'synthesizeSpeech'>;
  worlds:Pick<WorldService,'captureAssetOwner'>; plugins:Pick<PluginService,'requireStagePlugin'>;
  sessions:Pick<SessionService,'require'>; events:Pick<EventHub,'publish'>;
};

async function readAudio(assets:Assets, path:string, worldId:string, signal:AbortSignal) {
  const file = await assets.openReference(path,worldId,signal);
  const reader = file.body.getReader();
  const chunks:Uint8Array[] = [];
  let bytes = 0;
  try {
    if (file.size > ttsFileLimit) throw new AppError('PAYLOAD_TOO_LARGE');
    for (;;) {
      signal.throwIfAborted();
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > ttsFileLimit) throw new AppError('PAYLOAD_TOO_LARGE');
      chunks.push(value);
    }
    return {bytes:Buffer.concat(chunks,bytes), mimeType:file.mimeType};
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function interruption(signal:AbortSignal) {
  if (signal.reason?.name === 'TimeoutError') return new AppError('TTS_TIMEOUT');
  if (signal.reason === 'server_shutdown') return new AppError('SERVER_SHUTTING_DOWN');
  return new AppError('RUN_STOPPED');
}
function reason(code:AppError['code']):TtsStopReason {
  switch (code) {
    case 'TTS_TIMEOUT': return 'timeout';
    case 'SERVER_SHUTTING_DOWN': return 'server_shutdown';
    case 'RUN_STOPPED': return 'cancelled';
    case 'MODEL_OUTPUT_INVALID': return 'invalid_output';
    case 'MODEL_PROXY_CONNECTION_FAILED': case 'PROVIDER_ERROR': return 'provider_error';
    case 'SESSION_NOT_FOUND': case 'PLUGIN_RUN_DATA_UNAVAILABLE': case 'NOT_FOUND':
    case 'WORLD_NOT_FOUND': case 'WORLD_UPDATE_IN_PROGRESS': case 'WORLD_REVISION_CONFLICT': return 'binding_invalid';
    case 'STORAGE_UNAVAILABLE': case 'RESOURCE_CONFLICT': case 'INVALID_REQUEST':
    case 'INVALID_WORLD_PACKAGE_PATH': case 'INVALID_WORLD_DIRECTORY': case 'AMBIGUOUS_WORLD_PACKAGE_PATH': return 'storage_error';
    default: return 'internal_error';
  }
}

export function createTts({assets,modelOps,worlds,plugins,sessions,events}:Dependencies) {
  const {prepare, synthesizeSpeech} = modelOps;
  return async ({sessionId,binding,directory = 'generated',...input}:Omit<TtsSubmission,'timeoutMs'>,
    signal:AbortSignal):Promise<TtsResult> => {
    const {worldId} = sessions.require(sessionId);
    const caller = resolveStageCaller(binding,worldId,plugins);
    const owner = {kind:caller.kind,id:caller.ownerId};
    const worldCheck = caller.kind === 'world' ? worlds.captureAssetOwner(worldId) : undefined;
    const check = () => {
      if (signal.aborted) throw interruption(signal);
      if (sessions.require(sessionId).worldId !== worldId) throw new AppError('WORLD_REVISION_CONFLICT');
      resolveStageCaller(binding,worldId,plugins);
      worldCheck?.();
    };
    const invocationId = randomUUID();
    const prefix = caller.kind === 'world' ? 'world' : caller.ownerId;
    const destination = directory + '/' + invocationId + '/1.';
    try {
      validatePackagePath(directory);
      const root = owner.kind === 'world' ? 'worlds/' + owner.id + '/assets/' : 'plugins/' + owner.id + '/';
      parseAssetPath(root + destination + 'wav');
      if (owner.kind === 'world' && directory.split('/')[0]?.toLowerCase() === 'sr-stage-npm.cjs') throw Error();
    } catch { throw new AppError('INVALID_REQUEST','音频目标目录无效'); }
    let seq = 0;
    function emit<K extends keyof TtsStages>(phase:K, fields:TtsStages[K]) {
      events.publish(sessionId,{event:prefix + '.tts.' + phase, data:{...fields, sessionId, invocationId,
        ownerKind:caller.kind, ownerId:caller.ownerId, componentId:caller.componentId, seq:++seq, timestamp:Date.now()}});
    }
    check();
    const prepared = await prepare('tts',input,{signal, resolveRef:(path,active) => readAudio(assets,path,worldId,active)})
      .catch(error => { throw signal.aborted ? interruption(signal) : error; });
    check();
    emit('created',{});
    let audio:string;
    try {
      const output = await synthesizeSpeech(prepared,signal);
      const extension = output.mimeType === 'audio/mpeg' ? 'mp3' : output.mimeType === 'audio/wav' ? 'wav' : null;
      if (!extension || !output.bytes.length || output.bytes.length > ttsFileLimit) throw new AppError('MODEL_OUTPUT_INVALID');
      check();
      audio = await assets.write(owner,destination + extension,output.bytes,signal,check);
    } catch (error) {
      const failure = signal.aborted ? interruption(signal) : error instanceof AppError ? error : new AppError('INTERNAL_ERROR');
      emit('stopped',{reason:reason(failure.code),code:failure.code});
      throw failure;
    }
    const result = {audio};
    emit('persisted',{assets:[audio]});
    emit('completed',{result});
    const {modelConfigId,providerId,modelId} = prepared;
    return {invocationId,model:{modelConfigId,providerId,modelId},result};
  };
}
