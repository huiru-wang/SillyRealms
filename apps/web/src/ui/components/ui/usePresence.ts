import {useLayoutEffect,useState,type RefObject} from 'react';

// Build output can express the same CSS time as either 220ms or .22s.
export function layoutMotion(element:HTMLElement){
  const tokens=getComputedStyle(element);
  const time=tokens.getPropertyValue('--motion-layout').trim();
  return {
    duration:parseFloat(time)*(time.endsWith('ms')?1:1000),
    easing:tokens.getPropertyValue('--ease-layout').trim()
  };
}

// Keep the last view for its CSS exit only. Callers make it inert on close.
// Observe the element itself, never child animations (e.g. loading indicators).
export function usePresence<T>(ref:RefObject<HTMLElement|null>,value:T|null){
  const [last,retain]=useState(value);
  useLayoutEffect(()=>{
    if(value!==null){retain(value);return;}
    if(last===null)return;
    const animations=ref.current?.getAnimations()??[];
    if(!animations.length||matchMedia('(prefers-reduced-motion: reduce)').matches){
      retain(null);
      return;
    }
    let cancelled=false;
    void Promise.allSettled(animations.map(animation=>animation.finished)).then(()=>{
      if(!cancelled)retain(null);
    });
    return ()=>{cancelled=true;};
  },[value,last,ref]);
  return value??last;
}
