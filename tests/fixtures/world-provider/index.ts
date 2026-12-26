import {createWorldSource,createSessionRuntime,type Source} from '@sillyrealms/server/testing';
import {world} from '../world.js';
import {textConfig} from '../model-credentials.js';
import type {Query} from '../session-sources.js';
import {narrative} from './narrative.js';

export async function setup(){
  const base=await world();
  const {settings,models,sessions,thread,read}=base;
  await models.create(textConfig);
  const doc=structuredClone(narrative);
  const definition={id:doc.id,name:doc.name,context:doc.context,instructions:doc.instructions,providers:['sillyrealms/world'],
    tools:[{provider:'sillyrealms/world',name:'read_materials'}]};
  const requests:Query[]=[],steps:string[][]=[],log:string[]=[];
  const params={variables:true,context:true,analysis:'{"updates":[]}',notify:()=>{},language:'中文',during:(_q:Query)=>{},fail:false};
  const runtime=createSessionRuntime({
    sessions,threads:thread,publishProvider:()=>params.notify(),defaultModel:()=>models.existingModelId(settings.get().defaultApiModelConfigId),
    resolve:()=>({...definition,participants:[{id:'sillyrealms/world',variables:params.variables&&definition.providers.includes('sillyrealms/world'),
      context:params.context&&definition.providers.includes('sillyrealms/world'),completion:true}]}),requireText:models.requireText,requireAvailable:base.presets.requireAvailable,
    async bindText(id){
      return {id,contextWindow:100000,maxTokens:8400,reasoning:false,async request(q){
        requests.push(q);
        params.during(q);
        if(params.fail)throw Error('MODEL_FAILED');
        const ids=q.phase==='compaction'?undefined:steps.shift();
        return {message:{role:'assistant',timestamp:Date.now(),stopReason:ids?'toolUse':'stop',content:ids?
          [{type:'toolCall',name:'read_materials_sillyrealms_world',id:'t'+requests.length,arguments:{ids}}]:
          [{type:'text',text:q.phase==='compaction'?'学校':q.phase==='direct'?params.analysis:'done'}]}};
      }};
    },
  });
  const source=createWorldSource({read,runState:base.runState,languageName:()=>params.language});
  const observed:Source={...source,bind(t,b){
    log.push('bind');
    const {provider,revision,hooks}=source.bind!(t,b);
    if(!provider)return hooks?{hooks}:{};
    return {...hooks&&{hooks},...revision!==undefined&&{revision},provider:{...provider,
      variables(s){log.push('variables');return provider.variables!(s);},
      context(s,r,d){log.push('context');return provider.context!(s,r,d);},
      tools(s){log.push('tools');return provider.tools!(s);}}};
  }};
  const remove=runtime.register(source.id,{source:observed});
  return {...base,definition,requests,steps,source,params,runtime,log,remove};
}
export const system=(q:Query)=>q.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');
export const accepted={accepted(){}};
