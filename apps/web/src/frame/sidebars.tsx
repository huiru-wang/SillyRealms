import {useContext,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import type {SidebarLayout} from '@sillyrealms/contracts/frame';
import {FeedbackContext} from './extensions.js';

export type Item={name:string;key:string;content:ReactNode};
type Side='left'|'right';
type Props=Record<Side,Item[]>&{layouts:SidebarLayout[];children:ReactNode};
export function Sidebars(props:Props){
  const {t}=useTranslation('stage'),send=useContext(FeedbackContext);
  const container=useRef<HTMLDivElement>(null);
  const [width,resize]=useState(window.innerWidth);
  const [dragging,drag]=useState(false);
  const [layouts,save]=useState(props.layouts);
  const narrow=width<820;
  useLayoutEffect(()=>{
    const el=container.current!;
    const observer=new ResizeObserver(()=>resize(el.clientWidth));
    resize(el.clientWidth);observer.observe(el);return ()=>observer.disconnect();
  },[]);
  const current=(side:Side):SidebarLayout=>{
    const saved=layouts.find(s=>s.side===side&&s.narrow===narrow);
    const items=props[side];
    return {side,narrow,selected:items.find(i=>i.key===saved?.selected)?.key??items[0]?.key??'',
      open:items.length>0&&(saved?.open??!narrow),width:saved?.width??288};
  };
  const left=current('left'),right=current('right');
  const latest=layouts.find(s=>s.narrow===narrow)?.side??'right';
  if(narrow&&left.open&&right.open)(latest==='left'?right:left).open=false;
  const drawer=narrow&&(left.open?left:right.open?right:null);
  function update(row:SidebarLayout){
    const changes=[row];
    if(narrow&&row.open)changes.push({...row.side==='left'?right:left,open:false});
    save(prev=>[...changes,...prev.filter(p=>!changes.some(c=>c.side===p.side&&c.narrow===p.narrow))]);
    for(const layout of changes)send({type:'ui.layout.changed',layout});
  }
  useLayoutEffect(()=>{
    for(const row of [left,right]){
      const saved=layouts.find(s=>s.narrow===narrow&&s.side===row.side);
      if(saved&&(saved.selected!==row.selected||saved.open!==row.open))update(row);
    }
  },[left.selected,right.selected,left.open,right.open,narrow]);
  useLayoutEffect(()=>{
    if(!drawer)return;
    const root=container.current!;
    const close=()=>root.querySelector<HTMLButtonElement>('.world-close:not([hidden])')?.click();
    const Watcher=(window as Window&{CloseWatcher?:new()=>EventTarget&{destroy():void}}).CloseWatcher;
    const watcher=Watcher?new Watcher():null;
    watcher?.addEventListener('close',close);
    function escape(event:KeyboardEvent){
      if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||document.querySelector('dialog[open]'))return;
      event.preventDefault();
      close();
    }
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('keydown',escape);
      watcher?.destroy();
    };
  },[drawer&&drawer.side]);
  const available=width-400;
  const first=latest==='left'?left:right,other=latest==='left'?right:left;
  const a=first.open?Math.max(200,Math.min(first.width,available-(other.open?other.width:0))):0;
  const b=other.open?Math.max(200,Math.min(other.width,available-a)):0;
  function side(row:SidebarLayout){
    const {side,open,selected}=row,items=props[side];
    const label=t('ui.'+side),size=row===first?a:b;
    const limit=available-((side==='left'?right:left).open?200:0);
    const change=(width:number)=>update({...row,width:Math.round(Math.max(200,Math.min(limit,width)))});
    const toggle=()=>update({...row,open:!open});
    // Keep the moving edge and the reading column on the same flex track.
    return <div className="world-rail" style={{width:open&&!narrow?size:0}}>
      {!!items.length&&<>
        <button className="world-edge" data-side={side} aria-label={t(open?'ui.close':'ui.open')+label} aria-expanded={open}
          onClick={toggle}>
          <span aria-hidden="true" data-direction={(side==='left')===open?'left':'right'}/>
        </button>
        <aside role={narrow?'dialog':undefined} data-sr-sidebar={side} data-narrow={narrow} style={narrow?{}:{width:size||Math.max(200,Math.min(row.width,limit))}} aria-label={label} aria-hidden={!open} inert={!open}>
          <button className="world-close" hidden={!narrow||!open} onClick={toggle}>{t('ui.close')}</button>
          <div className="world-divider" hidden={narrow} style={{[side==='left'?'right':'left']:-4}} role="separator" aria-label={label}
            tabIndex={0} aria-orientation="vertical" aria-valuemin={200} aria-valuemax={limit} aria-valuenow={size}
            onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag(true);}}
            onLostPointerCapture={()=>drag(false)}
            onPointerMove={e=>{
              if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
              const bounds=e.currentTarget.parentElement!.getBoundingClientRect();
              change(side==='left'?e.clientX-bounds.left:bounds.right-e.clientX);
            }}
            onKeyDown={e=>{
              if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
              e.preventDefault();change(size+((e.key==='ArrowRight')===(side==='left')?16:-16));
            }}/>
          {items.length>1&&<div className="world-tabs" role="tablist">{items.map(item=>
            <button key={item.key} role="tab" data-tab-key={item.key} aria-selected={item.key===selected}
              tabIndex={item.key===selected?0:-1}
              onKeyDown={e=>{
                const index=items.indexOf(item);
                const keys:Record<string,number>={Home:0,End:items.length-1,ArrowRight:(index+1)%items.length,ArrowLeft:(index+items.length-1)%items.length};
                const next=keys[e.key];
                if(next===undefined)return;
                e.preventDefault();
                update({...row,selected:items[next]!.key});
                e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              }}
              onClick={()=>update({...row,selected:item.key})}>{item.name}</button>)}</div>}
          {items.map(item=><div key={item.key} className="world-panel" hidden={item.key!==selected} inert={item.key!==selected}>{item.content}</div>)}
        </aside>
      </>}
    </div>;
  }
  return <div className="world-body" data-dragging={dragging} ref={container}>
    <div className="drawer-shade" inert={!drawer} onClick={()=>drawer&&update({...drawer,open:false})}/>
    {side(left)}<div className="world-reading" inert={!!drawer}>{props.children}</div>{side(right)}
  </div>;
}
