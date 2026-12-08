import {useLayoutEffect, type RefObject} from 'react';
import {canStartDrawerDrag, DrawerDrag} from './drawer-gesture';

function ownsGesture(target: Element, boundary: Element) {
  if (target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],[role="separator"],[draggable="true"],[data-node-drag-handle],[data-library-tag]')) return true;
  for (let node: Element | null = target; node && node !== boundary; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}

export function useDrawerGesture(shell: RefObject<HTMLDivElement | null>, enabled: boolean, open: boolean, width: number, route: string, settle: (open: boolean) => void) {
  useLayoutEffect(() => {
    if (!enabled || !shell.current) return;
    const root = shell.current;
    const sidebar = root.querySelector<HTMLElement>('#sr-sidebar')!;
    let active: {drag: DrawerDrag; id: number; doc: Document} | undefined;

    function reset() {
      active = undefined;
      root.removeAttribute('data-swiping');
      root.style.removeProperty('--drawer-progress');
    }

    function start(event: TouchEvent, frame?: HTMLIFrameElement) {
      if (active) reset();
      const touch = event.touches[0];
      const target = event.target as Element | null;
      if (event.touches.length !== 1 || !touch || !target?.closest || event.defaultPrevented) return;
      const x = touch.clientX + (frame?.getBoundingClientRect().left ?? 0);
      if (!canStartDrawerDrag(x,window.innerWidth,open)) return;
      if (document.querySelector('[aria-modal="true"]:not(#sr-sidebar),:popover-open')) return;
      if (ownsGesture(target,frame ? target.ownerDocument.documentElement : root)) return;
      if (frame && ownsGesture(frame,root)) return;
      const drag = new DrawerDrag(touch.clientX,touch.clientY,event.timeStamp,sidebar.getBoundingClientRect().right,width,open);
      active = {drag,id:touch.identifier,doc:target.ownerDocument};
    }

    function move(event: TouchEvent) {
      if (!active) return;
      const point = event.touches[0];
      if (!event.cancelable || event.touches.length !== 1 || point?.identifier !== active.id) return reset();
      const progress = active.drag.move(point.clientX,point.clientY,event.timeStamp);
      if (progress === 'cancel') return reset();
      if (progress === 'pending') return;
      event.preventDefault();
      root.setAttribute('data-swiping','');
      root.style.setProperty('--drawer-progress',String(progress));
    }

    function end(event: TouchEvent) {
      if (!active) return;
      const point = event.changedTouches[0];
      if (active.drag.dragging && point?.identifier === active.id && !event.touches.length) {
        if (event.cancelable) event.preventDefault();
        settle(active.drag.release(point.clientX,event.timeStamp));
      }
      reset();
    }

    function bind(surface: Document | HTMLElement, frame?: HTMLIFrameElement) {
      const controller = new AbortController();
      const options = {capture:true,passive:true,signal:controller.signal};
      const source: GlobalEventHandlers = surface;
      source.addEventListener('touchstart',event => start(event,frame),options);
      source.addEventListener('touchmove',move,{...options,passive:false});
      source.addEventListener('touchend',end,{...options,passive:false});
      source.addEventListener('touchcancel',reset,options);
      return () => controller.abort();
    }

    const unbind = bind(root);
    const listeners = new AbortController();
    const options = {capture:true,passive:true,signal:listeners.signal};
    window.addEventListener('blur',reset,options);
    // Touch events in SDK Markdown documents do not bubble through their iframe.
    // Isolated author components keep their own input handling.
    const frames = new Map<HTMLIFrameElement, {doc: Document; remove: () => void}>();
    function attach(frame: HTMLIFrameElement) {
      const doc = frame.contentDocument;
      if (!doc || frames.get(frame)?.doc === doc) return;
      frames.get(frame)?.remove();
      const detach = bind(doc,frame);
      frames.set(frame,{doc,remove:()=>{
        detach();
        if (active?.doc === doc) reset();
      }});
    }
    const selector = 'iframe.character-document[srcdoc]';
    root.querySelectorAll<HTMLIFrameElement>(selector).forEach(attach);
    root.addEventListener('load',event => {
      if (event.target instanceof HTMLIFrameElement && event.target.matches(selector)) attach(event.target);
    },options);
    const observer = new MutationObserver(() => {
      for (const [frame,entry] of frames) {
        if (!root.contains(frame)) {entry.remove(); frames.delete(frame);}
      }
    });
    observer.observe(root,{childList:true,subtree:true});
    return () => {
      reset();
      unbind();
      listeners.abort();
      observer.disconnect();
      for (const entry of frames.values()) entry.remove();
    };
  },[shell,enabled,open,width,route,settle]);
}
