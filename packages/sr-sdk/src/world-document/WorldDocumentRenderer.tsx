import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {localizeDocumentTasks,renderWorldDocument} from './render.js';
import {useSRAssetBaseUrl} from '../asset-context.js';
import {parseSRAssetBaseUrl} from '../asset-url.js';

import defaultMarkdownCSS from '../markdown/default.css?inline';
import {applyReadingStyle, subscribeReadingStyle} from '../markdown/reading-style-dom.js';

const baseStyle = '@layer sr-prose-default{html,body{margin:0;min-height:0;background:var(--sr-document-background,#fff)}body{font-family:system-ui,sans-serif;color:var(--sr-document-ink,#20212a)}}';
export function WorldDocumentRenderer({content,title,presentation='isolated',density='reading',className='',showStyleWarning=true}:{content:string;title?:string;presentation?:'isolated'|'inline';density?:'reading'|'chat';className?:string;showStyleWarning?:boolean}){
  const {t,i18n}=useTranslation('stage');
  const assetBaseUrl=useSRAssetBaseUrl();
  const inline=useRef<HTMLDivElement>(null);
  const frame=useRef<HTMLIFrameElement>(null);
  const [themeVersion,setThemeVersion]=useState(0);
  const [background,setBackground]=useState('');
  useEffect(()=>{const observer=new MutationObserver(()=>setThemeVersion(version=>version+1));observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme']});return()=>observer.disconnect();},[]);
  useLayoutEffect(()=>{
    let node=frame.current?.parentElement;
    while(node){
      const color=getComputedStyle(node).backgroundColor;
      if(color!=='transparent' && color!=='rgba(0, 0, 0, 0)'){setBackground(color);return;}
      node=node.parentElement;
    }
    setBackground(getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()||'#fff');
  },[themeVersion,presentation]);
  const rendered=useMemo(()=>renderWorldDocument(content,{profile:presentation==='isolated'?'document':'message',assetBaseUrl}),[content,presentation,assetBaseUrl]);
  const srcDoc=useMemo(()=>{
    const hostStyle=getComputedStyle(document.documentElement);
    const ink=hostStyle.getPropertyValue('--text').trim();
    const color=CSS.supports('color',ink)?ink:'#20212a';
    const bg=CSS.supports('color',background)?background:'#fff';
    const palette = ['reading-text','reading-bg','reading-border','reading-surface','reading-muted','accent'].map(name => {
      const value = hostStyle.getPropertyValue('--' + name).trim();
      return CSS.supports('color',value) ? '--'+name+':'+value+';' : '';
    }).join('');
    const mode = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    let assetOrigin='';
    try {if(assetBaseUrl)assetOrigin=' '+parseSRAssetBaseUrl(assetBaseUrl).origin;}catch{/* Invalid local images already have a visible diagnostic. */}
    return `<!doctype html><html data-theme="${mode}"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src https:${assetOrigin}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{${palette}--sr-document-ink:${color};--sr-document-background:${bg}}${baseStyle}${defaultMarkdownCSS}</style>${rendered.head}<style>html,body{height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important}html{overflow-y:clip!important}body{display:flow-root!important}</style></head><body><main class="sr-markdown" data-sr-reading-root>${rendered.html}</main></body></html>`;
  },[rendered,themeVersion,background,assetBaseUrl]);
  useLayoutEffect(()=>{
    const el=frame.current;if(!el)return;
    let observer:ResizeObserver|undefined,doc:Document|null=null;
    const update=()=>{
      if(!doc?.body || !el.clientWidth)return;
      // The html box measures the document's natural flow (including margins).
      // Its scrollHeight also includes the iframe viewport and would prevent shrinking.
      const body=doc.body;
      const height=Math.ceil(Math.max(doc.documentElement.getBoundingClientRect().height,
        body.getBoundingClientRect().top+body.scrollHeight));
      const size=height+'px';
      if(el.style.height!==size)el.style.height=size;
    };
    const setup=()=>{observer?.disconnect();doc?.removeEventListener('load',update,true);doc=el.contentDocument;if(!doc?.body)return;applyReadingStyle(doc);update();observer=new ResizeObserver(update);observer.observe(doc.documentElement);doc.addEventListener('load',update,true);};
    const unsubscribe=subscribeReadingStyle(()=>{if(doc?.body){applyReadingStyle(doc);update();}});
    el.addEventListener('load',setup);
    setup();
    return()=>{unsubscribe();el.removeEventListener('load',setup);doc?.removeEventListener('load',update,true);observer?.disconnect();};
  },[srcDoc,presentation]);
  useLayoutEffect(()=>{
    const element=frame.current;
    const update=()=>{
      if(inline.current)localizeDocumentTasks(inline.current,t('document.taskComplete'),t('document.taskIncomplete'));
      const doc=element?.contentDocument;
      if(doc?.body){doc.documentElement.lang=i18n.resolvedLanguage??i18n.language;localizeDocumentTasks(doc.body,t('document.taskComplete'),t('document.taskIncomplete'));}
    };
    update();element?.addEventListener('load',update);
    return()=>element?.removeEventListener('load',update);
  },[rendered,presentation,t,i18n]);
  const assetNotice=rendered.assetErrors.length>0?<p role="status" style={{fontSize:'0.8rem',opacity:0.75}} title={rendered.assetErrors.join('; ')}>{t('document.invalidAsset')}</p>:null;
  if(presentation==='inline')return <>{assetNotice}{rendered.css&&<style>{rendered.css}</style>}<div ref={inline} data-sr-reading-root="" className={`sr-rich sr-markdown ${className}`} data-density={density} dangerouslySetInnerHTML={{__html:rendered.html}}/></>;
  return <>{assetNotice}{showStyleWarning&&rendered.removedStyles&&<p role="status" style={{fontSize:"0.8rem",opacity:0.75}}>{t('document.stylesHidden')}</p>}<iframe ref={frame} title={title??t('document.title')} className={`character-document ${className}`} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={srcDoc} style={{display:'block',width:'100%',border:0}}/></>;
}
