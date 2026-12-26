import {createContext,useContext,useLayoutEffect,useState} from 'react';
import {controls} from './controls.js';
import type {Contribution,Feedback,SourceFile} from '@sillyrealms/contracts/frame';
import {useLive,useOwner,useRuntime,type Mount} from '@sillyrealms/sdk/runtime';
import {useTranslation} from 'react-i18next';
import {Bound,Boundary} from './boundaries.js';
import {loader,type Loaded} from './loader.js';

const modules=new Map<string,{users:number;life:AbortController;promise:Promise<Loaded>}>();
const compiler=loader();
const Parents=createContext<readonly string[]>([]);
export const FeedbackContext=createContext<(event:Feedback)=>void>(()=>{});
const Target=createContext<Contribution|undefined>(undefined);
type Props=Mount&{contribution?:Contribution};
type Phase=Extract<Feedback,{type:'ui.instance.error'}>['phase'];

export function Dynamic(item:Props){
  const {t}=useTranslation('stage');
  const {view}=useLive(),parents=useContext(Parents);
  const nested=useContext(Target),target=item.contribution??nested,send=useContext(FeedbackContext);
  const ui=view?.ui[item.providerId],row=ui?.components.find(c=>c.id===item.id);
  const key=JSON.stringify([view?.sessionId,item.providerId,item.id,row?.path,ui?.version]);
  const [error,setError]=useState<{instance:string;phase:Phase}>();
  useLayoutEffect(()=>{
    if(!target||!error)return;
    const {instance,phase}=error;
    send({type:'ui.instance.error',instance,target,phase});
    const off=controls.subscribe(msg=>{if(msg.type==='ui.retry'&&msg.instance===instance)setError(undefined);});
    return ()=>{off();send({type:'ui.instance.error',instance,target,phase:'clear'});};
  },[send,error,target?.providerId,target?.id,target?.version,target?.kind]);
  const fallback=item.fallback??<span role="alert">{t('host.componentFailed')}</span>;
  if(error||!row||!ui?.version||parents.includes(key)||parents.length>=64)return fallback;
  return <Target.Provider value={target}><Parents.Provider value={[...parents,key]}>
    <Boundary key={key} fallback={fallback} failed={e=>setError({instance:crypto.randomUUID(),
      phase:e.message==='STALE_COMPONENT'?'stale':e.message==='FILE_FAILED'?'load':e.message==='COMPILE_FAILED'?'compile':'render'})}>
      <Instance item={item} path={row.path} version={ui.version} cacheKey={key}/>
    </Boundary>
  </Parents.Provider></Target.Provider>;
}

function Instance({item,path,version,cacheKey}:{item:Props;path:string;version:string;cacheKey:string}){
  const runtime=useRuntime(),parent=useOwner();
  const {providerId,id,contribution}=item;
  const [loaded,set]=useState<Loaded|Error>();
  useLayoutEffect(()=>{
    const instance=crypto.randomUUID(),controller=new AbortController();
    const {signal}=controller;
    let entry:ReturnType<typeof modules.get>;
    const release=()=>runtime.invoke('platform','component.release',{instance}).catch(runtime.report);
    async function acquire(){
      const source=await runtime.invoke<SourceFile>(parent.scope,'component.load',{providerId,id,path,version,instance,contribution},{signal});
      if(signal.aborted)return;
      const catalog=runtime.read().view?.ui[providerId]?.components;
      if(!catalog||source.scope!==instance||source.id!==id||source.providerId!==providerId||source.path!==path)throw Error('INVALID_SOURCE');
      entry=modules.get(cacheKey);
      if(!entry){
        const life=new AbortController();
        entry={users:0,life,promise:compiler.load(source,catalog,life.signal)};
        modules.set(cacheKey,entry);
      }
      entry.users++;
      const {component}=await entry.promise;
      if(!signal.aborted)set({source,component});
    }
    void acquire().catch(e=>{if(!signal.aborted){
      if(entry&&modules.get(cacheKey)===entry)modules.delete(cacheKey);
      set(e instanceof Error&&e.message==='STALE_COMPONENT'?e:Error(entry?'COMPILE_FAILED':'FILE_FAILED'));
    }});
    return ()=>{
      controller.abort();void release();
      if(entry&&!--entry.users){
        entry.life.abort();if(modules.get(cacheKey)===entry)modules.delete(cacheKey);
        if(!modules.size)compiler.clear();
      }
    };
  },[runtime,parent.scope,providerId,id,path,version,contribution?.kind,contribution?.id,cacheKey]);
  if(loaded instanceof Error)throw loaded;
  if(!loaded)return item.fallback??null;
  return <Bound loaded={loaded} {...item.props&&{props:item.props}}/>;
}
