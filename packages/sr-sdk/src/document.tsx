import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Message} from '@sillyrealms/contracts/session-events';
import {marked} from 'marked';
import DOMPurify from 'dompurify';
import {assetUrl,useOwner,useRuntime} from './runtime.js';
import {markQuoteParts} from './markdown.js';
import {streamingDocument} from './streaming-document.js';

const markdown=(raw:string)=>marked.parse(raw,{async:false,breaks:true});
function sanitize(body:string,format:'markdown'|'html',api:string,ownerKind:Parameters<typeof assetUrl>[1],ownerId:string){
  const fragment=DOMPurify.sanitize(body,{RETURN_DOM_FRAGMENT:true,ADD_URI_SAFE_ATTR:[],FORBID_TAGS:['style','form','input','button','iframe','svg','math'],
    ALLOWED_URI_REGEXP:/^(?:https?:|sr-asset:\/\/assets\/|#)/i,FORBID_ATTR:['style','srcset']});
  for(const el of fragment.querySelectorAll('*')){
    for(const key of ['src','href','poster']){
      const uri=el.getAttribute(key);
      if(!uri?.startsWith('sr-asset:'))continue;
      const url=ownerId&&assetUrl(api,ownerKind,ownerId,uri);
      if(url)el.setAttribute(key,url);else el.removeAttribute(key);
    }
    if(el.localName==='a'){el.setAttribute('rel','noreferrer noopener');el.setAttribute('target','_blank');}
    if(el.localName==='img')el.setAttribute('loading','lazy');
  }
  if(format==='markdown')markQuoteParts(fragment);
  return fragment;
}

type Props={role?:Message['role']|undefined;text?:string;content?:string;format?:'markdown'|'html';children?:string};

function readingProps(role?:Message['role']){
  return {'data-md-role':role,'data-sr-reading-root':'',
    className:role?'sr-document sr-markdown sr-message-markdown':'sr-document sr-markdown'};
}

export function Document({role,text,content,format='markdown',children}:Props){
  const raw=text??content??children??'';
  const {ownerId,ownerKind}=useOwner(),{api}=useRuntime();
  const html=useMemo(()=>{
    const node=document.createElement('div');
    node.append(sanitize(format==='html'?raw:markdown(raw),format,api,ownerKind,ownerId));
    return node.innerHTML;
  },[raw,format,api,ownerId,ownerKind]);
  return <div {...readingProps(role)} dangerouslySetInnerHTML={{__html:html}}/>;
}

// The live renderer owns only the contents of the native assistant document.
// Arbitrary SR.Document instances, including replacement fragments, stay static.
export function MessageBody({message,text}:{message?:Message;runId?:string;text?:string}){
  if(message?.role==='assistant')return <Assistant key={message.id} message={message}/>;
  return <Document role={message?.role} text={message?.content??text??''}/>;
}

function Assistant({message}:{message:Message}){
  // Keep the same root through the terminal snapshot. History and static
  // documents never allocate listeners, animation state or a second text copy.
  const [streamed]=useState(message.status==='streaming');
  if(!streamed)return <Document role="assistant" text={message.content}/>;
  return <StreamingBody message={message}/>;
}

function StreamingBody({message}:{message:Message}){
  const {ownerId,ownerKind}=useOwner(),{api,liveTextStart}=useRuntime();
  const root=useRef<HTMLDivElement>(null);
  const stream=useRef<ReturnType<typeof streamingDocument> | null>(null);
  const liveStart=liveTextStart?.(message);
  const {content,status}=message;
  useLayoutEffect(()=>{
    const renderer=streamingDocument(root.current!,markdown,html=>sanitize(html,'markdown',api,ownerKind,ownerId));
    stream.current=renderer;
    return ()=>renderer.dispose();
  },[api,ownerKind,ownerId]);
  useLayoutEffect(()=>{
    stream.current!.update(content,status,liveStart);
  },[api,ownerKind,ownerId,content,status,liveStart]);
  return <div ref={root} {...readingProps('assistant')}/>;
}
