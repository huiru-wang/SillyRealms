import type {HookEvent} from '@sillyrealms/contracts/session-events';
import {createSessionRuntime,type Source,type Services} from '@sillyrealms/server/testing';
import {fixture,standard,textConfig} from './model-credentials.js';

export type Query=Parameters<Awaited<ReturnType<Services['bindText']>>['request']>[0];
export const tools=['t1','t3','t4'].map((name,i)=>({name,provider:'demo/p'+(i+1)}));
export const input={input:'test',agentId:'story'};
export const observer={accepted(){}};
export function stage(name:string,kind:'world'|'plugin'='plugin'){
  return {kind,name,version:'1',components:[{id:'Root',path:'Root.tsx'}],
    slots:[{id:'button',name,slot:'composer.button' as const,component:'Root'}],messageRules:[]};
}
export async function environment() {
  const dbs=await fixture();
  const {sessions,thread,models,settings}=dbs;
  const {id}=await models.create(textConfig);
  const notices:HookEvent[]=[];
  const calls:string[]=[],events:{name:string;data:Readonly<Record<string,unknown>>}[]=[],requests:Query[]=[];
  const script:string[]=[];
  const {instructions,name,context}=standard;
  const extraHooks=new Set<string>();
  const definition={instructions,name,context,id:'story',providers:['demo/p1','demo/p2'],tools:[...tools]};
  const services:Services={sessions,threads:thread,defaultModel:()=>models.existingModelId(settings.get().defaultApiModelConfigId),
    requireText:models.requireText,requireAvailable(agent){if(agent==='missing')throw Error('PRESET_MISSING');},
    resolve(agent){calls.push('resolve');services.requireAvailable(agent);const ids=new Set([...definition.providers,...definition.tools.map(t=>t.provider),...extraHooks]);
      return {...definition,id:agent,participants:[...ids].sort().map(id=>({id,variables:definition.providers.includes(id),
        context:definition.providers.includes(id),completion:definition.providers.includes(id)||extraHooks.has(id)}))};},
    publishProvider(notice){notices.push(notice);},
    publish(name,data){events.push({name,data});},
    async bindText(modelId) {
      calls.push('model:'+modelId);
      return {id:modelId,reasoning:true,contextWindow:4096,maxTokens:200,async request(q) {
        requests.push(q);
        const name=script.shift();
        const timestamp=Date.now();
        return {message:{role:'assistant',timestamp,stopReason:name?'toolUse':'stop',
          content:name?[{type:'toolCall',name,id:'c'+requests.length,arguments:{}}]:[{type:'text',text:'output'}]},
          usage:{inputTokens:5,outputTokens:2,totalTokens:7,cacheReadTokens:0,cacheWriteTokens:0,complete:true}};
      }};
    }};
  const sessionRuntime=createSessionRuntime(services);
  const runtime={...sessionRuntime,register(...args:Parameters<typeof sessionRuntime.register>){
    if(args[1].hooks)extraHooks.add(args[0]);
    return sessionRuntime.register(...args);
  }};
  runtime.patch('s',{onlyIfModelUnset:true});
  events.length=0;
  const open=()=>runtime.getSessionRuntime('s');
  function source(key:string,names:string[]):Source {
    const mark=(method:string)=>calls.push(method+':'+key);
    return {id:key,title:key,tools:names.map(name=>({name,title:name,description:name})),
      available(){mark('available');return true;},
      readUI(){mark('ui');return {ui:stage(key)};},
      bind(target,binding) {
        mark('bind');
        if(!Object.isFrozen(target.runtimeConfig.provider)||!Object.isFrozen(binding.need.toolNames)) throw Error('MUTABLE');
        return {revision:1,provider:{id:key,
          variables(){mark('variables');return {};},
          context(){mark('context');return [{retention:'history',content:'data-'+key}];},
          tools(){mark('tools');return names.map(name=>({name,description:name,parameters:{type:'object',properties:{}},
            execute(){calls.push('exec:'+name);return {text:'ok'};}}));}}};
      }};
  }
  const add=()=>[['t1','t2'],['t3'],['t4','t5']].map((names,i)=>{
    const key='demo/p'+(i+1);
    return runtime.register(key,{source:source(key,names)});
  });
  const order=(method:string)=>calls.filter(c=>c.startsWith(method+':')).map(c=>c.slice(method.length+1));
  return {...dbs,runtime,extraHooks,services,definition,open,add,order,id,calls,requests,events,notices,script,source};
}
