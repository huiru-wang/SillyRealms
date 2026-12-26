import {onTestFinished} from 'vitest';
import {builtinModels,createModels,createSettings,createPresets,createThreads,createScratch,openDatabase,createSessions,sessionSchema,
  schema,settingsSchema,presetsSchema,modelsSchema} from '@sillyrealms/server/testing';

export class Vault {
  values=new Map<string,string>();
  reads=0;
  probes=0;
  failure=false;
  private check(){if(this.failure) throw Error('sensitive-value');}
  async get(k:string){this.check();this.reads++;return this.values.get(k)??null;}
  async set(k:string,v:string){this.check();this.values.set(k,v);}
  async has(k:string){this.check();this.probes++;return this.values.has(k);}
  async delete(k:string){this.check();this.values.delete(k);}
}
export const standard={id:'narrative',name:'Story',instructions:[{id:'first',content:'Start'}],version:1 as const,plugins:{},
  context:{maxContextTokens:900,maxOutputTokens:128}};
export const group=(id:string,names:string[],context=true)=>({id,source:'local' as const,title:id,variables:[],context,enabled:true,hooks:[],skills:[],
  tools:names.map(name=>({name,title:name,description:name}))});
export const textConfig={name:'Text',providerId:'groq',modelId:'llama-3.1-8b-instant',apiKey:'sensitive-value'};
export const imageConfig={name:'Image',providerId:'mosi',modelId:'moss-image-sft-1.0',apiKey:'sensitive-value'};
export async function fixture(url?:string) {
  const dir=await createScratch();
  const db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(modelsSchema+presetsSchema+settingsSchema+sessionSchema+schema);
  const sessions=createSessions(db);
  sessions.create({id:'s',runtimeConfig:{provider:{},apiModelConfigId:null,agentId:'story'}});
  const registry=builtinModels();
  const vault=new Vault();
  const thread=createThreads(db);
  const target={sessionId:'s',threadId:'main'};
  thread.create(target);
  const provider=registry.getProvider(textConfig.providerId)!;
  const chat=registry.getModel(textConfig.providerId,textConfig.modelId)!;
  const local={...chat,baseUrl:url??'http://127.0.0.1:1/v1'};
  registry.setProvider({...provider,baseUrl:local.baseUrl,getModels:()=>[local],getAllModels:()=>[local]});
  if(registry.getModel('groq',chat.id)?.baseUrl!==local.baseUrl) throw Error('Expected loopback');
  const refs=new Map<string,number>();
  let settings:ReturnType<typeof createSettings>;
  const catalog={standard,builtin:(id:string)=>catalog.extensions().some(p=>p.id===id&&p.source==='builtin'),displayOrder:(a:string,b:string)=>a.localeCompare(b),defaultId:()=>settings.get().defaultAgentId,referenceCount:(id:string)=>sessions.countByAgentId(id)+(refs.get(id)??0),
    extensions:():ReturnType<Parameters<typeof createPresets>[1]['extensions']>=>[{...group('p',['t']),enabled:false}]};
  const presets=createPresets(db,catalog);
  const deps={root:dir.root,vault,registry,readProxyUrl:()=>settings.get().proxyUrl,
    referenced:(id:string)=>sessions.usesModel(id)||!!refs.get(id)||settings.get().defaultApiModelConfigId===id,
    references:(id:string)=>({defaultId:settings.get().defaultApiModelConfigId,sessions:sessions.modelReferences(id)}),
    clearReferences:(id:string)=>{settings.clearDefaultModel(id);sessions.clearModel(id);},
    setDefaultModelIfEmpty:(id:string)=>{settings.setDefaultModelIfEmpty(id);}};
  const models=createModels(db,deps);
  settings=createSettings(db,{requireText:models.requireText,requireAvailable:presets.requireAvailable});
  presets.ensure();
  settings.ensure({defaultAgentId:standard.id});
  return {sessions,db,models,settings,presets,refs,vault,deps,catalog,thread,target};
}
