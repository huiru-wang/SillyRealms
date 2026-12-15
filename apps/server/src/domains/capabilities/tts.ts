import {ttsFileLimit,type TtsResult} from '@sillyrealms/sdk/tts-contract';
import type {createModelOps} from '../models/index.js';
import {AppError} from '../../platform/errors.js';
import {mediaInvocation, mediaStopReason, readMediaReference, type MediaDependencies, type ReferenceReader} from './media-invocation.js';
import type {TtsSubmission} from './tts-request.js';

type Dependencies = MediaDependencies & {
  assets: ReferenceReader & {
    write(owner:{kind:'world'|'plugin'; id:string}, path:string, bytes:Uint8Array, signal:AbortSignal, check:() => void):Promise<string>;
  };
  modelOps:Pick<ReturnType<typeof createModelOps>,'prepare'|'synthesizeSpeech'>;
};

export function createTts(deps:Dependencies) {
  const {assets,modelOps:{prepare,synthesizeSpeech}} = deps;
  return async ({sessionId,binding,directory,...input}:Omit<TtsSubmission,'timeoutMs'>, signal:AbortSignal):Promise<TtsResult> => {
    const {worldId,owner,destination,invocationId,check,emit,failure} = mediaInvocation('tts',{sessionId,binding,directory},signal,deps);
    check();
    const prepared = await prepare('tts',input,{signal, resolveRef:(path,active) => readMediaReference(assets,path,worldId,active,ttsFileLimit)})
      .catch(error => { throw signal.aborted ? failure(error) : error; });
    check();
    emit('created',{});
    let audio:string;
    try {
      const output = await synthesizeSpeech(prepared,signal);
      const extension = output.mimeType === 'audio/mpeg' ? 'mp3' : output.mimeType === 'audio/wav' ? 'wav' : null;
      if (!extension || !output.bytes.length || output.bytes.length > ttsFileLimit) throw new AppError('MODEL_OUTPUT_INVALID');
      check();
      audio = await assets.write(owner,destination + '/1.' + extension,output.bytes,signal,check);
    } catch (error) {
      const stopped = failure(error);
      emit('stopped',{reason:mediaStopReason(stopped.code),code:stopped.code});
      throw stopped;
    }
    const result = {audio};
    emit('persisted',{assets:[audio]});
    emit('completed',{result});
    const {modelConfigId,providerId,modelId} = prepared;
    return {invocationId,model:{modelConfigId,providerId,modelId},result};
  };
}
