import styles from './InfoHelp.module.css';
import {menuPlacement} from './menu-placement.js';

function position(anchor:HTMLElement,panel:HTMLElement){
  const rect=anchor.getBoundingClientRect(),viewport=window.visualViewport;
  const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
  const width=viewport?.width??innerWidth,bounds={top,bottom:top+(viewport?.height??innerHeight)};
  panel.style.maxWidth=Math.min(320,width-16)+'px';
  panel.style.maxHeight='';
  const placement=menuPlacement(rect,bounds,bounds,panel.offsetHeight,true);
  if(!placement)return false;
  panel.style.maxHeight=placement.maxHeight+'px';
  const x=rect.left+(rect.width-panel.offsetWidth)/2;
  panel.style.left=Math.max(left+8,Math.min(x,left+width-panel.offsetWidth-8))+'px';
  panel.style.top=(placement.above?rect.top-4-panel.offsetHeight:rect.bottom+4)+'px';
  return true;
}

// One delegated listener set per document, including dynamically mounted stage content.
export function installTooltips(signal?:AbortSignal){
  const tip=document.createElement('div');
  tip.id='sr-hover-tip';
  tip.className=styles.panel!;
  tip.setAttribute('role','tooltip');
  tip.popover='manual';
  const options={capture:true,...signal&&{signal}};
  let active:{anchor:HTMLElement;panel:HTMLElement;title:string;mode:'hover'|'focus'|'click'}|undefined;
  let timer:number|undefined;
  const observer=new ResizeObserver(()=>{
    if(active && !active.anchor.getClientRects().length)clear();
  });
  function dismiss(){
    clearTimeout(timer);
    if(active?.panel.matches(':popover-open'))active.panel.hidePopover();
  }
  function clear(){
    if(!active)return;
    dismiss();
    observer.disconnect();
    const {anchor,title,panel}=active;
    if(panel===tip){
      // Keep a new title supplied by a render during the hover.
      if(anchor.getAttribute('title')==='')anchor.title=title;
      if(anchor.getAttribute('aria-describedby')===tip.id)anchor.removeAttribute('aria-describedby');
      tip.remove();
    }
    active=undefined;
  }
  function target(node:EventTarget|null){
    const el=node instanceof Element?node.closest('[data-sr-help],[title]'):null;
    return el instanceof HTMLElement && !(el instanceof HTMLIFrameElement)?el:null;
  }
  function show(){
    if(!active)return;
    const {anchor,panel}=active;
    if(!anchor.getClientRects().length || anchor.closest('[inert]'))return clear();
    if(panel===tip){
      document.body.append(tip);
      if(!anchor.hasAttribute('aria-describedby'))anchor.setAttribute('aria-describedby',tip.id);
    }
    panel.showPopover();
    if(!position(anchor,panel))clear();
  }
  function start(anchor:HTMLElement,mode:'hover'|'focus'|'click'){
    if(active?.anchor===anchor){
      if(mode==='hover')return;
      if(mode==='click' && active.mode==='click')return clear();
      clearTimeout(timer);
      active.mode=mode;
      show();
      return;
    }
    clear();
    const help=anchor.dataset.srHelp;
    const title=anchor.title;
    const panel=help?document.getElementById(help):tip;
    if(panel?.popover!=='manual' || !panel.classList.contains(styles.panel!) || (panel===tip && !title.trim()))return;
    if(panel===tip){
      // Empty title suppresses the browser tooltip, including inherited titles.
      anchor.title='';
      tip.textContent=title;
    }
    active={anchor,panel,title,mode};
    observer.observe(anchor);
    if(mode==='hover')timer=window.setTimeout(show,help?180:380);
    else show();
  }
  document.addEventListener('pointerover',event=>{
    if(event.pointerType==='touch' || event.buttons || active?.mode==='click')return;
    const anchor=target(event.target);
    if(anchor)start(anchor,'hover');
  },options);
  document.addEventListener('pointerout',event=>{
    if(active?.mode==='hover' && target(event.relatedTarget)!==active.anchor)clear();
  },options);
  document.addEventListener('focusin',event=>{
    const anchor=target(event.target);
    if(anchor?.matches(':focus-visible'))start(anchor,'focus');
  },options);
  document.addEventListener('focusout',event=>{
    if(active?.mode!=='hover' && active?.anchor===event.target)clear();
  },options);
  document.addEventListener('pointerdown',event=>{
    if(active?.anchor===target(event.target)){
      if(active?.panel===tip)dismiss();
    }else clear();
  },options);
  document.addEventListener('click',event=>{
    const anchor=target(event.target);
    if(anchor?.dataset.srHelp)start(anchor,'click');
  },options);
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape' || !active || event.isComposing)return;
    if(active.panel.matches(':popover-open')){
      event.preventDefault();
      event.stopPropagation();
    }
    if(active.mode==='hover')dismiss();else clear();
  },options);
  window.addEventListener('scroll',clear,options);
  window.addEventListener('resize',clear,options);
  window.addEventListener('blur',clear,{...options,capture:false});
  signal?.addEventListener('abort',clear,{once:true});
}
