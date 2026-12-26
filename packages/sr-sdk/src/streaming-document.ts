import type {Message} from '@sillyrealms/contracts/session-events';
import {documentReconciler,prose} from './document-reconcile.js';
import {RevealTimeline} from './reveal-timeline.js';

// A Markdown reference at the end can change the first line. Always parse
// the entire source, and reuse only identical rendered, closed paragraphs.
// Raw HTML and mixed block structures stay on the whole-document path.
const checkpointSize=8192;
function paragraphs(root:HTMLElement,html:string,text:string){
  const tail=root.lastElementChild;
  const cut=html.lastIndexOf('<p>');
  if(cut<checkpointSize||!tail?.previousSibling||!html.endsWith('</p>\n')||root.querySelector(':scope > :not(p)'))return;
  return {html:html.slice(0,cut),text:text.slice(0,text.length-prose(tail).text.length),end:tail.previousSibling};
}

// The message store is always up to date. Only painting is coalesced, and
// only while receiving live text. Stop and recovery must work without rAF.
export function streamingDocument(root:HTMLElement,markdown:(raw:string)=>string,sanitize:(html:string)=>DocumentFragment){
  const timeline=new RevealTimeline(),dom=documentReconciler(root,idle);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let source='',painted='',visible='',frame=0,lastPaint=0,paintCost=0;
  let listening=false,finished=false;
  let prefix:ReturnType<typeof paragraphs>;
  const motion=()=>!document.hidden&&!reduced.matches&&typeof root.animate==='function';
  function reset(){
    timeline.reset();
    dom.clear();
  }
  function paint(animate:boolean){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    if(!animate||!source.startsWith(painted))reset();
    if(source===painted)return;
    const start=performance.now();
    const html=markdown(source);
    const reusable=source.length>=checkpointSize&&!source.includes('<');
    if(prefix&&(!reusable||prefix.end.parentNode!==root||!html.startsWith(prefix.html)))prefix=undefined;
    const fragment=sanitize(html.slice(prefix?.html.length??0));
    const {text,pieces}=prose(fragment,prefix?.text);
    const groups=animate&&source.startsWith(painted)?timeline.advance(visible,text,performance.now()):[];
    dom.patch(fragment,pieces,groups,prefix?.end);
    if(!finished&&reusable&&html.length-(prefix?.html.length??0)>=checkpointSize)prefix=paragraphs(root,html,text);
    lastPaint=performance.now();
    paintCost=lastPaint-start;
    visible=text;
    painted=source;
  }
  function tick(){
    // Present the first delta immediately. Give small fragments a chance to
    // join and leave time for input/scrolling when a long document costs more.
    const pending=source.length-painted.length;
    const tiny=pending<4&&!/[。！？.!?\n]$/u.test(source);
    if(painted&&pending>0&&performance.now()-lastPaint<Math.max(tiny?72:60,Math.min(paintCost,64))){
      frame=requestAnimationFrame(tick);
      return;
    }
    paint(motion());
  }
  function preference(){
    if(!motion()){
      paint(false);
      idle();
    }
  }
  function idle(){if(finished)listen(false);}
  function listen(active:boolean){
    if(active===listening)return;
    listening=active;
    if(active){
      document.addEventListener('visibilitychange',preference);
      reduced.addEventListener('change',preference);
    }else{
      document.removeEventListener('visibilitychange',preference);
      reduced.removeEventListener('change',preference);
    }
  }
  function update(raw:string,status:Message['status'],liveStart:number|undefined){
    finished=status!=='streaming';
    if(finished){
      // A matching terminal snapshot can flush a queued delta. Never animate
      // corrections, interrupted messages or text seen only during recovery.
      const flush=status==='complete'&&raw===source&&motion();
      source=raw;
      paint(flush);
      timeline.reset();
      prefix=undefined;
      source=painted=visible='';
      if(!dom.active())idle();
      return;
    }
    listen(true);
    // Recovery may deliver a snapshot and buffered deltas in the same render.
    if(liveStart!==undefined&&liveStart>painted.length){
      source=raw.slice(0,liveStart);
      paint(false);
    }
    source=raw;
    if(liveStart===undefined||!motion()){paint(false);return;}
    if(!frame&&source!==painted)frame=requestAnimationFrame(tick);
  }
  function dispose(){
    listen(false);
    if(frame)cancelAnimationFrame(frame);
    reset();
  }
  return {update,dispose};
}
