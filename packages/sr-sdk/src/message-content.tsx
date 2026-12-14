import React,{useEffect,useContext,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ErrorNotification} from './error-notification.js';
import {createPortal} from 'react-dom';
import {localizeDocumentTasks,renderWorldDocument} from './world-document/render.js';
import {useStoryConfiguration,type MessageComponentProps,type MessageMatch} from './story-context.js';
import type {Message as StageMessage} from './stage-contract.js';
import {canShowLiteralPlaceholder,protectedRanges,selectMessageMatches} from './message-ranges.js';
import {updateMessageDOM} from './message-dom.js';
import {ResourceOriginContext,useSRAssetBaseUrl} from './asset-context.js';

const emptyMatches: MessageMatch[] = [];
function substitute(template:string,match:MessageMatch){
  return template.replace(/\$([$&]|\d{1,2}|<[^>]+>)/g,(whole,token:string)=>{
    if(token==='$')return '$';if(token==='&')return match.match;
    if(token.startsWith('<'))return Object.keys(match.namedGroups).length?match.namedGroups[token.slice(1,-1)]??'':whole;
    const n=Number(token);if(n>0&&n<=match.groups.length)return match.groups[n-1]??'';
    if(token.length===2&&Number(token[0])>0&&Number(token[0])<=match.groups.length)return (match.groups[Number(token[0])-1]??'')+token[1];
    return whole;
  });
}
function escapeHtml(text:string){return text.replace(/[&<>]/g,char=>char==='&'?'&amp;':char==='<'?'&lt;':'&gt;');}
class ComponentBoundary extends React.Component<{children:React.ReactNode;fallback:string;notice:string},{failed:boolean}>{
  state={failed:false};static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<span>{this.props.fallback} <ErrorNotification message={this.props.notice}/></span>:this.props.children;}
}
export const MessageContent = React.memo(function MessageContent({message,runId,styleByRole=false}:{styleByRole?:boolean;message:Pick<StageMessage, 'id' | 'role' | 'content'>;runId:string}){
  const config=useStoryConfiguration();
  const assetBaseUrl=useSRAssetBaseUrl();
  const origin=useContext(ResourceOriginContext);
  const [result,setResult]=useState<{config:typeof config;matches:MessageMatch[]}>();
  const matches = result?.config === config ? result.matches : emptyMatches;
  const [targets,setTargets]=useState<Element[]>([]),[failed,setFailed]=useState(false),[warning,setWarning]=useState(false);
  const ref=useRef<HTMLDivElement>(null),nonce=useRef(Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join(''));
  useEffect(()=>{
    let valid=true;
    if(!config.rules.length){setResult(undefined);setFailed(false);setWarning(false);return;}
    const release=config.beginMatch?.();
    const timer=setTimeout(()=>{void config.match(message.content,message.role).then(result=>{if(valid){setResult({config,matches:result.matches});setWarning(result.warning);setFailed(false);}}).catch(()=>{if(valid){setResult(undefined);setWarning(false);setFailed(true);}}).finally(release);},60);
    return()=>{valid=false;clearTimeout(timer);release?.();};
  },[message.content,message.role,config]);
  const rendered=useMemo(()=>{
    let cursor=0,raw='';const portals:Array<{key:string;component:React.ComponentType<MessageComponentProps>;props:MessageComponentProps}>=[];
    const spans = protectedRanges(message.content);
    const selected = failed ? [] : selectMessageMatches(message.content, matches, config.rules, config.components, spans);
    const fallback = failed ? [] : matches.filter(item =>
      item.replacement.type === 'component' && !selected.includes(item) && canShowLiteralPlaceholder(item, spans) &&
      !selected.some(other => item.start < other.end && item.end > other.start));
    const parts = [...selected, ...fallback].sort((a, b) => a.start - b.start);
    let structuralWarning=false,missingComponent=false;
    for(const item of parts){
      if(item.start<cursor)continue;
      raw+=message.content.slice(cursor,item.start);cursor=item.end;
      const component=item.replacement.type==='component'?config.components[item.replacement.component]:undefined;
      if(fallback.includes(item)){raw+=escapeHtml(item.match);structuralWarning=true;continue;}
      if(item.replacement.type==='component'){
        const Component=component;
        if(!Component){raw+=escapeHtml(item.match);missingComponent=true;continue;}
        const key=nonce.current+'-'+encodeURIComponent(item.ruleId)+'-'+item.start,inline=Component.srDisplay==='inline';
        raw+=inline?`<span data-sr-slot="${key}"></span>`:`\n\n<div data-sr-slot="${key}"></div>\n\n`;
        portals.push({key,component:Component,props:{match:item.match,groups:item.groups,namedGroups:item.namedGroups,message:{id:message.id,role:message.role},runId}});
      } else raw+=substitute(item.replacement.text,item);
    }
    raw+=message.content.slice(cursor);
    const document=renderWorldDocument(raw,{profile:'message',slots:new Set(portals.map(portal=>portal.key)),assetBaseUrl,origin});
    return {html:document.html,css:document.css,assetErrors:document.assetErrors,portals,structuralWarning,missingComponent};
  },[message.id,message.role,message.content,matches,config,runId,failed,assetBaseUrl,origin]);
  useLayoutEffect(()=>{
    const container=ref.current;if(!container)return;
    const template=document.createElement('template');template.innerHTML=rendered.html;
    updateMessageDOM(container,template.content);
    setTargets(Array.from(container.querySelectorAll('[data-sr-slot]')));
  },[rendered]);
  useLayoutEffect(()=>{if(ref.current)localizeDocumentTasks(ref.current,'已完成','未完成');},[rendered]);
  return <div className="sr-rich"><div className="sr-markdown sr-message-markdown" data-sr-reading-root="" data-md-role={styleByRole ? message.role : undefined} ref={ref}/>{rendered.css&&<style>{rendered.css}</style>}{rendered.assetErrors.length>0&&<ErrorNotification message={'资源无效 · '+rendered.assetErrors.join('；')}/>}{failed&&<ErrorNotification message="匹配失败"/>}{(warning||rendered.structuralWarning)&&<ErrorNotification message="规则无效"/>}{rendered.missingComponent&&<ErrorNotification message="组件缺失"/>}{rendered.portals.map(portal=>{
    const target=targets.find(node=>node.getAttribute('data-sr-slot')===portal.key);if(!target)return null;
    const Component=portal.component;return createPortal(<ComponentBoundary fallback={portal.props.match} notice={'组件错误'}><Component {...portal.props}/></ComponentBoundary>,target,portal.key);
  })}</div>;
}, (previous,next) => previous.styleByRole===next.styleByRole && previous.runId===next.runId && previous.message.id===next.message.id &&
  previous.message.role===next.message.role && previous.message.content===next.message.content);
