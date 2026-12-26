import {worldProviderId} from '@sillyrealms/contracts/session-events';
import {useEffect,useState,useMemo,type ReactNode} from 'react';
import {SR,type StoryItem} from '@sillyrealms/sdk';
import {OwnerContext,useOwner} from '@sillyrealms/sdk/runtime';
import {ruleLimit,type BoundRule,type Directory} from '@sillyrealms/contracts/stage';
import {useTranslation} from 'react-i18next';
import {Dynamic} from './extensions.js';
import type {MessageMatch} from './rule.js';
import type {MessageMatcher} from './message-matcher.js';

function expand(template:string,m:MessageMatch,remaining:number){
  const parts:string[]=[];
  let cursor=0;
  const encoder=new TextEncoder();
  function append(value:string){
    if(value.length>remaining)return false;
    remaining-=encoder.encode(value).byteLength;
    if(remaining<0)return false;
    parts.push(value);return true;
  }
  for(const token of template.matchAll(/\$(\d+|<[^>]+>|&|\$)/g)){
    const key=token[1]!;
    const value=key==='&'||key==='0'?m.match:key==='$'?'$':
      key.startsWith('<')?m.namedGroups[key.slice(1,-1)]:m.groups[Number(key)-1];
    if(!append(template.slice(cursor,token.index))||!append(typeof value==='string'?value:''))return;
    cursor=token.index+token[0].length;
  }
  if(append(template.slice(cursor)))return {text:parts.join(''),remaining};
}
export function Body({message,runId,ui,rules,matcher}:StoryItem&{ui:Directory;rules:BoundRule[];matcher:MessageMatcher}){
  const {content,role,status}=message;
  const owner=useOwner(),{t}=useTranslation('stage');
  const input=useMemo(()=>({content,role,status,rules,runId,id:message.id}),[content,role,status,rules,runId,message.id]);
  const [done,set]=useState<{input:typeof input;matches:MessageMatch[];error?:string}>();
  useEffect(()=>{
    if(status==='streaming'||!rules.length||rules.length>ruleLimit)return;
    const controller=new AbortController(),{signal}=controller;
    const remove=matcher.schedule(async()=>{
      try{
        const result=await matcher.match(content,role,rules.map(({rule},i)=>({...rule,id:String(i)})),signal);
        if(!signal.aborted)set({input,matches:result.matches,...result.warning&&{error:'stage:matcher.limit'}});
      }catch(e){if(!signal.aborted)set({input,matches:[],error:(e as Error).message});}
    });
    return ()=>{remove();controller.abort();};
  },[input,matcher]);
  function owned(node:ReactNode,key:string,provider:string=worldProviderId){
    const source=ui[provider],world=source?.kind==='world'?source.viewData?.id:null;
    const origin=source?{...owner,ownerKind:source.kind,ownerId:source.kind==='plugin'?provider:typeof world==='string'?world:''}:owner;
    return <OwnerContext.Provider key={key} value={origin}>{node}</OwnerContext.Provider>;
  }
  if(done?.input!==input||!done.matches.length)return <>
    {done?.input===input&&done.error&&<small role="alert">{t(done.error)}</small>}
    {owned(<SR.MessageBody message={message} runId={runId}/>,'body')}
  </>;
  function document(text:string,key:string,provider?:string,format:'markdown'|'html'='markdown'){
    return owned(<SR.Document text={text} role={role} format={format}/>,key,provider);
  }
  const parts:ReactNode[]=[];
  let cursor=0,remaining=1024*1024;
  for(const m of done.matches){
    const {providerId,id}=rules[Number(m.ruleId)]!,version=ui[providerId]!.version;
    const {start,end,replacement:r}=m;
    const key=JSON.stringify([providerId,id,version,start,end]);
    if(start>cursor)parts.push(document(content.slice(cursor,start),'text'+cursor));
    const original=document(m.match,key);
    if(r.type==='component'){
      parts.push(<Dynamic key={key} id={r.component} providerId={providerId} contribution={{kind:'rule',providerId,id,version}}
        props={{message,runId,providerId,ruleId:id,match:m.match,start,end,groups:m.groups,namedGroups:m.namedGroups}} fallback={original}/>);
    }else{
      const result=expand(r.text,m,remaining);
      if(result)remaining=result.remaining;
      parts.push(result?document(result.text,key,providerId,r.type):original);
    }
    cursor=end;
  }
  if(cursor<content.length)parts.push(document(content.slice(cursor),'end'));
  return <>{done.error&&<small role="alert">{t(done.error)}</small>}{parts}</>;
}
