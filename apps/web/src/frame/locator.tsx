import {useContext,useLayoutEffect,useState,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import type {SessionRuntimeView} from '@sillyrealms/contracts/session';
import type {UIControl} from '@sillyrealms/contracts/frame';
import {keyOf,localize} from '@sillyrealms/contracts/stage';
import {reveal} from './story-tabs.js';
import {controls} from './controls.js';
import {FeedbackContext} from './extensions.js';

function rectangles(root:Element){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
  const boxes:DOMRect[]=[];
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const el=node instanceof Element?node:node.parentElement;
    if(!el||getComputedStyle(el).visibility!=='visible')continue;
    if(node instanceof Element)boxes.push(...node.getClientRects());
    else if(node.textContent?.trim()){
      const range=document.createRange();
      range.selectNodeContents(node);boxes.push(...range.getClientRects());
    }
  }
  return boxes.filter(b=>b.width&&b.height);
}

function storyAfterRects(root:HTMLElement){
  if(root.closest('.stage-after[hidden]')){
    const toggle=document.querySelector('[data-story-after-toggle]');
    return toggle?[toggle.getBoundingClientRect()]:[];
  }
  const panel=root.closest('.stage-after-panel');
  const content=panel?.hasAttribute('hidden')?[]:rectangles(root);
  if(content.length)return content;
  const id=panel?.getAttribute('aria-labelledby');
  const tab=id&&document.getElementById(id);
  if(!tab||!tab.parentElement)return [];
  const strip=tab.parentElement.getBoundingClientRect(),rect=tab.getBoundingClientRect();
  // Keep a clipped tab's marker inside the strip without moving the reader's selection.
  if(rect.right<=strip.left||rect.left>=strip.right)return [strip];
  const left=Math.max(strip.left,rect.left);
  return [new DOMRect(left,rect.top,Math.min(strip.right,rect.right)-left,rect.height)];
}

type Located='found'|'empty'|'closed'|'narrow';

function asideRects(key:string):DOMRect[]|Located{
  const area=document.querySelector<HTMLElement>('.world-reading > .stage-reading');
  if(!area)return 'empty';
  if(area.dataset.aside==='narrow')return 'narrow';
  if(area.dataset.aside==='closed'){
    const button=area.querySelector('[data-story-aside-toggle]');
    return button?[button.getBoundingClientRect()]:'closed';
  }
  const bounds=area.querySelector('.stage-column-bounds')!.getBoundingClientRect();
  let best:HTMLElement|undefined,height=0;
  for(const node of area.querySelectorAll<HTMLElement>('.stage-aside-track > .stage-aside')){
    const box=node.getBoundingClientRect();
    const overlap=Math.min(bounds.bottom,box.bottom)-Math.max(bounds.top,box.top);
    if(overlap>height){best=node;height=overlap;}
  }
  if(!best)return 'empty';
  const tab=Array.from(best.querySelectorAll<HTMLElement>(':scope > .stage-after-tabs > [data-story-key]'))
    .find(node=>node.dataset.storyKey===key);
  const clip=(box:DOMRect)=>{
    const top=Math.max(bounds.top,box.top),bottom=Math.min(bounds.bottom,box.bottom);
    return bottom>top?[new DOMRect(box.left,top,box.width,bottom-top)]:[];
  };
  if(tab&&tab.getAttribute('aria-selected')!=='true'){
    reveal(tab.parentElement!,tab);
    return clip(tab.getBoundingClientRect());
  }
  const panel=best.querySelector<HTMLElement>(':scope > .stage-aside-panel:not([hidden])');
  return clip((panel?.clientHeight?panel:tab??best).getBoundingClientRect());
}

export function Locator({view}:{view:SessionRuntimeView}){
  const send=useContext(FeedbackContext),{i18n}=useTranslation('stage');
  const [request,set]=useState<Extract<UIControl,{type:'ui.locate'}>>();
  const box=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>controls.subscribe(msg=>{if(msg.type==='ui.locate')set(msg);}),[]);
  useLayoutEffect(()=>{
    const target=request?.target,el=box.current;
    if(!target||!el)return;
    const source=view.ui[target.providerId];
    const slot=source?.slots.find(s=>s.id===target.id);
    if(!slot||source?.version!==target.version)return;
    const key=keyOf(target);
    let last='',frame=0;
    function status(value:Located){
      if(last===value)return;
      last=value;send({type:'ui.located',target:target!,status:value});
    }
    if(!view.runtimeConfig.ui.components.some(c=>keyOf(c)===key&&c.enabled)){status('closed');return;}
    const name=localize(slot.name,i18n.language);
    const regularRects=()=>{
      const root=Array.from(document.querySelectorAll<HTMLElement>('[data-sr-contribution]')).find(node=>node.dataset.srContribution===key);
      const side=root?.closest('aside');
      const marker=side?.inert?document.querySelector('.world-edge[data-side='+side.dataset.srSidebar+']'):
        root?.closest('.world-panel[hidden]')?Array.from(side?.querySelectorAll<HTMLElement>('[data-tab-key]')??[]).find(node=>node.dataset.tabKey===key):
        root?.closest('[hidden]')?document.querySelector('[data-composer-expand]'):
        root?.closest('[data-folded=true]')?document.querySelector('[data-tools-toggle]'):null;
      return slot.slot==='story.after'&&root?storyAfterRects(root):
        marker?[marker.getBoundingClientRect()]:root?rectangles(root):[];
    };
    const measure=()=>{
      const rects=slot.slot==='story.run.aside'?asideRects(key):regularRects();
      el.hidden=typeof rects==='string'||!rects.length;
      if(typeof rects==='string')status(rects);
      else if(!rects.length)status('empty');
      else {
        status('found');
        let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
        for(const b of rects){x=Math.min(x,b.left);y=Math.min(y,b.top);right=Math.max(right,b.right);bottom=Math.max(bottom,b.bottom);}
        const direction=bottom<=0?'↑ ':y>=innerHeight?'↓ ':right<=0?'← ':x>=innerWidth?'→ ':'';
        x=Math.min(Math.max(x,0),innerWidth-24);y=Math.min(Math.max(y,0),innerHeight-24);
        Object.assign(el.style,{left:x+'px',top:y+'px',width:Math.max(8,Math.min(innerWidth,right)-x)+'px',height:Math.max(8,Math.min(innerHeight,bottom)-y)+'px'});
        const tag=el.firstElementChild as HTMLElement;
        tag.style.left=Math.min(0,innerWidth-x-tag.offsetWidth-5)+'px';
        if(tag.textContent!==direction+name)tag.textContent=direction+name;
      }
      frame=requestAnimationFrame(measure);
    };
    measure();
    return ()=>{cancelAnimationFrame(frame);el.hidden=true;};
  },[request,view,i18n.language,send]);
  return <div ref={box} hidden className="stage-locator"><span/></div>;
}
