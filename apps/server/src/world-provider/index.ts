import {worldProviderId} from '@sillyrealms/contracts/plugin';
import type {Target} from '@sillyrealms/contracts/session';
import type {WorldRead} from '../world/read/index.js';
import type {Source,CompletedHook} from '../platform/session-runtime/extension.js';
import type {CapabilityProvider} from '../platform/agent/provider.js';
import {base,candidates} from './materials.js';
import {mention} from './mention.js';
import {reader,description} from './read-materials.js';
import {narrative,settlement,type RunState} from './run-state.js';
import {project} from './variables.js';
import {components,presentation} from './ui.js';

function binding({sessionId,runtimeConfig}:Target){
  const {worldId,userCharacterId,openingId}=runtimeConfig.provider[worldProviderId]??{};
  if(typeof worldId==='string'&&worldId&&typeof userCharacterId==='string'&&userCharacterId&&typeof openingId==='string'&&openingId)
    return {worldId,userCharacterId,openingId,sessionId};
}
const names={'zh-CN':'世界引擎',en:'World Engine',ja:'ワールドエンジン'};
export const worldBase={
  variables:['system','user','openingId','characters','lorebook','resources','state'],context:true,hooks:['run.completed'],
  translations:{
    en:{name:names.en,tools:{[description.name]:{title:'Read world materials',
      description:'Use the descriptions to decide which Lorebook entries are needed this turn and read them by ID.'}}},
    ja:{name:names.ja,tools:{[description.name]:{title:'世界資料を読む',
      description:'各項目の説明から今回のターンに必要な世界設定を判断し、ID を指定して本文を読みます。'}}},
  },
};
export function createWorldSource({read,runState,languageName,instance,locale}:{
  instance?:string;read:WorldRead;runState:RunState;languageName:()=>string;locale?:()=>keyof typeof names;
}):Source{
  return {id:worldProviderId,kind:'world',runDataNamespace:runState.namespace,tools:[description],available:t=>!!binding(t),
    // The catalog uses the default title. Live hooks capture the language at bind time.
    get title(){return names[locale?.()??'zh-CN'];},
    resourceVersion(target){
      const data=binding(target);
      if(!data)throw Error('WORLD_UNAVAILABLE');
      const revision=String(read.revision(data.worldId));
      return instance?instance+':'+revision:revision;
    },
    async readUI(target,signal){
      signal.throwIfAborted();
      const data=binding(target);
      if(!data)return;
      const card=read.presentation(data.worldId),ui=presentation(card);
      if(instance)ui.version=instance+':'+ui.version;
      if(card.ui?.style){
        try {return {ui:{...ui,style:await read.style(data.worldId,card.ui.style)}};}
        catch {signal.throwIfAborted();return {ui,styleFailed:true};}
      }
      return {ui};
    },
    async components(target,requested,signal) {
      signal.throwIfAborted();
      const data=binding(target);
      if(!data)throw Error('WORLD_UNAVAILABLE');
      return components(read,data.worldId,requested);
    },
    bind(target,{need,signal,mode,threadId,runData}){
      signal.throwIfAborted();
      const data=binding(target);
      if(!data)throw Error('WORLD_UNAVAILABLE');
      let settle:CompletedHook|undefined;
      const hooks=mode==='run'?{'run.completed':((input,ctx)=>settle?settle(input,ctx):
        ctx.span?.put('settlement',{result:'skipped',reason:'NO_STATE_INPUT'})) as CompletedHook}:undefined;
      if(!need.includeVariables&&!need.includeContext&&!need.toolNames.length)return hooks?{hooks}:{};
      const snapshot=read.capture(data);
      const material=need.includeVariables||need.includeContext?base(snapshot.data,need):undefined;
      const language=need.includeVariables?languageName():'';
      const fields=threadId==='main'&&need.includeContext?snapshot.data.state?.run:undefined;
      const context=material&&mention(material.matched);
      const provider:CapabilityProvider={id:worldProviderId,contextRole:'world',
        ...material&&{bodies:material.bodies},
        ...need.includeVariables&&material&&{variables:()=>project(snapshot,language,material)},
        ...(need.includeContext&&{async context(...args){
          const entries=await context!(...args);
          if(!fields?.length)return entries;
          if(!runData)throw Error('STATE_NOT_FOUND');
          const values=runState.inherit(runData,fields);
          const content=narrative(fields,values,snapshot.user.name);
          if(hooks)settle=settlement(runState,data.worldId,snapshot.revision,fields,values);
          return [...entries,{retention:'temporary' as const,content}];
        }}),
        ...(need.toolNames.includes(description.name)&&{tools:()=>reader(candidates(snapshot.data,'on_demand'))})};
      return {provider,revision:snapshot.revision,...hooks&&{hooks}};
    }};
}
export function worldOwner(target:Target){
  const data=binding(target);
  if(!data)throw Error('INVALID_BINDING');
  return {ownerKind:'world' as const,ownerId:data.worldId};
}
