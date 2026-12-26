import {mediaEvent,type MediaEvent} from '@sillyrealms/contracts/session-events';
import {randomUUID} from 'node:crypto';
import {imageBatchLimit,imageFileLimit,imageGroupLimit,imageLayerLimit,ttsFileLimit,type ImageDetail} from '@sillyrealms/contracts/media';
import type {createModels} from '../models/index.js';
import type {Assets} from '../../infra/files/assets.js';
import {validatePackagePath} from '../../infra/files/package-path.js';
import {imageSubmission} from './image.js';
import {ttsSubmission} from './tts.js';

type Target={sessionId:string;ownerKind:'world'|'plugin';ownerId:string;componentId:string};
const formats=new Map([['image/png','png'],['image/jpeg','jpg'],['image/webp','webp'],['image/gif','gif'],
  ['image/svg+xml','svg'],['audio/mpeg','mp3'],['audio/wav','wav']]);
export function media(resolve:ReturnType<typeof createModels>['operations'],assets:Pick<Assets,'batch'|'read'>,
  publish:(notice:MediaEvent)=>void,closing:AbortSignal){
  async function invoke(op:'image'|'tts',target:Target,raw:unknown,connection:AbortSignal,check:()=>void){
    const {ownerId,componentId,ownerKind,sessionId}=target;
    const {directory='generated',timeoutMs,...fields}=(op==='image'?imageSubmission:ttsSubmission).parse(raw);
    const invocationId=randomUUID();
    const destination='assets/'+validatePackagePath(directory)+'/'+invocationId;
    const timeout=AbortSignal.timeout(timeoutMs);
    const signal=AbortSignal.any([connection,timeout,closing]);
    let seq=0;
    function emit(phase:string,data:Record<string,unknown>={}){
      publish(mediaEvent(op+'.'+phase,
        {sessionId,invocationId,ownerKind,ownerId,componentId,timestamp:Date.now(),seq:++seq,...data}));
    }
    check();signal.throwIfAborted();
    emit('created');
    let writing=false;
    try{
      const service=resolve();
      const prepared=op==='tts'?await service.prepare('tts',fields,{signal,resolveRef:(uri,s)=>assets.read(target,uri,s)}):
        await service.prepare('image',{...fields,...'references' in fields&&{references:fields.references?.map(r=>
          ({role:r.role,asset:{kind:'worldAsset',uri:r.assetPath}}))}},{signal,resolveRef:({uri},s)=>assets.read(target,uri,s,imageFileLimit)});
      const {modelConfigId,providerId,modelId}=prepared;
      const output=prepared.operation==='tts'?{images:[await service.synthesizeSpeech(prepared,signal)]}:await service.generateImages(prepared,signal);
      const maxFiles=output.details?.some(d=>d.kind==='layer')?imageLayerLimit:imageGroupLimit;
      if(!output.images.length||output.images.length>maxFiles)throw Error('MODEL_OUTPUT_INVALID');
      const details:ImageDetail[]|undefined=output.details?.map(({imageIndex,kind,zIndex,name,description,bounds})=>({
        imageIndex,kind,...zIndex!==undefined&&{zIndex},...name&&{name},...description&&{description},...bounds&&{bounds},
      }));
      let total=0;
      const files=output.images.map(({mimeType,bytes},index)=>{
        const extension=formats.get(mimeType);
        total+=bytes.length;
        if(!extension||!mimeType.startsWith(op==='tts'?'audio/':'image/')||bytes.length>(op==='tts'?ttsFileLimit:imageFileLimit)||total>imageBatchLimit)
          throw Error('MODEL_OUTPUT_INVALID');
        return {name:(index+1)+'.'+extension,bytes};
      });
      writing=true;
      const paths=await assets.batch(target,destination,files,signal,check);
      emit('persisted',{assets:paths});
      const result=op==='tts'?{audio:paths[0]!}:{images:paths,...output.text&&{text:output.text}};
      emit('completed',{result});
      return {invocationId,model:{modelConfigId,providerId,modelId},result:details?{...result,details}:result};
    }catch(error){
      const code=error instanceof Error&&/^[A-Z_]+$/.test(error.message)?error.message:'PROVIDER_ERROR';
      const reason=closing.aborted?'server_shutdown':timeout.aborted?'timeout':connection.aborted?'cancelled':
        code.includes('BINDING')?'binding_invalid':writing?'storage_error':code==='MODEL_OUTPUT_INVALID'?'invalid_output':'provider_error';
      emit('stopped',{code,reason});
      throw Error(code);
    }
  }
  return {invoke,describe:(id:string)=>resolve().describe(id,'tts')};
}
