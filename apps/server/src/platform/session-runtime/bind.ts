import type {Target} from '@sillyrealms/contracts/session';
import {restrict,type AgentDefinition,type CapabilitySelection} from '../agent/definition.js';
import type {CapabilityProvider} from '../agent/provider.js';
import type {Span,Participant} from '@sillyrealms/contracts/observation';
import {composeSkills,internal,type BoundSkill} from '../skills/index.js';
import type {Binding,CompletedHook} from './extension.js';
import {snapshot,type Registry} from './hooks.js';

export type CompletionSource=Readonly<{
  id:string;kind:'world'|'plugin'|'unknown';participant:Participant;namespace:string;signal:AbortSignal;revision?:string|number;handle:CompletedHook;
}>;
type Phase='variables'|'context';
type Data=NonNullable<Binding['runData']>;
function phaseData(data:Data,instance:AbortSignal){
  let active:AbortSignal|undefined;
  function check(){
    if(!active)throw Error('PHASE_EXPIRED');
    active.throwIfAborted();
    instance.throwIfAborted();
  }
  const page:Data['page']=query=>{check();return data.page(query);};
  const access:Data='set' in data?{page,
    get(key:string,runId?:string){check();return data.get(key,runId);},
    set(key,value,version){check();return data.set(key,value,version);},
    delete(key,version){check();return data.delete(key,version);},
  }:{page,get(key:string,runId:string){check();return data.get(key,runId);}};
  return {access,async invoke<T>(signal:AbortSignal,work:()=>T|Promise<T>){
    active=signal;
    try{
      check();
      const result=work();
      return result instanceof Promise?await result:result;
    }finally{active=undefined;}
  }};
}
type Skills={skills?:CapabilitySelection['tools']};
export type Resolved=AgentDefinition & Skills & {
  participants:readonly {id:string;variables:boolean;context:boolean;completion:boolean}[];
};
export function selectExecution(reg:Registry,target:Target|undefined,base:Resolved,limits:Partial<CapabilitySelection> & Skills,initial?:Span){
  const {skills=[],participants,...ordinary}=base;
  const selected=restrict(ordinary,limits);
  const allow=limits.providers&&new Set(limits.providers);
  const ids=target?participants.filter(p=>!allow||allow.has(p.id)).map(p=>p.id):[];
  const acquired=reg.acquire(ids,target);
  initial?.put('sources',participants.map(p=>({...p,status:allow&&!allow.has(p.id)?'filtered':acquired.bound.has(p.id)?'bound':'unavailable'})));
  return {...acquired,selected,limits,participants,skills,schedule:reg.schedule};
}
function bySource(refs:CapabilitySelection['tools']){
  const groups=new Map<string,{provider:string;name:string}[]>();
  for(const ref of refs){
    const group=groups.get(ref.provider);
    if(group)group.push(ref);
    else groups.set(ref.provider,[ref]);
  }
  return groups;
}
export async function bind(plan:ReturnType<typeof selectExecution>,target:Target|undefined,call:Omit<Binding,'need'|'runData'|'variablesRunData'>,
  data?: (namespace:string,provider:string,phase:Phase)=>NonNullable<Binding['runData']>,initial?:Span) {
  const {selected,participants,limits,skills}=plan;
  const explicit=limits.skills!==undefined;
  const wanted=limits.skills??skills;
  const key=(ref:{provider:string;name:string})=>JSON.stringify([ref.provider,ref.name]);
  const enabled=new Set(skills.map(key));
  const requested=bySource(wanted.filter(ref=>plan.bound.has(ref.provider)&&enabled.has(key(ref))));
  const toolsBySource=bySource(selected.tools);
  const bound=new Map<string,BoundSkill>();
  const observations:object[]=[];
  const providers:CapabilityProvider[]=[];
  const candidates:(Omit<CompletionSource,'handle'> & {hooks:{'run.completed'?:CompletedHook}})[]=[];
  const baseIds=new Set<string>();
  const tools:{provider:string;name:string}[]=[];
  const versions:Record<string,string|number>=Object.create(null);
  if(target) for(const {id,variables:includeVariables,context:includeContext,completion} of participants) {
    call.signal.throwIfAborted();
    const instance=plan.bound.get(id);
    const source=instance?.source;
    if(!instance||!source?.bind)continue;
    const refs=toolsBySource.get(id)?.filter(t=>instance.tools.has(t.name))??[];
    const skillNames=requested.get(id)?.map(r=>r.name)??[];
    if(!refs.length&&!includeVariables&&!includeContext&&!skillNames.length&&!(completion&&call.mode==='run'))continue;
    try {
      const scope=(phase:Phase)=>(phase==='variables'?includeVariables:includeContext)&&source.runDataNamespace&&data?
        phaseData(data(source.runDataNamespace,id,phase),instance.abort.signal):undefined;
      const variables=scope('variables'),context=scope('context');
      const need=snapshot({includeVariables,includeContext,toolNames:refs.map(r=>r.name),...skillNames.length&&{skillNames}});
      const {provider,revision,skills:handles,hooks}=source.bind(target,Object.freeze({...call,need,instanceSignal:instance.abort.signal,
        ...variables&&{variablesRunData:variables.access},...context&&{runData:context.access}}));
      if(provider){
        if(provider.id!==id)throw Error('INVALID_PROVIDER');
        providers.push({id,
          ...provider.contextRole&&{contextRole:provider.contextRole},
          ...provider.bodies&&{bodies:provider.bodies},
          ...includeVariables&&provider.variables&&{variables:s=>variables?variables.invoke(s.signal,()=>provider.variables!(s)):provider.variables!(s)},
          ...includeContext&&provider.context&&{context:(s,...args)=>context?context.invoke(s.signal,()=>provider.context!(s,...args)):provider.context!(s,...args)},
          ...refs.length&&provider.tools&&{tools:provider.tools.bind(provider)},
          ...provider.current&&{current:provider.current.bind(provider)},
          ...provider.acceptContext&&{acceptContext:provider.acceptContext.bind(provider)},
        });
        baseIds.add(id);
        tools.push(...refs);
      }
      for(const s of handles??[])if(s.provider===id&&skillNames.includes(s.name)&&(explicit||!s.disableModelInvocation))
        bound.set(key(s),{...s,signal:instance.abort.signal});
      if(revision!==undefined) versions[id]=revision;
      if(hooks&&completion&&call.mode==='run'&&source.runDataNamespace&&!instance.abort.signal.aborted){
        baseIds.add(id);
        candidates.push({id,kind:source.kind??'unknown',hooks,namespace:source.runDataNamespace,signal:instance.abort.signal,
          participant:instance.participant??{id,name:source.title},...revision!==undefined&&{revision}});
      }
    } catch {
      call.signal.throwIfAborted();
      console.error({code:'SOURCE_FAILED',phase:'bind',id});
    }
  }
  const ordered=wanted.flatMap(({provider,name})=>{
    const skill=bound.get(key({provider,name}));
    if(!skill)observations.push({provider,name,explicit,stage:'bind',reason:'skipped'});
    return skill?[skill]:[];
  });
  const allowed=(name:string)=>!limits.tools||limits.tools.some(r=>r.provider===internal&&r.name===name);
  const extra=ordered.length?await composeSkills(ordered,explicit,allowed,plan.schedule,call.signal,({provider,name,revision},reason)=>{
    observations.push({provider,name,revision,explicit,stage:'load',reason});
  }):undefined;
  if(observations.length)initial?.put('skills',observations);
  const definition=restrict(selected,{providers:[...baseIds],tools});
  if(extra){
    providers.push(extra.provider);
  }
  return {providers,hasCandidates:candidates.length>0,
    // A native implementation may register its handler during context preparation.
    completed():CompletionSource[]{
      return candidates.flatMap(({hooks,...source})=>{
        const handle=hooks['run.completed'];
        return handle&&!source.signal.aborted?[{...source,handle}]:[];
      });
    },definition:{...definition,providers:[...definition.providers,...extra?.context?[internal]:[]],
      tools:[...definition.tools,...extra?.toolNames.map(name=>({provider:internal,name}))??[]]},versions,
    check(){call.signal.throwIfAborted();}};
}
