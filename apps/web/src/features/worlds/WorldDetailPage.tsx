import {ErrorNotice} from '../../app/ui';
import {Loading} from '../../components/ui/Loading';
import {PageHeader} from '../../components/ui/PageHeader';
import {Badge} from '../../components/ui/Field';
import {useTranslation} from 'react-i18next';
import {Button,IconButton} from '../../components/ui/Button';
import {WorldComponentCache} from './WorldComponentCache';
import {memo,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Link,Navigate,useParams,useSearchParams} from 'react-router-dom';
import {ChevronLeft,ChevronRight} from 'lucide-react';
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
import {openingCharacters,selectOpeningCharacter} from '../sessions/creation';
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
 const [failed,setFailed]=useState<string>();
 const showImage=!!image&&image!==failed;
 return <span className={styles.portrait} data-placeholder={!showImage||undefined} aria-hidden="true">{showImage
  ?<img src={image} alt="" onError={()=>setFailed(image)}/>
  :Array.from(character.name.trim())[0]}</span>;
}
function OpeningRole({options,selected,onChoose}:{options:Character[];selected?:string;onChoose:(id:string)=>void}){
 const {t}=useTranslation('worlds');
 if(!options.length)return <span className={styles.roleLabel} role="status">{t('thisWorldHasNoPlayableCharacters')}</span>;
 return <div className={styles.openingRole}>
  <span className={styles.roleLabel}>{t('selectableRoles')}</span>
  <div className={styles.roleChoices} data-opening-roles role="group" aria-label={t('selectableRoles')}>
   {options.map(item=><Button key={item.id} variant="ghost" size="compact" title={item.name}
    aria-pressed={item.id===selected} className={styles.choice} onClick={()=>onChoose(item.id)}>
    <Portrait character={item}/><span className={styles.roleName}>{item.name}</span>
   </Button>)}
  </div>
 </div>;
}
type DetailContentProps={section:Section;world:WorldDetail;inspectedCharacter?:Character;onInspect:(id:string)=>void;onSaved:(world:WorldDetail)=>void};
// Keep the preview pool at one DOM position: moving an iframe also reloads its document.
const WorldDetailContent=memo(function WorldDetailContent(props:DetailContentProps){
  const {t} = useTranslation('worlds');
  const {section,world,inspectedCharacter}=props;
  const [openingId,setOpeningId]=useState(()=>world.openings[0]?.id??null);
  const [chosen,setChosen]=useState<string>();
  const openingIndex=Math.max(0,world.openings.findIndex(item=>item.id===openingId));
  const opening=world.openings[openingIndex];
  const roles=openingCharacters(world.characters,opening);
  const character=selectOpeningCharacter(roles,chosen);
  const moveOpening=(step:-1|1)=>{
    const count=world.openings.length;
    if(count<2)return;
    const nextOpening=world.openings[(openingIndex+step+count)%count]!;
    const nextRoles=openingCharacters(world.characters,nextOpening);
    setChosen(current=>selectOpeningCharacter(nextRoles,selectOpeningCharacter(roles,current)?.id)?.id);
    setOpeningId(nextOpening.id);
  };
  const active=section==='overview'?presentationPreview(world.presentation,'introduction',t('worldIntroduction'))
    :section==='characters'&&inspectedCharacter?presentationPreview(inspectedCharacter.presentation,'character:'+inspectedCharacter.id,inspectedCharacter.name)
    :section==='openings'&&opening?presentationPreview(opening.presentation,'opening:'+opening.id,opening.name):null;
  const touch=useRef<Pick<Touch,'clientX'|'clientY'>|null>(null);
  const frameCleanup=useRef<(()=>void)|null>(null);
  useLayoutEffect(()=>()=>{frameCleanup.current?.();frameCleanup.current=null;touch.current=null;},[section,opening?.id]);
  const finishSwipe=(end:Pick<Touch,'clientX'|'clientY'>|undefined)=>{
    const start=touch.current;
    touch.current=null;
    if(!start||!end||section!=='openings')return;
    const dx=end.clientX-start.clientX,dy=end.clientY-start.clientY;
    if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)){
      moveOpening(dx<0?1:-1);
    }
  };
  return <div onTouchStart={event=>{touch.current=event.touches.length!==1||section!=='openings'||event.target instanceof Element&&event.target.closest('button,[role=dialog],[role=menu],[data-opening-roles]')?null:event.touches[0]??null;}} onTouchEnd={event=>finishSwipe(event.changedTouches[0])} onLoadCapture={event=>{
    if(section!=='openings'||!(event.target instanceof HTMLIFrameElement)||event.target.closest('[role=dialog]'))return;
    // Prose documents are same-origin; author previews retain their isolated origin.
    const doc=event.target.contentDocument;if(!doc)return;
    frameCleanup.current?.();
    const start=(e:TouchEvent)=>{touch.current=e.touches.length===1?e.touches[0]??null:null;};
    const end=(e:TouchEvent)=>finishSwipe(e.changedTouches[0]);
    doc.addEventListener('touchstart',start,{passive:true});doc.addEventListener('touchend',end,{passive:true});
    frameCleanup.current=()=>{doc.removeEventListener('touchstart',start);doc.removeEventListener('touchend',end);};
  }}>
    <SectionContent key={section+worldReleaseIdentity(world)} {...props} roles={roles} character={character} onChoose={setChosen} openingIndex={openingIndex} moveOpening={moveOpening}/>
    <WorldComponentCache world={world} active={active}/>
  </div>;
});
function SectionContent({section,world,roles,character,onChoose,onInspect,inspectedCharacter,onSaved,openingIndex,moveOpening}:DetailContentProps&{roles:Character[];character?:Character;onChoose:(id:string)=>void;openingIndex:number;moveOpening:(step:-1|1)=>void}){
  const {t} = useTranslation('worlds');
  const [stateOpen,setStateOpen]=useState(false);
  const data=world,opening=data.openings[openingIndex];
  if(section==='characters')return <>
   <div className={styles.roles} role="group" aria-label={t('worldCharacters')}>{world.characters.map(item=>
    <Button variant="ghost" key={item.id} aria-pressed={item.id===inspectedCharacter?.id} className={styles.role} title={item.name} onClick={()=>onInspect(item.id)}>
     <Portrait character={item}/><span className={styles.roleName}>{item.name}</span>
    </Button>)}</div>
   {inspectedCharacter&&<WorldPresentation presentation={inspectedCharacter.presentation} title={inspectedCharacter.name} emptyText={t('thisCharacterHasNoIntroductionYet')}/>}
  </>;
  if(section==='lore')return <LoreList entries={data.lorebook?.entries??[]}/>;
  if(section==='state')return <WorldState state={data.stateDefinition??undefined}/>;
  if(section==='openings')return opening?<>
    <div className={styles.openingToolbar}>
     <OpeningRole options={roles} selected={character?.id} onChoose={onChoose}/>
     <div className={styles.openingActions}>
      <Button data-action="view-initial-state" size="compact" onClick={()=>setStateOpen(true)}>{t('viewInitialState')}</Button>
      <StartSession worldId={world.id} opening={opening} character={character}/>
     </div>
    </div>
    <div className={styles.openingHeading}>
     <h3>{opening.name}</h3>
     {data.openings.length>1&&<div className={styles.openingNav}>
      <IconButton onClick={()=>moveOpening(-1)} aria-label={t('previousOpening')}><ChevronLeft size={15}/></IconButton>
      <span aria-label={t('worlds:openingPosition',{index:openingIndex+1,count:data.openings.length})}>{openingIndex+1} / {data.openings.length}</span>
      <IconButton onClick={()=>moveOpening(1)} aria-label={t('nextOpening')}><ChevronRight size={15}/></IconButton>
     </div>}
    </div>
    <WorldPresentation presentation={opening.presentation} title={opening.name} fallbackText={opening.content}/>
    {stateOpen&&<Modal title={t('openingState')} size="editor" onClose={()=>setStateOpen(false)}><OpeningState key={opening.id} state={data.stateDefinition??undefined} override={opening.state}/></Modal>}</>:<p>{t('thisWorldHasNoOpenings')}</p>;
  if(section==='configuration')return <WorldConfig world={world} onSaved={onSaved}/>;
  return <WorldPresentation presentation={data.presentation} title={t('worldIntroduction')} emptyText={t('thisWorldHasNoIntroductionYet')}/>;
}

function StartSession({worldId,opening,character}:{worldId:string;opening:WorldDetail['openings'][number];character?:Character}){
  const {t} = useTranslation('worlds');
  const [selection,setSelection]=useState<{characterId:string;openingId:string;openingName:string}>();
  return <><Button data-action="create-session" size="compact" variant="primary" disabled={!character}
    onClick={()=>character&&setSelection({characterId:character.id,openingId:opening.id,openingName:opening.name})}>{t('startSession')}</Button>
    {selection&&<CreateSessionDialog worldId={worldId} lockedWorld worldContext={selection} onClose={()=>setSelection(undefined)}/>}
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
  if(!world)return <div className={styles.overview}>
   <PageHeader title={t('worlds')}/>
   {resource.error?<><ErrorNotice message={resource.error} onRetry={resource.reload}/> <Link to={libraryReturn(query.get('library'))}>{t('backToWorlds')}</Link></>:<Loading text={t('loadingWorlds')}/>}
  </div>;
  return <WorldAssetsProvider worldId={world.id}><WorldDetailView key={world.id} world={world} onSaved={saved} onSummary={summarize}/></WorldAssetsProvider>;
}
function WorldDetailView({world,onSaved,onSummary}:{world:WorldDetail;onSaved:(world:WorldDetail)=>void;onSummary:(view:WorldVersionsView)=>void}){
  const {t} = useTranslation('worlds');
  const assetBaseUrl=useSRAssetBaseUrl();
  const [inspected,setInspected]=useState<string>();
  const [versionsOpen,setVersionsOpen]=useState(false);
  const inspectedCharacter=world.characters.find(item=>item.id===inspected)??world.characters[0];
  const [query,setQuery]=useSearchParams();
  const section=sections.find(item=>item===query.get('tab'))??'overview';
  const content=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{content.current?.scrollTo(0,0);},[section]);
  const cover=safeImage(world.cover,assetBaseUrl);
  return <div className={styles.page} data-world-viewport>
   <div className={styles.overview} data-world-overview>
    <PageHeader title={world.name} titleHint={world.name} identityClassName={styles.identity}
     actions={<WorldActions world={world} onSaved={onSaved} onShowVersions={()=>setVersionsOpen(true)}/>}/>
    <div className={styles.summary}>
     {cover?<img className={styles.cover} src={cover} alt=""/>:<span className={styles.cover} aria-hidden="true"/>}
     <div className={styles.metadata}>
      {world.tags.length > 0 && <ul className={styles.tags} aria-label={t('tags')}>
       {world.tags.map((tag, index) => <li key={index}><Badge>{tag}</Badge></li>)}
      </ul>}
      <WorldPublication world={world} onSummary={onSummary} onApplied={onSaved} open={versionsOpen} setOpen={setVersionsOpen}/>
     </div>
    </div>
   </div>
   <nav className={styles.tabs} aria-label={t('worldSections')}>{sections.map(name=><Button variant="tab" key={name} data-world-section={name} aria-current={section===name?'page':undefined}
    onClick={()=>{const next=new URLSearchParams(query);next.set('tab',name);setQuery(next,{replace:true});}}>{t('worlds:tab.'+name)}</Button>)}</nav>
   <article className={styles.content} data-world-content tabIndex={0} ref={content} aria-label={t('worlds:sectionDetails',{name:t('worlds:tab.'+section)})}>
    <div className={styles.contentInner}><WorldDetailContent section={section} world={world} onSaved={onSaved} inspectedCharacter={inspectedCharacter} onInspect={setInspected}/></div>
   </article>
  </div>;
}
