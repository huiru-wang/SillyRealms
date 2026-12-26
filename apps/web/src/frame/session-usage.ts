import {useLayoutEffect,useState} from 'react';
import type {Runtime} from '@sillyrealms/sdk/runtime';
import type {RunUsage,ThreadUsage} from '@sillyrealms/contracts/session-events';
import {ratio} from '../ui/i18n/format.js';

export type Snapshot=RunUsage|ThreadUsage['latestContext'];
export function usageStats(usage:Snapshot,cumulative=false){
  const partial=!!usage&&'complete' in usage&&!usage.complete;
  const hit=partial&&!cumulative?null:ratio(usage?.cacheReadTokens,usage?.inputTokens);
  const total=partial&&!cumulative&&!usage?.totalTokens?null:usage?.totalTokens;
  const {inputTokens:input,outputTokens:output,cacheReadTokens:read,cacheWriteTokens:write}=usage??{};
  const parts=total&&input!=null&&output!=null&&read!=null&&write!=null?[
    {key:'input',value:Math.max(0,input-read-write)},
    {key:'cache-read',value:read},
    {key:'cache-write',value:write},
    {key:'output',value:output},
  ].filter(item=>item.value>0):[];
  return {hit,total,partial,parts};
}

export function useSessionUsage(runtime:Runtime,open:boolean){
  const [snapshot,show]=useState<ThreadUsage>();
  const [error,fail]=useState(false);
  const [revision,refresh]=useState(0);
  const retry=()=>refresh(n=>n+1);

  useLayoutEffect(()=>{
    if(!open)return;
    show(undefined);
    return runtime.subscribe(e=>{
      if(e.provider==='platform'&&(e.event==='run.completed'||e.event==='run.stopped'||e.event==='run.deleted')
        &&e.data.threadId==='main')retry();
    });
  },[runtime,open]);

  useLayoutEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    fail(false);
    void runtime.invoke<ThreadUsage>('platform','usage',{threadId:'main'},{signal:controller.signal}).then(
      value=>{if(!controller.signal.aborted)show(value);},
      ()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[runtime,open,revision]);
  return {snapshot,error,retry};
}
