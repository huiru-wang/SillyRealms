import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {createModelOps} from './providers/operations.js';
import {projectModels} from './providers/pi/index.js';
import {builtinModels} from '@earendil-works/pi-ai/providers/all';
import type {Storage} from '../../infra/sqlite/connection.js';
import type {CredentialStore} from '../../infra/credentials.js';
import type {BoundModel} from '../agent/model.js';
import {ModelCatalog} from './catalog.js';
import {credentials} from './credentials.js';
import {requestPi} from './providers/pi.js';
import {resolveModelProxy} from './providers/transport.js';
import {store,type Config,type Query} from './store.js';
import {AppError} from './errors.js';
export {schema} from './store.js';
export type {Config,Query} from './store.js';

const required=z.string().trim().min(1);
const createSchema=z.strictObject({name:required,providerId:required,modelId:required,useProxy:z.boolean().optional(),
  apiKey:required.regex(/^[^\r\n\0]+$/)});
const patchSchema=createSchema.partial().refine(v=>Object.keys(v).length>0);
const isText=(tags:Config['taskTags'])=>tags.includes('text-generation')||tags.includes('image-text-to-text');
type Dependencies={
  root:string;vault:CredentialStore;readProxyUrl():string|null;referenced(id:string):boolean;
  references(id:string):{defaultId:string|null;sessions:{sessionId:string;title:string|null}[]};
  clearReferences(id:string):void;
  sessionChanged?(sessionId:string):void;
  setDefaultModelIfEmpty(id:string):void;registry?:ReturnType<typeof builtinModels>;mediaFetch?:typeof fetch;
};
export function createModels(db:Storage,deps:Dependencies) {
  const sdk=deps.registry??builtinModels();
  const catalog=new ModelCatalog(sdk);
  const secrets=credentials(deps.root,deps.vault);
  const configs=store(db);
  const requireText=(id:string)=>{
    const c=configs.get(id);
    return catalog.requireChat(c.providerId,c.modelId);
  };
  function tags(provider:string,model:string){
    const result=catalog.resolveTaskTags(provider,model);
    if(!result) throw new AppError('MODEL_NOT_FOUND');
    return result;
  }
  function verifyChange(c:Config) {
    if(!isText(c.taskTags) && deps.referenced(c.id)) throw new AppError('MODEL_IN_USE');
  }
  function save(c:Config,create:boolean) {
    return db.transaction(()=>{
      verifyChange(c);
      configs.save(c,create);
      if(isText(c.taskTags)) deps.setDefaultModelIfEmpty(c.id);
      return c;
    });
  }
  async function create(input:z.input<typeof createSchema>) {
    const parsed=createSchema.safeParse(input);
    if(!parsed.success) throw new AppError('INVALID_CONFIG');
    const {name,providerId,modelId,useProxy=false,apiKey}=parsed.data;
    const c={id:randomUUID(),name,providerId,modelId,useProxy,taskTags:tags(providerId,modelId)};
    await secrets.set(c,apiKey);
    return save(c,true);
  }
  function patch(id:string,input:z.input<typeof patchSchema>) {
    return secrets.serial(id,async()=>{
      const parsed=patchSchema.safeParse(input);
      if(!parsed.success) throw new AppError('INVALID_CONFIG');
      const old=configs.get(id);
      const {apiKey,providerId=old.providerId,modelId=old.modelId,name=old.name,useProxy=old.useProxy}=parsed.data;
      if(providerId!==old.providerId && !apiKey) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      const taskTags=providerId===old.providerId && modelId===old.modelId?old.taskTags:tags(providerId,modelId);
      const c={id,providerId,modelId,name,useProxy,taskTags};
      verifyChange(c);
      if(apiKey!==undefined) await secrets.set(c,apiKey);
      const result=save(c,false);
      if(providerId!==old.providerId) await secrets.remove(old);
      return result;
    });
  }
  function references(id:string,config=configs.get(id)) {
    const {defaultId,sessions}=deps.references(id);
    // Include the actual ordered references, not just their count. No credentials enter this snapshot.
    const revision=createHash('sha256').update(JSON.stringify([config,defaultId,sessions])).digest('hex');
    return {name:config.name,isDefault:defaultId===id,hasOtherDefault:!!defaultId&&defaultId!==id,sessions,revision};
  }
  function remove(id:string,expectedRevision?:string,allowed?:ReadonlySet<string>) {
    return secrets.serial(id,async()=>{
      const old=db.transaction(()=>{
        const config=configs.get(id);
        const preview=expectedRevision===undefined?null:references(id,config);
        if(preview){
          if(preview.revision!==expectedRevision) throw new AppError('MODEL_DELETE_CONFLICT');
          if(allowed&&preview.sessions.some(row=>!allowed.has(row.sessionId))) throw new AppError('MODEL_DELETE_DENIED');
          deps.clearReferences(id);
        }
        if(deps.referenced(id)) throw new AppError('MODEL_IN_USE');
        configs.remove(id);
        return {config,sessions:preview?.sessions??[]};
      },({sessions})=>{
        for(const {sessionId} of sessions)deps.sessionChanged?.(sessionId);
      });
      try {await secrets.remove(old.config);}
      catch {throw new AppError('CREDENTIAL_DELETE_FAILED');}
    });
  }
  function options(q:Query={}) {
    const limit=q.limit??100;
    let offset=q.offset??0;
    const items=[];
    while(items.length<=limit) {
      const rows=configs.list({...q,offset,limit},true);
      for(const c of rows) {
        if(!c.taskTags.length && !isText(catalog.resolveTaskTags(c.providerId,c.modelId)??[])) continue;
        items.push({id:c.id,name:c.name,...(q.identity && {providerId:c.providerId,modelId:c.modelId})});
      }
      if(rows.length<=limit) break;
      offset+=rows.length;
    }
    return {items:items.slice(0,limit),hasMore:items.length>limit};
  }
  function selection(id:string) {
    const c=configs.get(id);
    return {name:c.name,thinkingLevels:catalog.thinkingLevels(c.providerId,c.modelId)};
  }
  async function describe(c:Config) {
    return {...c,credentialStatus:await secrets.status(c),thinkingLevels:catalog.thinkingLevels(c.providerId,c.modelId)};
  }
  async function list(q:Query={}) {
    const limit=q.limit??50,rows=configs.list(q);
    return {items:await Promise.all(rows.slice(0,limit).map(describe)),hasMore:rows.length>limit};
  }
  async function bindText(id:string,signal?:AbortSignal):Promise<BoundModel> {
    signal?.throwIfAborted();
    const model=requireText(id);
    return {id:model.id,provider:model.provider,contextWindow:model.contextWindow,maxTokens:model.maxTokens,reasoning:model.reasoning,
      async request(req) {
        req.signal.throwIfAborted();
        const {current,apiKey,proxy}=await secrets.serial(id,async()=>{
          req.signal.throwIfAborted();
          const c=configs.get(id);
          const current=catalog.requireChat(c.providerId,c.modelId);
          if(current.id!==model.id||current.provider!==model.provider||current.api!==model.api)
            throw new AppError('MODEL_CHANGED');
          const apiKey=await secrets.read(c);
          req.signal.throwIfAborted();
          return {current,apiKey,proxy:resolveModelProxy(c.useProxy,deps.readProxyUrl)};
        });
        return requestPi(sdk,current,apiKey,proxy,req);
      }};
  }
  async function test(id:string,signal?:AbortSignal) {
    const start=performance.now();
    const timeout=AbortSignal.timeout(30000);
    const active=signal?AbortSignal.any([signal,timeout]):timeout;
    const model=await bindText(id,active);
    const c=configs.get(id);
    let abort!:()=>void;
    const stopped=new Promise<never>((_,reject)=>{
      abort=()=>reject(new AppError(signal?.aborted?'RUN_STOPPED':'PROVIDER_TIMEOUT'));
      active.addEventListener('abort',abort,{once:true});
    });
    try {
      active.throwIfAborted();
      const response=await Promise.race([stopped,model.request({phase:'direct',messages:[{role:'user',content:'Reply with OK.',timestamp:Date.now()}],
        tools:[],options:{maxOutputTokens:Math.min(model.maxTokens,64)},signal:active,maxRetries:0,onPartial:()=>{}})]);
      if(response.message.stopReason!=='stop'||response.message.content.some(b=>b.type==='toolCall'))
        throw new AppError(response.errorCode??'MODEL_OUTPUT_INVALID');
      return {providerId:c.providerId,modelId:c.modelId,connected:true,durationMs:Math.round(performance.now()-start),usage:response.usage??null};
    } finally {active.removeEventListener('abort',abort);}
  }
  let media:ReturnType<typeof createModelOps>|undefined;
  function operations(){
    return media??=createModelOps({require:configs.get},projectModels(sdk),{
      snapshot:id=>secrets.serial(id,async()=>{const config=configs.get(id);return {config,apiKey:await secrets.read(config)};})
    },deps.mediaFetch,deps.readProxyUrl);
  }
  return {operations,catalog:()=>catalog.listProviders(),requireText:(id:string)=>{
    const m=requireText(id);
    return {modelId:m.id,thinkingLevels:catalog.thinkingLevels(m.provider,m.id)};
  },bindText,existingModelId:(id:string|null)=>id!==null&&configs.has(id)?id:null,
  create,patch,references,remove,options,list,selection,details:(id:string)=>describe(configs.get(id)),test};
}
