import {useEffect,useState,useSyncExternalStore} from 'react';
import {useTranslation} from 'react-i18next';
import {SelectField} from '../../../ui/components/ui/SelectField.js';
import {UploadButton} from '../../../ui/components/ui/Button.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {ErrorNotice} from '../../../ui/app/ui.js';
import {ApiError} from '../../client/request.js';
import {chooseReadingStyle,deleteReadingStyle,importReadingStyle,listReadingStyles,refreshReadingStyle,selectedStyle,subscribeSelection,type ReadingStyleCatalog} from '../../controls/appearance/reading-style.js';
import styles from './SettingsPage.module.css';

export function ReadingStyleField({catalogRevision}: {catalogRevision: number}) {
  const {t} = useTranslation('settings');
  const notify = useNotify();
  const selected = useSyncExternalStore(subscribeSelection,selectedStyle);
  const [catalog,setCatalog] = useState<ReadingStyleCatalog>({items:[],invalid:[]});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<unknown>();
  const [reload,setReload] = useState(0);
  useEffect(() => {
    let active = true;
    listReadingStyles().then(next => {
      if (active) { setCatalog(next); setError(undefined); refreshReadingStyle(next); }
    }).catch(reason => { if (active) setError(reason); });
    return () => { active = false; };
  },[reload,catalogRevision]);
  async function change(action: () => Promise<void>, imported = false) {
    setBusy(true);
    try {
      await action();
      if (imported) { setReload(n => n+1); notify({key:'settings:readingStyleImported'}); }
    } catch (reason) {
      notify({error:reason instanceof ApiError && reason.status && reason.status < 500 ? reason.errorMessage : reason});
    } finally { setBusy(false); }
  }
  return <>
    <SelectField id="settings-reading-style" label={t('readingStyle')} fieldClassName="settings-row" labelClassName={'settings-select-label '+styles.readingLabel}
      value={selected} disabled={busy} onChange={event=>void change(()=>chooseReadingStyle(event.target.value))}
      labelAction={<UploadButton aria-label={t('importCss')} title={t('importCss')} accept=".css,text/css" disabled={busy} onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if (file) void change(()=>importReadingStyle(file),true);
      }}/>}
      getDeleteConfirmation={(id,name)=>{
        if(id==='default')return;
        return {title:t('deleteNamedReadingStyle',{name}),
          message:t(id===selected?'deleteReadingStyleMessage':'deleteImportedItemMessage',{name}),
          onConfirm:async()=>{
            await deleteReadingStyle(id);
            setCatalog(previous=>({...previous,items:previous.items.filter(item=>item.id!==id)}));
            setReload(n=>n+1);
          }};
      }}>
      <option value="default">{t('defaultReadingStyle')}</option>
      {selected !== 'default' && !catalog.items.some(item=>item.id===selected) && <option value={selected} disabled>{selected}</option>}
      {catalog.items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </SelectField>
    {error != null && <ErrorNotice message={error} onRetry={()=>setReload(n=>n+1)}/>}
    {catalog.invalid.map(item=><ErrorNotice key={item.file} message={item.file+' · '+item.reason}/>)}
  </>;
}
