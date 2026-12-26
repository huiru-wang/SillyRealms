import {useCallback, useLayoutEffect, type RefObject} from 'react';
import {menuPlacement} from './menu-placement.js';

export function useAnchoredPopover(
  open:boolean, setOpen:(value:boolean)=>void,
  trigger:RefObject<HTMLButtonElement|null>, menu:RefObject<HTMLDivElement|null>,
  align:'start'|'end', minWidth:number, preferAbove=false
) {
  const place=useCallback(()=>{
    const panel=menu.current, button=trigger.current;
    if (!panel || !button) return;
    const rect=button.getBoundingClientRect(), viewport=window.visualViewport;
    const x=viewport?.offsetLeft??0, y=viewport?.offsetTop??0;
    const w=viewport?.width??innerWidth, h=viewport?.height??innerHeight;
    const maxWidth=Math.max(0,w-20);
    panel.style.maxWidth=maxWidth+'px';
    panel.style.minWidth=Math.min(Math.max(minWidth,rect.width),maxWidth)+'px';

    const list=panel.querySelector('[data-select-list]');
    const height=panel.scrollHeight+panel.offsetHeight-panel.clientHeight+(list?list.scrollHeight-list.clientHeight:0);
    const limit=Math.min(320,h*.6), bounds={top:y,bottom:y+h};
    const placement=menuPlacement(rect,bounds,bounds,Math.min(limit,height),preferAbove);
    if (!placement) { setOpen(false); return; }
    panel.dataset.side=placement.above?'above':'below';
    panel.style.maxHeight=Math.min(limit,placement.maxHeight)+'px';
    const panelRect=panel.getBoundingClientRect();
    const left=align==='end'?rect.right-panelRect.width:rect.left;
    panel.style.left=Math.max(x+10,Math.min(left,x+w-panelRect.width-10))+'px';
    panel.style.top=(placement.above?rect.top-4-panelRect.height:rect.bottom+4)+'px';
  },[align,minWidth,menu,trigger,setOpen,preferAbove]);

  useLayoutEffect(()=>{
    const panel=menu.current, button=trigger.current;
    if (!open || !panel || !button) return;
    panel.showPopover();
    const close=()=>setOpen(false);
    const outside=(event:PointerEvent)=>{
      if (!panel.contains(event.target as Node) && !button.contains(event.target as Node)) close();
    };
    const scroll=(event:Event)=>{if (!(event.target instanceof Node) || !panel.contains(event.target)) place();};
    const observer=new ResizeObserver(place);
    observer.observe(button);
    observer.observe(panel);
    const controller=new AbortController(), signal=controller.signal;
    document.addEventListener('pointerdown',outside,{capture:true,signal});
    window.addEventListener('blur',close,{signal});
    window.addEventListener('resize',place,{signal});
    window.addEventListener('scroll',scroll,{capture:true,signal});
    window.visualViewport?.addEventListener('resize',place,{signal});
    window.visualViewport?.addEventListener('scroll',place,{signal});
    return ()=>{
      controller.abort();
      observer.disconnect();
      // Inert menus finish their exit in the top layer and unmount afterwards.
      if (!panel.inert && panel.matches(':popover-open')) panel.hidePopover();
    };
  },[open,place,menu,trigger,setOpen]);
  // A frame can report a new anchor position without resizing the trigger.
  useLayoutEffect(()=>{if (open) place();});
}
