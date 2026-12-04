import {useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Check,Ellipsis} from 'lucide-react';
import {Button,IconButton} from './Button';
import {menuPlacement} from './menu-placement';
import {restoreDialogFocus} from './focus';

export type MenuItem={id?:string;label:string;icon?:ReactNode;disabled?:boolean;checked?:boolean;danger?:boolean;separatorBefore?:boolean;onSelect?:()=>void;href?:string};

export function Menu({label,items,triggerContent,context,disabled=false}:{label:string;items:MenuItem[];context?:'preset'|'world'|'node'|'session';triggerContent?:ReactNode;disabled?:boolean}){
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
 const id=useId();
 const [open,setOpen]=useState(false);
 const keyboard=useRef(false);
 function close(restore:boolean){
  if(restore&&trigger.current)restoreDialogFocus(trigger.current,keyboard.current);
  setOpen(false);
 }
 useLayoutEffect(()=>{
  if(!open||!trigger.current||!panel.current)return;
  const anchor=trigger.current,menu=panel.current;
  const place=()=>{
   const rect=anchor.getBoundingClientRect(),gap=4,margin=8;
   const viewport=window.visualViewport;
   const top=viewport?.offsetTop??0,bounds={top,bottom:top+(viewport?.height??window.innerHeight)};
   const boundary=anchor.closest('form,[data-world-content],[role="dialog"],main')?.getBoundingClientRect()??bounds;
   const placement=menuPlacement(rect,boundary,bounds,menu.scrollHeight);
   if(!placement){setOpen(false);return;}
   const above=placement.above;
   menu.style.maxHeight=placement.maxHeight+'px';
   menu.style.left=Math.max(margin,Math.min(rect.right-menu.offsetWidth,window.innerWidth-menu.offsetWidth-margin))+'px';
   menu.style.top=(above?rect.top-gap-menu.offsetHeight:rect.bottom+gap)+'px';
  };
  place();
  const first=menu.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)');
  (keyboard.current&&first?first:menu).focus({preventScroll:true});
  function outside(e:PointerEvent){if(!menu.contains(e.target as Node)&&!anchor.contains(e.target as Node))setOpen(false);}
  function scroll(e:Event){if(!menu.contains(e.target as Node))place();}
  document.addEventListener('pointerdown',outside);
  window.addEventListener('resize',place);document.addEventListener('scroll',scroll,true);
  return ()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',place);document.removeEventListener('scroll',scroll,true);};
 },[open]);
 const props={ref:trigger,'aria-label':label,'aria-expanded':open,'aria-haspopup':'menu' as const,'aria-controls':open?id:undefined,disabled,
  onClick:(e:React.MouseEvent)=>{keyboard.current=e.detail===0;setOpen(!open);},
  onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='ArrowDown'){e.preventDefault();keyboard.current=true;setOpen(true);}}};
 return <>{triggerContent?<Button {...props} variant="ghost" size="compact">{triggerContent}</Button>:<IconButton {...props}><Ellipsis size={19}/></IconButton>}
  {open&&createPortal(<div id={id} ref={panel} role="menu" aria-label={label} tabIndex={-1} className={'sr-menu sr-flyout'+(context?' sr-'+context+'-actions':'')} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)&&e.relatedTarget!==trigger.current)setOpen(false);}}
   onPointerDown={()=>{keyboard.current=false;}} onKeyDown={e=>{
    keyboard.current=true;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);return;}
    if(e.key==='Tab'){close(true);return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();
    const choices=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)'));
    const index=choices.indexOf(document.activeElement as HTMLElement);
    const next=e.key==='Home'?0:e.key==='End'?choices.length-1:e.key==='ArrowDown'?(index+1)%choices.length:(index<=0?choices.length-1:index-1);
    choices[next]?.focus();
   }}>
   {items.map(item=>{
    const content=<>{item.icon}<span>{item.label}</span>{item.checked&&<Check size={14}/>}</>;
    const attrs={className:"sr-menu-item",role:item.checked===undefined?'menuitem':'menuitemradio','aria-checked':item.checked,tabIndex:-1,'data-danger':item.danger,'data-divider':item.separatorBefore,onClick:()=>{close(true);item.onSelect?.();}};
    return item.href?<a key={item.id??item.label} {...attrs} href={item.href}>{content}</a>:<button key={item.id??item.label} {...attrs} type="button" disabled={item.disabled}>{content}</button>;
   })}
  </div>,trigger.current?.closest('[role="dialog"]')??document.body)}
 </>;
}
