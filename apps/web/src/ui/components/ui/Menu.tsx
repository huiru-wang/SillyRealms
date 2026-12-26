import {useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Ellipsis} from 'lucide-react';
import {Button,IconButton} from './Button.js';
import {menuPlacement} from './menu-placement.js';

export type MenuItem={id?:string;label:string;disabled?:boolean;checked?:boolean;danger?:boolean;separatorBefore?:boolean;onSelect?:()=>void;href?:string};

export function Menu({label,items,triggerContent,context,disabled=false}:{label:string;items:MenuItem[];context?:'world'|'node'|'session';triggerContent?:ReactNode;disabled?:boolean}){
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
 const id=useId();
 const [open,setOpen]=useState(false);
 function move(key:string){
  const choices=Array.from(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')??[]);
  const index=choices.indexOf(document.activeElement as HTMLElement);
  const next=key==='Home'?0:key==='End'?choices.length-1:key==='ArrowDown'?(index+1)%choices.length:(index<=0?choices.length-1:index-1);
  choices[next]?.focus();
 }
 useLayoutEffect(()=>{
  if(!open||!trigger.current||!panel.current)return;
  const anchor=trigger.current,menu=panel.current;
  const place=()=>{
   const rect=anchor.getBoundingClientRect(),gap=4,margin=10;
   const viewport=window.visualViewport;
   const top=viewport?.offsetTop??0,bounds={top,bottom:top+(viewport?.height??window.innerHeight)};
   const boundary=anchor.closest('form,[data-world-content],[role="dialog"],main')?.getBoundingClientRect()??bounds;
   const placement=menuPlacement(rect,boundary,bounds,menu.scrollHeight);
   if(!placement){setOpen(false);return;}
   const above=placement.above;
   menu.dataset.side=above?'above':'below';
   const left=viewport?.offsetLeft??0, width=viewport?.width??window.innerWidth;
   menu.style.maxWidth=Math.max(0,width-2*margin)+'px';
   menu.style.maxHeight=placement.maxHeight+'px';
   menu.style.left=Math.max(left+margin,Math.min(rect.right-menu.offsetWidth,left+width-menu.offsetWidth-margin))+'px';
   menu.style.top=(above?rect.top-gap-menu.offsetHeight:rect.bottom+gap)+'px';
  };
  place();
  function escape(e:KeyboardEvent){
   if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing){e.preventDefault();e.stopPropagation();setOpen(false);}
  }
  document.addEventListener('keydown',escape,true);
  function outside(e:PointerEvent){if(!menu.contains(e.target as Node)&&!anchor.contains(e.target as Node))setOpen(false);}
  function scroll(e:Event){if(!menu.contains(e.target as Node))place();}
  document.addEventListener('pointerdown',outside);
  window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place);
  window.addEventListener('resize',place);document.addEventListener('scroll',scroll,true);
  return ()=>{document.removeEventListener('keydown',escape,true);window.visualViewport?.removeEventListener('resize',place);window.visualViewport?.removeEventListener('scroll',place);document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',place);document.removeEventListener('scroll',scroll,true);};
 },[open]);
 const props={ref:trigger,'aria-label':label,'aria-expanded':open,'aria-haspopup':'menu' as const,'aria-controls':open?id:undefined,disabled,
  onClick:()=>setOpen(!open),
  onKeyDown:(e:React.KeyboardEvent)=>{
   if(e.key==='Tab'){setOpen(false);return;}
   if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
   e.preventDefault();
   if(open)move(e.key);else setOpen(true);
  }};
 return <>{triggerContent?<Button {...props} variant="ghost" size="compact">{triggerContent}</Button>:<IconButton {...props}><Ellipsis size={19}/></IconButton>}
  {open&&createPortal(<div id={id} ref={panel} role="menu" aria-label={label} className={'sr-menu sr-flyout'+(context?' sr-'+context+'-actions':'')} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)&&e.relatedTarget!==trigger.current)setOpen(false);}}
   onKeyDown={e=>{
    if(e.key==='Tab'){setOpen(false);return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();
    move(e.key);
   }}>
   {items.map(item=>{
    const content=<span>{item.label}</span>;
    const attrs={className:"sr-menu-item",role:item.checked===undefined?'menuitem':'menuitemradio','aria-checked':item.checked,tabIndex:-1,'data-danger':item.danger,'data-divider':item.separatorBefore,onClick:()=>{setOpen(false);item.onSelect?.();}};
    return item.href?<a key={item.id??item.label} {...attrs} href={item.href}>{content}</a>:<button key={item.id??item.label} {...attrs} type="button" disabled={item.disabled}>{content}</button>;
   })}
  </div>,trigger.current?.closest('[role="dialog"]')??document.body)}
 </>;
}
