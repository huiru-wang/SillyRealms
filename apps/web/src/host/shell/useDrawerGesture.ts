import {useLayoutEffect, type RefObject} from 'react';
import {canStartDrawerDrag, DrawerDrag, ownsGesture} from './drawer-gesture.js';

export function useDrawerGesture(shell: RefObject<HTMLDivElement | null>, enabled: boolean, open: boolean, width: number, route: string, settle: (open: boolean) => void) {
  useLayoutEffect(() => {
    if (!enabled || !shell.current) return;
    const root = shell.current;
    const sidebar = root.querySelector<HTMLElement>('#sr-sidebar')!;
    let active: {drag: DrawerDrag; id: number; source: Element} | undefined;

    function reset() {
      active = undefined;
      root.removeAttribute('data-swiping');
      root.style.removeProperty('--drawer-progress');
    }

    function start(target: Element, x: number, y: number, time: number, id: number, source: Element) {
      reset();
      const offset = source instanceof HTMLIFrameElement ? source.getBoundingClientRect().left : 0;
      if (!canStartDrawerDrag(x + offset,window.innerWidth,open) || ownsGesture(target,root)) return false;
      if (document.querySelector('[aria-modal="true"]:not(#sr-sidebar),:popover-open')) return false;
      active = {drag:new DrawerDrag(x,y,time,sidebar.getBoundingClientRect().right,width,open),id,source};
      return true;
    }

    function move(x: number, y: number, time: number) {
      if (!active) return;
      const progress = active.drag.move(x,y,time);
      if (progress === 'cancel') return reset();
      if (progress === 'pending') return;
      root.setAttribute('data-swiping','');
      root.style.setProperty('--drawer-progress',String(progress));
    }

    const listeners = new AbortController();
    const options = {capture:true,passive:true,signal:listeners.signal};
    root.addEventListener('touchstart',event => {
      const point = event.touches[0]!;
      if (event.touches.length !== 1 || event.defaultPrevented || !(event.target instanceof Element)) return reset();
      start(event.target,point.clientX,point.clientY,event.timeStamp,point.identifier,root);
    },options);
    root.addEventListener('touchmove',event => {
      if (active?.source !== root) return;
      const point = event.touches[0]!;
      if (!event.cancelable || event.touches.length !== 1 || point.identifier !== active.id) return reset();
      move(point.clientX,point.clientY,event.timeStamp);
      if (active?.drag.dragging) event.preventDefault();
    },{...options,passive:false});
    root.addEventListener('touchend',event => {
      if (active?.source !== root) return;
      const point = event.changedTouches[0];
      if (active.drag.dragging && point?.identifier === active.id && !event.touches.length) {
        if (event.cancelable) event.preventDefault();
        settle(active.drag.release(point.clientX,event.timeStamp));
      }
      reset();
    },{...options,passive:false});
    root.addEventListener('touchcancel',reset,options);
    root.addEventListener('sr:document-touch',event => {
      const source = event.target;
      if (!(source instanceof HTMLIFrameElement) || source.inert) return;
      const {phase,x,y,time,id} = (event as CustomEvent).detail;
      if (phase === 'start') {
        if (start(source,x,y,time,id,source)) event.preventDefault();
      } else if (active?.source === source && active.id === id) {
        if (phase === 'move') move(x,y,time);
        else {
          if (phase === 'end' && active.drag.dragging) settle(active.drag.release(x,time));
          reset();
        }
      }
    },{...options,passive:false});
    window.addEventListener('blur',reset,options);
    const observer = new MutationObserver(() => {
      if (active && !root.contains(active.source)) reset();
    });
    observer.observe(root,{childList:true,subtree:true});
    return () => {reset(); listeners.abort(); observer.disconnect();};
  },[shell,enabled,open,width,route,settle]);
}
