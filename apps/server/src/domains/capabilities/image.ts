import {imageBatchLimit, imageCountLimit, imageFileLimit, type ImageResult} from '@sillyrealms/sdk/image-contract';
import type {createModelOps} from '../models/index.js';
import {AppError} from '../../platform/errors.js';
import type {AssetBatch} from '../../platform/asset-file-write.js';
import {mediaInvocation, mediaStopReason, readMediaReference, type MediaDependencies, type ReferenceReader} from './media-invocation.js';
import type {ImageSubmission} from './image-request.js';

type Dependencies = MediaDependencies & {
  assets: ReferenceReader & {
    writeBatch(owner: {kind:'world'|'plugin'; id:string}, directory:string, files:AssetBatch['files'],
      signal:AbortSignal, check:() => void): Promise<string[]>;
  };
  modelOps: Pick<ReturnType<typeof createModelOps>, 'prepare' | 'generateImages'>;
};
const extensions = new Map([['image/png','png'], ['image/jpeg','jpg'], ['image/webp','webp']]);

export function createImage(deps: Dependencies) {
  const {assets, modelOps:{prepare, generateImages}} = deps;
  return async ({sessionId,binding,directory,references,...input}: Omit<ImageSubmission,'timeoutMs'>, signal: AbortSignal): Promise<ImageResult> => {
    const {worldId,owner,destination,invocationId,check,emit,failure} =
      mediaInvocation('image', {sessionId,binding,directory}, signal, deps);
    check();
    let remaining = imageBatchLimit;
    const prepared = await prepare('image', {
      ...input, references: references?.map(({role,assetPath}) => ({role, asset:{kind:'worldAsset', uri:assetPath}})),
    }, {
      signal,
      async resolveRef(ref, active) {
        const media = await readMediaReference(assets, ref.uri, worldId, active, Math.min(remaining,imageFileLimit));
        remaining -= media.bytes.byteLength;
        return media;
      },
    }).catch(error => { throw signal.aborted ? failure(error) : error; });
    check();
    emit('created', {});
    let result: ImageResult['result'];
    try {
      const output = await generateImages(prepared, signal);
      if (!output.images.length || output.images.length > imageCountLimit) throw new AppError('MODEL_OUTPUT_INVALID');
      let total = 0;
      const files = output.images.map(({bytes,mimeType}, index) => {
        total += bytes.byteLength;
        const ext = extensions.get(mimeType);
        if (!ext || !bytes.byteLength || bytes.byteLength > imageFileLimit || total > imageBatchLimit)
          throw new AppError('MODEL_OUTPUT_INVALID');
        return {name: (index + 1) + '.' + ext, bytes};
      });
      check();
      const images = await assets.writeBatch(owner, destination, files, signal, check);
      result = output.text === undefined ? {images} : {images,text:output.text};
    } catch (error) {
      const stopped = failure(error);
      emit('stopped', {code:stopped.code, reason:mediaStopReason(stopped.code)});
      throw stopped;
    }
    emit('persisted', {assets:result.images});
    emit('completed', {result});
    const {modelConfigId,providerId,modelId} = prepared;
    return {invocationId,model:{modelConfigId,providerId,modelId},result};
  };
}
