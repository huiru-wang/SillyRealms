import {useLayoutEffect,useRef} from 'react';
import type {Feedback} from '@sillyrealms/contracts/frame';

export type StoryTab={
  key:string;name:string;source:string;
  target:Extract<Feedback,{type:'ui.storyAfter.selected'}>['target'];
};

export function reveal(strip:HTMLElement,tab:Element){
  const bounds=strip.getBoundingClientRect(),box=tab.getBoundingClientRect();
  strip.scrollLeft+=Math.min(0,box.left-bounds.left)+Math.max(0,box.right-bounds.right);
}

export function StoryTabs<T extends StoryTab>({items,index,id,select,label}:{
  items:T[];index:number;id:string;select:(item:T)=>void;label:string
}){
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const strip=ref.current!,tab=strip.children[index]!;
    const show=()=>reveal(strip,tab);
    const observer=new ResizeObserver(show);
    observer.observe(strip);
    observer.observe(tab);
    show();
    return ()=>observer.disconnect();
  },[index,items]);
  const names=new Set<string>(),duplicates=new Set<string>();
  for(const {name} of items){
    if(names.has(name))duplicates.add(name);
    names.add(name);
  }
  return <div className="stage-after-tabs" ref={ref} role="tablist" aria-label={label}>
    {items.map((item,i)=>{
      const name=duplicates.has(item.name)?item.name+' · '+item.source:item.name;
      return <button key={item.key} type="button" role="tab" data-story-key={item.key} id={id+'-tab-'+i} aria-controls={id+'-panel-'+i}
        title={name} aria-selected={index===i} tabIndex={index===i?0:-1} onClick={()=>select(item)}
        onKeyDown={event=>{
          const n=items.length;
          const next=event.key==='ArrowRight'?(i+1)%n:event.key==='ArrowLeft'?(i+n-1)%n:
            event.key==='Home'?0:event.key==='End'?n-1:null;
          if(next===null)return;
          event.preventDefault();
          const strip=ref.current!,tab=strip.children[next] as HTMLButtonElement;
          tab.focus({preventScroll:true});
          reveal(strip,tab);
        }}>{name}</button>;
    })}
  </div>;
}
