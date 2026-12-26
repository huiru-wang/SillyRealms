import {useId,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Button} from '../../../ui/components/ui/Button.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {errorMessage} from '../../../ui/i18n/errors.js';
import {uninstallPlugin} from '../../client/plugins.js';
import type {PluginItem} from './catalog.js';
import styles from './Plugins.module.css';

type Props={plugin:PluginItem;close:()=>void;removed:()=>void};

export function PluginUninstall({plugin,close,removed}:Props){
  const {t}=useTranslation('common');
  const [deleteData,setDeleteData]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<unknown>();
  const pending=useRef(false);
  const option=useId(),hint=useId();
  const name=Array.from(plugin.name||plugin.id);
  const title=name.length>20?name.slice(0,20).join('')+'…':name.join('');
  async function confirm(){
    if(pending.current||!plugin.installationRevision)return;
    pending.current=true;
    setBusy(true);
    setError(undefined);
    try{
      await uninstallPlugin(plugin.id,plugin.installationRevision,deleteData);
      removed();
    }catch(reason){
      setError(reason);
    }finally{
      pending.current=false;
      setBusy(false);
    }
  }
  return <Modal title={t('pluginUninstallTitle',{name:title})} onClose={close} onBeforeClose={()=>!pending.current}
    footer={<>
      <Button disabled={busy} onClick={close}>{t('pluginCancel')}</Button>
      <Button intent="danger" variant="primary" disabled={!plugin.installationRevision} loading={busy}
        onClick={()=>void confirm()}>{t('pluginUninstallConfirm')}</Button>
    </>}>
    <p className={styles.removeId}>{plugin.id} · v{plugin.version}</p>
    <p>{t('pluginUninstallEffect')}</p>
    <label className={styles.removeData}>
      <span className={styles.removeCheck}>
        <input type="checkbox" checked={deleteData} disabled={busy} aria-labelledby={option} aria-describedby={hint}
          onChange={event=>{setDeleteData(event.currentTarget.checked);setError(undefined);}}/>
      </span>
      <span id={option}>{t('pluginDeleteData')}</span>
      <span id={hint} className={styles.removeHint} data-danger={deleteData}>
        {t(deleteData?'pluginDeleteWarning':'pluginKeepData')}
      </span>
    </label>
    {!!error&&<p className={styles.warning} role="alert">{errorMessage(error)}</p>}
  </Modal>;
}
