import {createContext,memo,useContext,useId,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import type {StoryRunAsideProps} from '@sillyrealms/sdk';
import {useLive,useOwner,useRuntime} from '@sillyrealms/sdk/runtime';
import {FeedbackContext} from './extensions.js';
import {StoryTabs,type StoryTab} from './story-tabs.js';
import {storyRunVisibility,type Proximity} from './story-run-visibility.js';

export type StoryRunAsideItem=StoryTab&{render:(props:StoryRunAsideProps)=>ReactNode};
type Turn=Pick<StoryRunAsideProps,'runId'|'status'>;
type Display={
  id:string;available:boolean;expanded:boolean;toggle:()=>void;
  items:StoryRunAsideItem[];index:number;select:(item:StoryRunAsideItem)=>void;
  watch:ReturnType<typeof storyRunVisibility>['watch'];
};
const Aside=createContext<Display|null>(null);
const trackId=(prefix:string,runId:string)=>prefix+'-'+encodeURIComponent(runId);

export function StoryRunAsideScope({items,initial,initialExpanded,children}:{items:StoryRunAsideItem[];initial:string;initialExpanded:boolean;children:ReactNode}){
  const id=useId(),send=useContext(FeedbackContext),{latestRunId}=useLive();
  const area=useRef<HTMLDivElement>(null),bounds=useRef<HTMLDivElement>(null);
  const [visibility]=useState(storyRunVisibility);
  const [wide,setWide]=useState(false),[expanded,expand]=useState(initialExpanded);
  const [preferred,prefer]=useState(initial);
  const enabled=items.length>0;
  const available=enabled&&wide&&latestRunId!==null;
  const shown=available&&expanded;
  useLayoutEffect(()=>{
    if(!enabled)return;
    const node=area.current!;
    const measure=()=>{
      const width=node.clientWidth;
      node.style.setProperty('--sr-reading-space',width+'px');
      setWide(width>=960);
    };
    const observer=new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return ()=>observer.disconnect();
  },[enabled]);
  useLayoutEffect(()=>{
    if(!shown)return;
    const root=area.current!.querySelector<HTMLElement>(':scope > .sr-reading-pane > .sr-reading-scroll')!;
    return visibility.connect(root,bounds.current!);
  },[shown,visibility]);
  const index=Math.max(0,items.findIndex(item=>item.key===preferred));
  function toggle(){
    expand(!expanded);
    send({type:'ui.story.expanded',key:'storyRunAsideExpanded',expanded:!expanded});
  }
  function select({key,target}:StoryRunAsideItem){
    prefer(key);
    send({type:'ui.storyRunAside.selected',target});
  }
  return <Aside.Provider value={{id,available,expanded,toggle,items,index,select,watch:visibility.watch}}>
    <div ref={area} className="stage-reading" data-aside={!enabled?undefined:!wide?'narrow':shown?'open':'closed'}>
      <div ref={bounds} className="stage-column-bounds" aria-hidden="true"/>
      {children}
    </div>
  </Aside.Provider>;
}

export function StoryRunAsideToggle(){
  const display=useContext(Aside),owner=useOwner(),runtime=useRuntime();
  const {t}=useTranslation('stage');
  useSyncExternalStore(runtime.historyWatch,()=>runtime.history().items.length);
  if(!display?.available||owner.ownerKind!=='platform')return null;
  const label=t(display.expanded?'ui.hideStoryAside':'ui.showStoryAside');
  const controls=runtime.history().items.map(run=>trackId(display.id,run.id)).join(' ');
  return <button type="button" data-story-aside-toggle="" aria-controls={controls||undefined} aria-expanded={display.expanded}
    aria-label={label} title={label} onClick={display.toggle}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3"/>
      <path d={display.expanded?'M13 4v16M16 10l2 2-2 2':'M13 4v16M18 10l-2 2 2 2'}/>
    </svg>
  </button>;
}

// Local to a retained turn. An unvisited tab has no component lease.
function Panel({item,turn,id,index,selected,visible,multiple}:{
  item:StoryRunAsideItem;turn:Turn;id:string;index:number;selected:boolean;visible:boolean;multiple:boolean
}){
  const active=selected&&visible;
  const [visited,visit]=useState(active);
  if(active&&!visited)visit(true);
  return <div id={id+'-panel-'+index} className="stage-aside-panel" role={multiple?'tabpanel':undefined}
    tabIndex={multiple?0:undefined} aria-labelledby={multiple?id+'-tab-'+index:undefined} hidden={!selected} inert={!selected}>
    {visited&&item.render({threadId:'main',...turn,active})}
  </div>;
}

export const StoryRunAside=memo(function StoryRunAside(turn:Turn){
  const {id,items,index,available,expanded,select,watch}=useContext(Aside)!;
  const {t}=useTranslation('stage');
  const track=useRef<HTMLDivElement>(null);
  const [range,setRange]=useState<Proximity>('far');
  const [focused,focus]=useState(false);
  const [mounted,mount]=useState(false);
  const shown=available&&expanded;
  const visible=shown&&range==='visible';
  // Reopening after scrolling in collapsed mode must wait for a fresh intersection.
  if(!shown&&range==='visible')setRange('near');
  const retained=visible||(mounted&&(range!=='far'||focused||!shown));
  if(retained!==mounted)mount(retained);
  useLayoutEffect(()=>watch(track.current!,setRange),[watch]);
  // A layout change may remove the focused tab. Keep keyboard focus in the same turn.
  useLayoutEffect(()=>{
    const node=track.current!;
    if(!focused||node.contains(document.activeElement)||document.activeElement!==document.body)return;
    const tab=shown&&node.querySelector<HTMLElement>('[role=tab][aria-selected=true]');
    const fallback=node.closest<HTMLElement>('.sr-reading-scroll');
    if(tab)tab.focus({preventScroll:true});
    else if(fallback){
      fallback.tabIndex=-1;
      fallback.focus({preventScroll:true});
      focus(false);
    }
  },[focused,items,shown]);
  const label=t('ui.asideTurn',{run:turn.runId});
  const key=trackId(id,turn.runId),multiple=items.length>1;
  return <div ref={track} id={key} className="stage-aside-track" hidden={!shown} inert={!shown}>
    {mounted&&<aside className="stage-aside" data-sr-local-scroll="" aria-label={label} onFocusCapture={()=>focus(true)}
      onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))focus(false);}}>
      {multiple&&<StoryTabs items={items} index={index} id={key} select={select} label={label}/>}
      {items.map((item,i)=><Panel key={JSON.stringify([item.key,item.target.version])} item={item} turn={turn} id={key} index={i}
        selected={index===i} visible={visible} multiple={multiple}/>)}
    </aside>}
  </div>;
});
