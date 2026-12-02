import {useEffect,useState,useSyncExternalStore} from 'react';
import {Upload} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {SelectField} from '../../components/ui/SelectField';
import {UploadButton} from '../../components/ui/Button';
import {useNotify} from '../../components/ui/Notifications';
import {ErrorNotice} from '../../app/ui';
import {ApiError} from '../../api';
import {chooseReadingStyle,importReadingStyle,listReadingStyles,refreshReadingStyle,selectedStyle,subscribeSelection,type ReadingStyleCatalog} from '../../styles/reading-style';
import styles from './SettingsPage.module.css';

export function ReadingStyleField() {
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
  },[reload]);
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
    <SelectField label={t('readingStyle')} fieldClassName={'settings-row '+styles.readingRow} labelClassName={'settings-select-label '+styles.readingLabel}
      value={selected} disabled={busy} onChange={event=>void change(()=>chooseReadingStyle(event.target.value))}
      labelAction={<UploadButton icon={<Upload size={16}/>} aria-label={t('importCss')} title={t('importCss')} accept=".css,text/css" disabled={busy} onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if (file) void change(()=>importReadingStyle(file),true);
      }}/>}>
      <option value="default">{t('defaultReadingStyle')}</option>
      {selected !== 'default' && !catalog.items.some(item=>item.id===selected) && <option value={selected}>{selected}</option>}
      {catalog.items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </SelectField>
    {error != null && <ErrorNotice message={error} onRetry={()=>setReload(n=>n+1)}/>}
    {catalog.invalid.map(item=><div key={item.file} className={styles.mosaicNotice}><ErrorNotice message={item.file+' · '+item.reason}/></div>)}
  </>;
}
