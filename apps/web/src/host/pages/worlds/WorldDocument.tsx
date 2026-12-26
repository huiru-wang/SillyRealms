import {useSurface} from '../../controls/appearance/index.js';
import {useLayoutEffect,useMemo,useRef} from 'react';
import {renderWorldDocument} from '../../../ui/world-document/render.js';
import {useSRAssetBaseUrl} from '../../../ui/asset-context.js';
import css from '../../../ui/markdown/default.css?inline';

export function WorldDocument({content,title}:{content:string;title:string}){
  const {surface:{theme:{reading}}}=useSurface();
  const base=useSRAssetBaseUrl(),target=useRef<HTMLDivElement>(null);
  const result=useMemo(()=>renderWorldDocument(content,{profile:'document',assetBaseUrl:base,origin:location.origin}),[content,base]);
  useLayoutEffect(()=>{
    const el=target.current!,root=el.shadowRoot??el.attachShadow({mode:'open'});
    const style=document.createElement('style'),body=document.createElement('article');
    style.textContent=':host{display:block;color:var(--text);font:15px/1.7 system-ui,sans-serif}*{box-sizing:border-box}'+css+'\n'+(reading??'')+'\n'+result.css;
    body.className='sr-markdown';body.dataset.srReadingRoot='';body.dataset.density='reading';body.innerHTML=result.html;root.replaceChildren(style,body);
  },[result,reading]);
  return <div ref={target} aria-label={title}/>;
}
