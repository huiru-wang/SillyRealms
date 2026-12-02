import {Loading} from '../../components/ui/Loading';
import {SidebarToggle} from '../../components/ui/SidebarToggle';
import {useTranslation} from 'react-i18next';
import {Button,IconButton} from '../../components/ui/Button';
import {Menu} from '../../components/ui/Menu';
import {WorldComponentCache} from './WorldComponentCache';
import {memo,useEffect,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {Link,Navigate,useParams,useSearchParams} from 'react-router-dom';
import {ChevronDown,ChevronLeft,ChevronRight} from 'lucide-react';
import {WorldPresentation} from './WorldPresentation';
import {presentationPreview} from './preview-cache';
import {useSRAssetBaseUrl} from '../../../../../packages/sr-sdk/src/asset-context';
import {WorldAssetsProvider} from '../../world-assets';
import {Modal} from '../../components/ui/Modal';
import type {Character,WorldDetail,WorldVersionsView} from './api/worlds';
import {api} from '../../api';
import {WorldPublication} from './WorldPublication';
import {worldReleaseIdentity} from './versions';
import {safeImage} from './resources';
import {useResource} from '../../data';
import {useManagement} from '../../app/ManagementData';
import {CreateSessionDialog} from '../sessions/CreateSessionDialog';
import {WorldDefaultsForm as WorldConfig} from './WorldForms';
import {WorldActions} from './WorldActions';
import {libraryReturn} from './management';
import {LoreList} from './LoreList';
import {OpeningState,WorldState} from './StateInspector';
import styles from './WorldDetailPage.module.css';

const sections=['overview','characters','lore','state','openings','configuration'] as const;
type Section=typeof sections[number];

function Portrait({character}:{character:Character}){
 const base=useSRAssetBaseUrl();
 const image=safeImage(character.avatar,base);
 return <span className={styles.portrait} aria-hidden="true">{image?<img src={image} alt=""/>:character.name.slice(0,1)}</span>;
}
function OpeningRole({world,selected,onChoose}:{world:WorldDetail;selected?:string;onChoose:(id:string)=>void}){
 const {t}=useTranslation('worlds');
 const options=world.characters.filter(item=>item.user_selectable);
 const current=options.find(item=>item.id===selected);
 if(!current)return null;
 const identity=<span className={styles.identity}><Portrait character={current}/>{current.name}{options.length>1&&<ChevronDown size={13}/>}</span>;
 return options.length===1?identity:<Menu label={t('worlds:playCharacter',{name:current.name})} triggerContent={identity}
  items={options.map(item=>({id:item.id,label:item.name,icon:<Portrait character={item}/>,checked:item.id===selected,onSelect:()=>onChoose(item.id)}))}/>;
}
type DetailContentProps={section:Section;world:WorldDetail;characterId?:string;onChoose:(id:string)=>void;inspectedCharacter?:Character;onInspect:(id:string)=>void;onSaved:(world:WorldDetail)=>void};
// Keep the preview pool at one DOM position: moving an iframe also reloads its document.
const WorldDetailContent=memo(function WorldDetailContent(props:DetailContentProps){
  const {t} = useTranslation('worlds');
  const {section,world,inspectedCharacter}=props;
  const [openingId,setOpeningId]=useState(()=>world.openings[0]?.id??null);
  const openingIndex=Math.max(0,world.openings.findIndex(item=>item.id===openingId));
  const setOpeningIndex:Dispatch<SetStateAction<number>>=next=>{
    const index=typeof next==='function'?next(openingIndex):next;
    setOpeningId(world.openings[index]?.id??world.openings[0]?.id??null);
  };
  const opening=world.openings[openingIndex];
  const active=section==='overview'?presentationPreview(world.presentation,'introduction',t('worldIntroduction'))
    :section==='characters'&&inspectedCharacter?presentationPreview(inspectedCharacter.presentation,'character:'+inspectedCharacter.id,inspectedCharacter.name)
    :section==='openings'&&opening?presentationPreview(opening.presentation,'opening:'+opening.id,opening.name):null;
  const touch=useRef<number|null>(null);
  const frameCleanup=useRef<(()=>void)|null>(null);
  useLayoutEffect(()=>()=>{frameCleanup.current?.();frameCleanup.current=null;touch.current=null;},[section,opening?.id]);
  const finishSwipe=(end:number|undefined)=>{
    if(section==='openings'&&end!==undefined&&touch.current!==null&&Math.abs(end-touch.current)>50){
      const step=end<touch.current?1:-1;
      setOpeningIndex(i=>Math.max(0,Math.min(world.openings.length-1,i+step)));
    }
    touch.current=null;
  };
  return <div onTouchStart={event=>{touch.current=section!=='openings'||event.target instanceof Element&&event.target.closest('button,[role=dialog],[role=menu]')?null:event.touches[0]?.clientX??null;}} onTouchEnd={event=>finishSwipe(event.changedTouches[0]?.clientX)} onLoadCapture={event=>{
    if(section!=='openings'||!(event.target instanceof HTMLIFrameElement)||event.target.closest('[role=dialog]'))return;
    // Prose documents are same-origin; author previews retain their isolated origin.
    const doc=event.target.contentDocument;if(!doc)return;
    frameCleanup.current?.();
    const start=(e:TouchEvent)=>{touch.current=e.touches[0]?.clientX??null;};
    const end=(e:TouchEvent)=>finishSwipe(e.changedTouches[0]?.clientX);
    doc.addEventListener('touchstart',start,{passive:true});doc.addEventListener('touchend',end,{passive:true});
    frameCleanup.current=()=>{doc.removeEventListener('touchstart',start);doc.removeEventListener('touchend',end);};
  }}>
    <SectionContent key={section+worldReleaseIdentity(world)} {...props} openingIndex={openingIndex} setOpeningIndex={setOpeningIndex}/>
    <WorldComponentCache world={world} active={active}/>
  </div>;
});
function SectionContent({section,world,characterId,onChoose,onInspect,inspectedCharacter,onSaved,openingIndex,setOpeningIndex}:DetailContentProps&{openingIndex:number;setOpeningIndex:Dispatch<SetStateAction<number>>}){
  const {t} = useTranslation('worlds');
  const [stateOpen,setStateOpen]=useState(false);
  const data=world,opening=data.openings[openingIndex];
  if(section==='characters')return <>
   <div className={styles.roles} role="group" aria-label={t('worldCharacters')}>{world.characters.map(item=>
    <Button variant="ghost" key={item.id} aria-pressed={item.id===inspectedCharacter?.id} className={styles.role} onClick={()=>onInspect(item.id)}>
     <Portrait character={item}/><span>{item.name}</span>
    </Button>)}</div>
   {inspectedCharacter&&<WorldPresentation presentation={inspectedCharacter.presentation} title={inspectedCharacter.name} emptyText={t('thisCharacterHasNoIntroductionYet')}/>}
  </>;
  if(section==='lore')return <LoreList entries={data.lorebook?.entries??[]}/>;
  if(section==='state')return <WorldState state={data.stateDefinition??undefined}/>;
  if(section==='openings')return opening?<>
    <div className={styles.openingToolbar}>
     <StartSession world={world} openingId={opening.id} characterId={characterId}/>
     <Button size="compact" onClick={()=>setStateOpen(true)}>{t('viewInitialState')}</Button>
     <OpeningRole world={world} selected={characterId} onChoose={onChoose}/>
     {data.openings.length>1&&<div className={styles.openingNav}>
      <IconButton disabled={openingIndex===0} onClick={()=>setOpeningIndex(i=>i-1)} aria-label={t('previousOpening')}><ChevronLeft size={15}/></IconButton>
      <span aria-label={t('worlds:openingPosition',{index:openingIndex+1,count:data.openings.length})}>{openingIndex+1} / {data.openings.length}</span>
      <IconButton disabled={openingIndex===data.openings.length-1} onClick={()=>setOpeningIndex(i=>i+1)} aria-label={t('nextOpening')}><ChevronRight size={15}/></IconButton>
     </div>}
    </div>{!characterId&&<p role="status">{t('thisWorldHasNoPlayableCharacters')}</p>}
    <h3>{opening.name}</h3><WorldPresentation presentation={opening.presentation} title={opening.name} fallbackText={opening.content}/>
    {stateOpen&&<Modal title={t('openingState')} size="editor" onClose={()=>setStateOpen(false)}><OpeningState key={opening.id} openingName={opening.name} state={data.stateDefinition??undefined} override={opening.state}/></Modal>}</>:<p>{t('thisWorldHasNoOpenings')}</p>;
  if(section==='configuration')return <WorldConfig world={world} onSaved={onSaved}/>;
  return <WorldPresentation presentation={data.presentation} title={t('worldIntroduction')} emptyText={t('thisWorldHasNoIntroductionYet')}/>;
}

function StartSession({world,openingId,characterId}:{world:WorldDetail;openingId:string;characterId?:string}){
  const {t} = useTranslation('worlds');
  const [open,setOpen]=useState(false);
  const character=world.characters.find(item=>item.id===characterId&&item.user_selectable);
  const opening=world.openings.find(item=>item.id===openingId);
  return <><Button size="compact" variant="primary" disabled={!character||!opening} onClick={()=>setOpen(true)}>{t('startSession')}</Button>
    {open&&character&&opening&&<CreateSessionDialog worldId={world.id} lockedWorld worldContext={{characterId:character.id,openingId:opening.id,openingName:opening.name}} onClose={()=>setOpen(false)}/>}
  </>;
}

export function WorldDetailPage(){
  const {t} = useTranslation('worlds');
  const {worldId}=useParams();
  const [query]=useSearchParams();
  const resource=useResource<{item:WorldDetail}>(worldId?'v1/worlds/'+encodeURIComponent(worldId):null);
  const {refreshWorlds}=useManagement();
  const world=resource.value?.item;
  const currentWorld=useRef(world);currentWorld.current=world;
  const summaryRead=useRef<AbortController|null>(null);
  useEffect(()=>()=>summaryRead.current?.abort(),[worldId]);
  const saved=(item:WorldDetail)=>{summaryRead.current?.abort();currentWorld.current=item;resource.replace({item});refreshWorlds();};
  const summarize=(view:WorldVersionsView)=>{
    const current=currentWorld.current;
    if(!current||current.id!==view.worldId)return;
    summaryRead.current?.abort();
    if(view.currentVersion!==current.currentVersion){
      // Another client may have installed a release since this detail was opened.
      const controller=new AbortController();summaryRead.current=controller;
      void api<{item:WorldDetail}>('v1/worlds/'+encodeURIComponent(current.id),{signal:controller.signal}).then(({item})=>{
        if(!controller.signal.aborted&&currentWorld.current?.id===item.id)saved(item);
      }).catch(()=>{/* Revision CAS protects an installation until the detail can be read again. */});
      refreshWorlds();return;
    }
    saved({...current,currentVersion:view.currentVersion,latestVersion:view.latestVersion,updateStatus:view.updateStatus});
  };
  if(worldId&&query.get('tab')==='sessions')return <Navigate replace to={'/sessions?'+new URLSearchParams({worldId})}/>;
  if(!world)return <div className={styles.notFound}>{resource.error?<><div className={styles.titleRow}><SidebarToggle/><h1>{t('couldNotLoadWorld')}</h1></div><p>{resource.error}</p><Button onClick={resource.reload}>{t('retry')}</Button> <Link to={libraryReturn(query.get('library'))}>{t('backToWorlds')}</Link></>:<><SidebarToggle/><Loading text={t('loadingWorlds')}/></>}</div>;
  return <WorldAssetsProvider worldId={world.id}><WorldDetailView key={world.id} world={world} onSaved={saved} onSummary={summarize}/></WorldAssetsProvider>;
}
function WorldDetailView({world,onSaved,onSummary}:{world:WorldDetail;onSaved:(world:WorldDetail)=>void;onSummary:(view:WorldVersionsView)=>void}){
  const {t} = useTranslation('worlds');
  const assetBaseUrl=useSRAssetBaseUrl();
  const [inspected,setInspected]=useState<string>();
  const [chosen,setChosen]=useState<string>();
  const [versionsOpen,setVersionsOpen]=useState(false);
  const inspectedCharacter=world.characters.find(item=>item.id===inspected)??world.characters[0];
  const selectable=world.characters.filter(item=>item.user_selectable);
  const characterId=(selectable.find(item=>item.id===chosen)??selectable[0])?.id;
  const [query,setQuery]=useSearchParams();
  const section=sections.find(item=>item===query.get('tab'))??'overview';
  const content=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{content.current?.scrollTo(0,0);},[section]);
  const cover=safeImage(world.cover,assetBaseUrl);
  return <div className={styles.page} data-world-viewport>
   <header className={styles.overview} data-world-overview>
    {cover?<img className={styles.cover} src={cover} alt=""/>:<span className={styles.cover} aria-hidden="true"/>}
    <div className={styles.titleRow}><SidebarToggle/><h1 title={world.name}>{world.name}</h1></div>
    <div className={styles.metadata}>
     {world.tags.length>0&&<p title={world.tags.join(' · ')}>{world.tags.join(' · ')}</p>}
     <WorldPublication world={world} onSummary={onSummary} onApplied={onSaved} open={versionsOpen} setOpen={setVersionsOpen}/>
     <small>{t('worlds:characterCount',{count:world.characters.length})}</small>
    </div>
    <WorldActions world={world} onSaved={onSaved} onShowVersions={()=>setVersionsOpen(true)}/>
   </header>
   <nav className={styles.tabs} aria-label={t('worldSections')}>{sections.map(name=><Button variant="tab" key={name} data-world-section={name} aria-current={section===name?'page':undefined}
    onClick={()=>{const next=new URLSearchParams(query);next.set('tab',name);setQuery(next,{replace:true});}}>{t('worlds:tab.'+name)}</Button>)}</nav>
   <article className={styles.content} data-world-content tabIndex={0} ref={content} aria-label={t('worlds:sectionDetails',{name:t('worlds:tab.'+section)})}>
    <div className={styles.contentInner}><WorldDetailContent section={section} world={world} onSaved={onSaved} characterId={characterId} onChoose={setChosen} inspectedCharacter={inspectedCharacter} onInspect={setInspected}/></div>
   </article>
  </div>;
}
