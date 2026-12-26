import React from 'react';
import {readingScroll} from './reading-scroll.js';

export const PreserveReading=React.createContext<()=>void>(()=>{});

export function useReadingScroll(active:boolean,onAway?:(away:boolean)=>void){
  const viewport=React.useRef<HTMLDivElement>(null);
  const flow=React.useRef<HTMLDivElement>(null);
  const control=React.useRef<ReturnType<typeof readingScroll>|null>(null);
  React.useLayoutEffect(()=>{
    if(!active)return;
    const current=readingScroll(viewport.current!,flow.current!,onAway);
    control.current=current;
    return ()=>{current.dispose();control.current=null;};
  },[active,onAway]);
  return {viewport,flow,control};
}

export function ReadingViewport({children,generating=false}:{children:React.ReactNode;generating?:boolean}){
  const [away,setAway]=React.useState(false);
  const {viewport,flow,control}=useReadingScroll(true,setAway);
  const preserve=React.useCallback(()=>control.current?.pause(),[control]);
  return (
    <div className="sr-reading-pane">
      <div className="sr-reading-scroll" ref={viewport}>
        <div className="sr-reading-flow" ref={flow}>
          <PreserveReading.Provider value={preserve}>{children}</PreserveReading.Provider>
        </div>
      </div>
      <div className="sr-story-controls">
        {away&&<button type="button" aria-label="回到最新" title="回到最新" className="sr-story-latest" data-generating={generating} onClick={()=>control.current?.jump()}>
          {generating?<span className="sr-story-dots" aria-hidden="true"><i/><i/><i/></span>:<span aria-hidden="true">↓</span>}
        </button>}
      </div>
    </div>
  );
}
