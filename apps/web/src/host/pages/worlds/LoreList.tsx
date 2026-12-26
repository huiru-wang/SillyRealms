import {RowButton} from '../../../ui/components/ui/Button.js';
import {useTranslation} from 'react-i18next';
import {useId,useState} from 'react';
import {Ban, BookOpen, ChevronRight, Clock, KeyRound} from 'lucide-react';
import {LoreEntryPanel} from './LoreEntryPanel.js';
import type {LoreEntry} from './api/worlds.js';
import styles from './WorldDetailPage.module.css';

export function LoreList({entries}:{entries:LoreEntry[]}){
  const {t} = useTranslation('worlds');
 const [expanded,setExpanded]=useState<string|null>(null),prefix=useId();
 if(!entries.length)return <p>{t('thisWorldHasNoLorebookEntriesYet')}</p>;
 return <><div className={styles.loreHeader}><span>{t('worlds:loreCount',{count:entries.length})}</span><span className={styles.loreMetadata}><span>{t('trigger')}</span><span>{t('status')}</span></span><span/></div><div className={styles.loreList}>{entries.map((entry,index)=>{
  const mode=entry.load?.mode??'always',enabled=entry.enabled!==false&&mode!=='never',open=expanded===entry.id;
  const trigger = t(({always:'always',never:'never',on_mention:'keywords',on_demand:'onDemand'} as const)[mode]);
  const ModeIcon = {always:BookOpen,never:Ban,on_mention:KeyRound,on_demand:Clock}[mode];
  const panelId=prefix+'-'+index;
  return <section key={entry.id} className={styles.loreItem} data-lore-entry={entry.id}>
   <RowButton id={panelId+'-toggle'} className={styles.loreToggle} aria-expanded={open} aria-controls={panelId} onClick={()=>setExpanded(open?null:entry.id)}>
    <span className={styles.loreTitle}>{entry.title||t('untitledEntry')}</span>
    <span className={styles.loreMetadata}>
      <span title={mode==='on_demand'?entry.load?.description:entry.load?.keywords?.join('、')} aria-label={t('worlds:triggerMode',{mode:trigger})}><ModeIcon size={14} aria-hidden="true"/>{trigger}</span>
      <span data-enabled={enabled} data-trigger={enabled ? mode : undefined}>{enabled?t('enabled'):t('disabled')}</span>
    </span>
    <ChevronRight size={17} className={open?styles.loreChevronOpen:''}/>
   </RowButton>
   {open&&<LoreEntryPanel entry={entry} trigger={trigger} id={panelId}/>}
  </section>;
 })}</div></>;
}
