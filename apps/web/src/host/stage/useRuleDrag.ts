import {useLayoutEffect,useRef,type PointerEvent} from 'react';
import {liftSortable} from '../../ui/components/ui/lift-sortable.js';

export function useRuleDrag(enabled:boolean,order:string,move:(from:number,to:number,pointer:boolean)=>void){
  const cancel=useRef<()=>void>(undefined);
  const landing=useRef<ReturnType<typeof liftSortable>>(undefined);
  useLayoutEffect(()=>()=>landing.current?.cancel(),[]);
  useLayoutEffect(()=>()=>cancel.current?.(),[enabled,order]);

  return (event:PointerEvent<HTMLDivElement>)=>{
    if(!enabled||event.button!==0||!event.isPrimary)return;
    const target=event.target as Element;
    if(target.closest('button')||(event.pointerType==='touch'&&!target.closest('[data-rule-grip]')))return;
    // A pointer drag must not move keyboard focus onto the rule.
    event.preventDefault();
    cancel.current?.();
    landing.current?.cancel();
    const row:HTMLDivElement=event.currentTarget;
    const {pointerId,clientX:x,clientY:y}=event;
    const list=row.parentElement!;
    const controller=new AbortController(),{signal}=controller;
    let drag:ReturnType<typeof liftSortable>|undefined;
    function cleanup(){
      controller.abort();
      if(row.hasPointerCapture(pointerId))row.releasePointerCapture(pointerId);
      drag?.cancel();
      cancel.current=undefined;
    }
    cancel.current=cleanup;
    row.setPointerCapture(pointerId);
    row.addEventListener('pointermove',e=>{
      if(e.pointerId!==pointerId||(!drag&&Math.hypot(e.clientX-x,e.clientY-y)<7))return;
      drag??=liftSortable(list,row,x,y,'data-rule');
      drag.move(e.clientX,e.clientY);
    },{signal});
    row.addEventListener('pointerup',e=>{
      if(e.pointerId!==pointerId)return;
      controller.abort();
      cancel.current=undefined;
      landing.current=drag;
      drag?.drop(e.clientX,e.clientY,destination=>move(Number(row.dataset.rule),Number(destination.dataset.rule),true));
    },{signal});
    row.addEventListener('lostpointercapture',cleanup,{signal});
    row.addEventListener('pointercancel',cleanup,{signal});
    window.addEventListener('blur',cleanup,{signal});
    window.addEventListener('keydown',e=>{
      if(e.key==='Escape'){
        e.preventDefault();
        cleanup();
      }
    },{signal,capture:true});
  };
}
