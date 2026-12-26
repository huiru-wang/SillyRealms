function firstVisible(parent: Element, top: number) {
  const children = parent.children;
  let lo = 0, hi = children.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (children[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  return children.item(lo);
}

function readingAnchor(list: Element, top: number) {
  let turn = firstVisible(list, top);
  while (turn && !turn.hasAttribute('data-run')) turn = turn.nextElementSibling;
  if (!turn) return [];
  // A turn row has parallel columns. Only the message column is ordered vertically.
  const row = firstVisible(turn, top) ?? turn;
  const body = row.classList.contains('sr-turn-row') ? row.firstElementChild : null;
  const message = body ? firstVisible(body, top) ?? body : row;
  let block = message;
  while (block.children.length && block.getBoundingClientRect().top < top) {
    const child = firstVisible(block, top);
    // The first paragraph can start just below the viewport edge (a margin
    // or fractional scroll offset). Keep that paragraph, not its whole message.
    if (!child || child.hasAttribute('data-sr-reveal')) break;
    block = child;
  }
  return [block, message, turn, turn.nextElementSibling, turn.previousElementSibling]
    .filter((node): node is Element => !!node)
    .map(node => ({node, offset: node.getBoundingClientRect().top - top}));
}

// One writer per scrollport. Keep the layout target separate from the animated
// position. Native scroll events also report our own writes, often a frame later.
export function readingScroll(el:HTMLElement,flow:HTMLElement,onAway?:(away:boolean)=>void){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const list=flow.querySelector('.sr-chat-messages');
  let anchor:ReturnType<typeof readingAnchor>=[];
  let following=true,limit=0,width=-1,height=-1;
  let position=el.scrollTop,velocity=0,frame=0,last=0;

  function stop(){
    if(frame)cancelAnimationFrame(frame);
    frame=velocity=0;
  }
  function remember(){
    if(list)anchor=readingAnchor(list,el.getBoundingClientRect().top);
  }
  function pause(top=el.scrollTop){
    if(!following)return;
    stop();
    following=false;
    position=top;
    remember();
    onAway?.(true);
  }
  function resume(){
    following=true;
    anchor=[];
    onAway?.(false);
  }
  function moved(){
    const top=el.scrollTop;
    // CSSOM scroll offsets can round to whole CSS pixels even on a HiDPI
    // display. Compare to the commanded offset, not the fractional integrator.
    if(Math.abs(top-Math.round(position))<1)return;
    // A shrinking document can clamp the offset before ResizeObserver runs.
    if(following&&top<position&&el.scrollHeight-el.clientHeight-top<1)return;
    const down=top>position;
    if(down&&limit-top<1){
      stop();
      position=top;
      if(!following)resume();
    }else if(following)pause(top);
    else{
      position=top;
      remember();
    }
  }
  function write(next:number){
    const pixel=Math.round(next);
    if(Math.round(position)!==pixel)el.scrollTop=pixel;
    position=next;
  }
  function tick(time:number){
    frame=0;
    // Exact critically damped response to the current target (px, ms).
    // Retargeting preserves velocity; keep subpixel progress across frames.
    const dt=Math.max(0,Math.min(time-last,64));
    last=time;
    const rate=.025,gap=limit-position,decay=Math.exp(-rate*dt);
    const speed=rate*gap-velocity;
    const remaining=(gap+speed*dt)*decay;
    if(remaining<=.5){
      stop();
      write(limit);
      return;
    }
    velocity=(velocity+rate*speed*dt)*decay;
    write(limit-remaining);
    frame=requestAnimationFrame(tick);
  }
  function follow(immediate=false){
    if(!following)return;
    if(immediate||reduced.matches||document.hidden||position>=limit-.5){
      stop();
      write(limit);
      return;
    }
    if(!frame){
      last=performance.now();
      frame=requestAnimationFrame(tick);
    }
  }
  function jump(){
    resume();
    position=el.scrollTop;
    follow();
  }
  function layout(){
    const w=el.clientWidth,h=el.clientHeight;
    const resize=width!==w||height!==h;
    width=w;height=h;
    limit=Math.max(0,el.scrollHeight-h);
    if(following){
      follow(resize);
      return;
    }
    const saved=anchor.find(item=>flow.contains(item.node));
    if(!saved){remember();return;}
    const top=el.scrollTop;
    // Let pending gestures and momentum own the offset. Appends below the
    // anchor leave its viewport coordinate unchanged and cause no writes.
    if(Math.abs(top-position)>=1)return;
    const delta=saved.node.getBoundingClientRect().top-el.getBoundingClientRect().top-saved.offset;
    if(Math.abs(delta)>=.5)write(Math.max(0,Math.min(limit,top+delta)));
  }
  function wheel(event:WheelEvent){
    if(following&&limit&&event.deltaY<0&&!event.ctrlKey&&!nested(event))pause();
  }
  let finger=0;
  function nested(event:Event){
    return event.target instanceof Element&&event.target.closest('.sr-reading-scroll,.sr-reasoning-content,[data-sr-local-scroll]')!==el;
  }
  function touch(event:TouchEvent){
    const point=event.touches[0];
    if(!following||!point||event.touches.length!==1||nested(event))return;
    if(event.type==='touchmove'&&limit&&point.clientY>finger)pause();
    finger=point.clientY;
  }
  const observer=new ResizeObserver(layout);
  observer.observe(el);
  observer.observe(flow,{box:'border-box'});
  function preference(){if(frame)follow();}
  reduced.addEventListener('change',preference);
  document.addEventListener('visibilitychange',preference);
  el.addEventListener('scroll',moved);
  el.addEventListener('wheel',wheel,{passive:true});
  el.addEventListener('touchstart',touch,{passive:true});
  el.addEventListener('touchmove',touch,{passive:true});
  return {jump,pause,dispose(){
    stop();
    observer.disconnect();
    reduced.removeEventListener('change',preference);
    document.removeEventListener('visibilitychange',preference);
    el.removeEventListener('scroll',moved);
    el.removeEventListener('wheel',wheel);
    el.removeEventListener('touchstart',touch);
    el.removeEventListener('touchmove',touch);
  }};
}
