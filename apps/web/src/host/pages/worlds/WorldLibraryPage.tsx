import {api} from '../../client/request.js';
import {useTranslation} from 'react-i18next';
import {useLayoutEffect,useRef,useState} from 'react';
import {useNavigate,useSearchParams} from 'react-router-dom';
import {Search} from 'lucide-react';
import {IconButton} from '../../../ui/components/ui/Button.js';
import {Input} from '../../../ui/components/ui/Field.js';
import {useText} from '../../../ui/index.js';
import {Info} from 'lucide-react';
import {PageHeader} from '../../../ui/components/ui/PageHeader.js';
import {Button,UploadButton} from '../../../ui/components/ui/Button.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {ApiError} from '../../client/request.js';
import {usePagedResource,type Page} from '../../controls/management/data.js';
import {useManagement} from '../../controls/management/ManagementData.js';
import {ErrorNotice,Loading} from '../../../ui/app/ui.js';
import type {WorldListItem} from './api/worlds.js';
import {WorldImportDialog,isImportConflict,type ImportConflict,type ImportChoice} from './WorldImportDialog.js';
import {WorldTagBar} from './WorldTagBar.js';
import {WorldCard} from './WorldCard.js';
import styles from './WorldLibraryPage.module.css';

function useWorldGallery(page: Page<WorldListItem> | null) {
  const gallery = useRef<HTMLDivElement>(null);
  const [displayed, setDisplayed] = useState<Page<WorldListItem> | null>(null);
  const positions = useRef(new Map<HTMLElement, {left:number; top:number}>());

  // Keep matching cards mounted across filter requests and measure before the grid reflows.
  useLayoutEffect(() => {
    if (!page || !gallery.current) return;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const card of gallery.current.querySelectorAll<HTMLElement>('.sr-world-card')) {
        positions.current.set(card, {left:card.offsetLeft, top:card.offsetTop});
      }
    }
    // Commit the pagination button with the cards so removing it cannot clamp scrollTop.
    setDisplayed(page);
  }, [page]);

  useLayoutEffect(() => {
    const previous = positions.current;
    positions.current = new Map();
    if (!gallery.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const easing = getComputedStyle(gallery.current).getPropertyValue('--ease-standard');
    let entering = 0;
    for (const card of gallery.current.querySelectorAll<HTMLElement>('.sr-world-card')) {
      const before = previous.get(card);
      if (!before) {
        card.animate([{opacity:0, translate:'0 8px'}, {opacity:1, translate:'none'}],
          {duration:190, delay:Math.min(entering++, 4) * 24, easing, fill:'backwards'});
        continue;
      }
      const dx = before.left - card.offsetLeft, dy = before.top - card.offsetTop;
      if (dx || dy) {
        card.animate([{translate:dx+'px '+dy+'px'}, {translate:'none'}], {duration:190, easing});
      }
    }
  }, [displayed]);
  return {gallery, displayed};
}

// Primary: find/read a world; one primary action: import. Existing surface/text tokens and card spacing.
export function WorldLibraryPage(){
  const {t} = useTranslation('worlds');
 const [query,setQuery]=useSearchParams(),navigate=useNavigate();
 const selected=[...new Set(query.getAll('tag').map(tag=>tag.trim()).filter(Boolean))];
 const [importing,setImporting]=useState(false), [unconfirmed,setUnconfirmed]=useState(false);
 const [confirmation,setConfirmation]=useState<{file:File; conflict:ImportConflict}>();
 const notify=useNotify();
 const pending=useRef(false);const {worldsRevision,sessionsRevision,refreshWorlds}=useManagement();
 const search=query.get('q')??'';
 const [searching,showSearch]=useState(!!search);
 const searchTitle=useText()('搜索世界','Search worlds','世界を検索');
 const params=new URLSearchParams({limit:'24'});
 if(search)params.set('q',search);
 for(const tag of selected)params.append('tags',tag);
 const list=usePagedResource<WorldListItem>('/worlds?'+params,worldsRevision+sessionsRevision);
 const {gallery,displayed}=useWorldGallery(list.page);
 const refreshing=list.loading&&!list.page&&!!displayed?.items.length;
 function setFilter(names:string[]){
  const next=new URLSearchParams(query);
  next.delete('tag');
  for(const name of names)next.append('tag',name);
  setQuery(next);
 }
 function changedTag(name:string,newName?:string){
  const next=new URLSearchParams(query);
  if(next.has('tag',name)){
    const updated=next.getAll('tag').flatMap(tag=>tag===name?(newName?[newName]:[]):[tag]);
    next.delete('tag');
    for(const tag of new Set(updated))next.append('tag',tag);
    setQuery(next,{replace:true});
  }
  list.reload();
 }
 async function importWorld(file:File,choice?:ImportChoice){
  if(pending.current)return;pending.current=true;setImporting(true);setUnconfirmed(false);
  try{
    const body=new FormData();
    body.set('file',file);
    const url='/worlds/import'+(choice?'?decision='+encodeURIComponent(JSON.stringify(choice)):'');
    const item=await api<{id:string;conflict?:ImportConflict}>(url,{method:'POST',body});
    if(isImportConflict(item.conflict)){setConfirmation({file,conflict:item.conflict});return;}
    setConfirmation(undefined);refreshWorlds();navigate('/worlds/'+encodeURIComponent(item.id));
  }
  catch(reason){
    const unknownResult=reason instanceof ApiError&&['SERVER_UNAVAILABLE','INVALID_RESPONSE'].includes(reason.errorCode);
    if(unknownResult || (reason instanceof ApiError && reason.errorCode==='WORLD_REVISION_CONFLICT'))setConfirmation(undefined);
    setUnconfirmed(unknownResult);
    const error=reason instanceof ApiError && reason.errorCode==='WORLD_UPDATE_INCOMPATIBLE' ? reason.errorMessage : reason;
    notify({error:unknownResult?t('theImportResultCouldNotBeConfirmed'):error});
  }
  finally{pending.current=false;setImporting(false);}
 }
 return <section className={styles.page} data-world-viewport>
  <PageHeader title={t('worlds')} actions={<><IconButton aria-label={searchTitle} aria-expanded={searching} onClick={()=>{
    if(searching){const next=new URLSearchParams(query);next.delete('q');setQuery(next,{replace:true});}
    showSearch(!searching);
  }}><Search size={16}/></IconButton><UploadButton variant="primary" loading={importing} aria-label={t('importWorld')} accept=".json,.zip,application/json,application/zip,application/x-zip-compressed" onChange={e=>{const file=e.target.files?.[0];if(file)void importWorld(file);}}>{t('importWorld')}</UploadButton></>}/>
  {searching&&<Input autoFocus type="search" placeholder={searchTitle} aria-label={searchTitle} value={search} onChange={e=>{
    const next=new URLSearchParams(query);next.set('q',e.target.value);setQuery(next,{replace:true});
  }}/>}
  {confirmation && <WorldImportDialog key={confirmation.conflict.token} conflict={confirmation.conflict} busy={importing}
    onClose={()=>setConfirmation(undefined)} onChoose={choice=>void importWorld(confirmation.file,choice)}/>}
  {unconfirmed&&<div className={styles.importError}><Button onClick={()=>{refreshWorlds();setUnconfirmed(false);}}>{t('refreshList')}</Button></div>}

  <div className={styles.body}>
   <WorldTagBar selected={selected} revision={worldsRevision} onTagChanged={changedTag}
     onToggle={name=>setFilter(selected.includes(name)?selected.filter(tag=>tag!==name):[...selected,name])}/>
   <div className={styles.galleryArea} aria-busy={list.loading}>
    {list.loading&&!list.page&&!refreshing&&<Loading text={t('loadingWorlds')}/>}
    {list.error&&<ErrorNotice message={list.error} onRetry={()=>list.page?void list.more():list.reload()}/>}
    <div ref={gallery} className={styles.gallery} inert={refreshing}>
     {(list.page||refreshing)&&displayed?.items.map(world=><WorldCard key={world.id} world={world}
       onClick={()=>navigate('/worlds/'+encodeURIComponent(world.id)+'?'+new URLSearchParams({library:query.toString()}))}/>)}
    </div>
    {!list.loading&&!list.error&&list.page?.items.length===0&&<div className={styles.empty}><Info size={20}/><strong>{selected.length?t('noWorldsInThisCategory'):t('noWorldsYet')}</strong>{selected.length>0&&<Button onClick={()=>setFilter([])}>{t('viewAll')}</Button>}</div>}
    {list.page&&displayed?.hasMore&&<Button className={styles.loadMore} loading={list.loading} onClick={()=>void list.more()}>{t('loadMore')}</Button>}
   </div>
  </div>
 </section>;
}
