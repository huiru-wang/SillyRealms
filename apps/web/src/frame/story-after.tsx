import {createContext,useContext,useId,useState,useSyncExternalStore,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import type {StoryAfterProps} from '@sillyrealms/sdk';
import {useLive,useOwner,useRuntime} from '@sillyrealms/sdk/runtime';
import {StoryTabs,type StoryTab} from './story-tabs.js';
import {FeedbackContext} from './extensions.js';

export type StoryAfterItem=StoryTab&{render:(props:StoryAfterProps)=>ReactNode};
type Turn={runId:string;status:NonNullable<StoryAfterProps['status']>};
const Display=createContext<{id:string;turn:Turn|null;expanded:boolean;toggle:()=>void}|null>(null);

// The action lives in the last turn, but contributions stay at the same point in the reading flow.
export function StoryAfterScope({enabled,initialExpanded,children}:{enabled:boolean;initialExpanded:boolean;children:ReactNode}){
  const id=useId(),{latestRunId}=useLive(),runtime=useRuntime();
  const [expanded,setExpanded]=useState(initialExpanded);
  const send=useContext(FeedbackContext);
  function toggle(){
    setExpanded(!expanded);
    send({type:'ui.story.expanded',key:'storyAfterExpanded',expanded:!expanded});
  }
  // Subscribe to status alone so streaming text does not refresh every panel.
  const status=useSyncExternalStore(runtime.historyWatch,()=>{
    const head=runtime.history().items[0];
    return enabled&&head?.id===latestRunId?head.status:null;
  });
  const turn=latestRunId!==null&&status!==null?{runId:latestRunId,status}:null;
  return <Display.Provider value={{id,turn,expanded,toggle}}>{children}</Display.Provider>;
}

export function StoryAfterToggle(){
  const display=useContext(Display),owner=useOwner();
  const {t}=useTranslation('stage');
  if(!display?.turn||owner.ownerKind!=='platform')return null;
  const label=t(display.expanded?'ui.hideStoryAfter':'ui.showStoryAfter');
  return <button type="button" data-story-after-toggle="" aria-controls={display.id} aria-expanded={display.expanded}
    aria-label={label} title={label} onClick={display.toggle}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3"/>
      <path d={display.expanded?'M3 13h18M10 16.5h4':'M3 16h18M9 12l3-3 3 3'}/>
    </svg>
  </button>;
}

export function StoryAfter({items,initial}:{items:StoryAfterItem[];initial:string}){
  const {t}=useTranslation('stage');
  const {id,turn,expanded}=useContext(Display)!;
  const send=useContext(FeedbackContext);
  const [preferred,prefer]=useState(initial);
  if(!items.length)return null;
  // A disabled choice can come back. Only an explicit selection overwrites it.
  const index=Math.max(0,items.findIndex(item=>item.key===preferred));
  const multiple=items.length>1,hidden=!turn||!expanded;
  function select({key,target}:StoryAfterItem){
    prefer(key);
    send({type:'ui.storyAfter.selected',target});
  }
  return <div id={id} className="stage-after" hidden={hidden} inert={hidden}>
    {multiple&&<StoryTabs label={t('ui.story_after')} items={items} index={index} id={id} select={select}/>}
    {items.map((item,i)=><div key={item.key} id={id+'-panel-'+i} className="stage-after-panel"
      role={multiple?'tabpanel':undefined} tabIndex={multiple?0:undefined} aria-labelledby={multiple?id+'-tab-'+i:undefined}
      hidden={i!==index} inert={i!==index}>
      {item.render(turn?{threadId:'main',...turn,active:expanded&&i===index}:
        {threadId:'main',runId:null,status:null,active:false})}
    </div>)}
  </div>;
}
