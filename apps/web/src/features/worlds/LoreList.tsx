import {RowButton} from '../../components/ui/Button';
import {useTranslation} from 'react-i18next';
import {useId,useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {WorldDocument} from './WorldDocument';
import type {LoreEntry} from './api/worlds';
import styles from './WorldDetailPage.module.css';

export function LoreList({entries}:{entries:LoreEntry[]}){
  const {t} = useTranslation('worlds');
 const [expanded,setExpanded]=useState<string|null>(null),prefix=useId();
 if(!entries.length)return <p>{t('thisWorldHasNoLorebookEntriesYet')}</p>;
 return <><div className={styles.loreHeader}><span>{t('worlds:loreCount',{count:entries.length})}</span><span className={styles.loreMetadata}><span>{t('trigger')}</span><span>{t('insertionPoint')}</span><span>{t('status')}</span></span><span/></div><div className={styles.loreList}>{entries.map((entry,index)=>{
  const mode=entry.load?.mode??'always',enabled=entry.enabled!==false&&mode!=='never',open=expanded===entry.id;
  const panelId=prefix+'-'+index;
  return <section key={entry.id} className={styles.loreItem} data-lore-entry={entry.id}>
   <RowButton id={panelId+'-toggle'} className={styles.loreToggle} aria-expanded={open} aria-controls={panelId} onClick={()=>setExpanded(open?null:entry.id)}>
    <span className={styles.loreTitle}>{entry.title||t('untitledEntry')}</span>
    <span className={styles.loreMetadata}><span title={entry.load?.keywords?.join('、')} aria-label={t('worlds:triggerMode',{mode:t(mode==='always'?'worlds:always':mode==='on_mention'?'worlds:keywords':'worlds:never')})}>{mode==='always'?t('always'):mode==='on_mention'?t('keywords'):t('never')}</span><span title={t(mode==='on_mention'?'presets:context':'presetLorebookNode')} aria-label={t(mode==='on_mention'?'presets:context':'insertionPointLorebook')}>{t(mode==='on_mention'?'presets:context':'lorebook')}</span><span data-enabled={enabled}>{enabled?t('enabled'):t('disabled')}</span></span>
    <ChevronRight size={17} className={open?styles.loreChevronOpen:''}/>
   </RowButton>
   {open&&<div id={panelId} role="region" aria-labelledby={panelId+'-toggle'} className={styles.loreContent}>
    <WorldDocument title={entry.title||t('lorebookEntry')} content={entry.prompt}/>
   </div>}
  </section>;
 })}</div></>;
}
