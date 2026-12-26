import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {Select} from '../../../ui/components/ui/Select.js';
import {Button} from '../../../ui/components/ui/Button.js';
import {Badge} from '../../../ui/components/ui/Field.js';
import styles from './WorldLibraryPage.module.css';

type Candidate = {id:string; name:string; version:string; createdAt:number; sessionCount:number};
export type ImportConflict = {id:string; name:string; version:string; token:string; candidates:Candidate[]};
export type ImportChoice = {action:'copy'; token:string} | {action:'replace'; token:string; targetId:string};

export function isImportConflict(value:unknown):value is ImportConflict {
  const data = value as Partial<ImportConflict> | null;
  return !!data && typeof data.id==='string' && typeof data.name==='string'
    && typeof data.version==='string' && typeof data.token==='string' && Array.isArray(data.candidates)
    && data.candidates.length>0 && data.candidates.every(item=>item && typeof item.id==='string'
      && typeof item.name==='string' && typeof item.version==='string' && Number.isFinite(item.createdAt)
      && Number.isSafeInteger(item.sessionCount));
}

export function WorldImportDialog({conflict,busy,onClose,onChoose}:{
  conflict:ImportConflict; busy:boolean; onClose:()=>void; onChoose:(choice:ImportChoice)=>void;
}) {
  const {t,i18n}=useTranslation('worlds');
  const {candidates,token}=conflict;
  const [id,setId]=useState(candidates.length===1 ? candidates[0]!.id : '');
  const target=candidates.find(item=>item.id===id);
  return <Modal title={t('duplicateWorld')}
    onClose={onClose} onBeforeClose={()=>!busy} footer={<>
      <Button disabled={busy || !target} onClick={()=>onChoose({action:'replace',token,targetId:id})}>{t('overwriteWorld')}</Button>
      <Button disabled={busy} onClick={()=>onChoose({action:'copy',token})}>{t('importWorldCopy')}</Button>
    </>}>
    <p className={styles.importVersion}><span>{t('incomingWorldVersion')}</span><Badge overflow="wrap" className={styles.versionBadge}>{conflict.name} · v{conflict.version}</Badge></p>
    {candidates.length>1 && <Select aria-label={t('selectImportTarget')} value={id} disabled={busy}
      onChange={event=>setId(event.target.value)}>
      <option disabled value="">{t('selectImportTarget')}</option>
      {candidates.map(item=><option key={item.id} value={item.id}>{item.name} · v{item.version} · {t('sessionCount',{count:item.sessionCount})} · {new Date(item.createdAt).toLocaleString(i18n.language)} · {item.id}</option>)}
    </Select>}
    {target && <p className={styles.importVersion}><span>{t('installedWorldVersion')}</span><Badge overflow="wrap" className={styles.versionBadge}>{target.name} · v{target.version}</Badge></p>}
  </Modal>;
}
