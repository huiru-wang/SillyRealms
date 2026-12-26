import {useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Button} from '../../../ui/components/ui/Button.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {errorMessage} from '../../../ui/i18n/errors.js';
import {api,ApiError,json} from '../../client/request.js';
import {useResource} from '../../controls/management/data.js';
import styles from './ModelsPage.module.css';

type Preview={
  name:string;
  revision:string;
  isDefault:boolean;
  hasOtherDefault:boolean;
  sessions:{sessionId:string;title:string|null;worldName:string|null}[];
};
type Props={id:string;close:()=>void;removed:(warning?:ApiError)=>void};

export function DeleteModelDialog({id,close,removed}:Props){
  const {t}=useTranslation('models');
  const path='/api-model-configs/'+encodeURIComponent(id);
  const {value:preview,loading,error,reload}=useResource<Preview>(path+'/references');
  const [expanded,expand]=useState(false);
  const [issue,setIssue]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const count=preview?.sessions.length??0;
  const referenced=preview?.isDefault||count>0;
  async function confirm(){
    if(!preview||pending.current)return;
    pending.current=true;
    setBusy(true);
    setIssue(undefined);
    try{
      await api(path,{method:'DELETE',body:json({expectedRevision:preview.revision})});
      removed();
    }catch(reason){
      if(reason instanceof ApiError){
        if(reason.errorCode==='CREDENTIAL_DELETE_FAILED'||reason.errorCode==='CONFIG_NOT_FOUND'){
          removed(reason);
          return;
        }
        if(reason.errorCode==='MODEL_DELETE_CONFLICT'||reason.errorCode==='MODEL_DELETE_DENIED'){
          expand(false);
          reload();
        }
      }
      setIssue(reason);
    }finally{
      pending.current=false;
      setBusy(false);
    }
  }
  return <Modal title={t('deleteModelConfiguration')} onClose={close} onBeforeClose={()=>!pending.current}
    footer={<>
      <Button disabled={busy} onClick={close}>{t('cancel')}</Button>
      <Button variant="primary" intent="danger" loading={busy} disabled={!preview||loading}
        onClick={()=>void confirm()}>{t(referenced?'deleteAndUnlink':'delete')}</Button>
    </>}>
    {loading&&<p role="status">{t('checkingReferences')}</p>}
    {error&&<><p className="sr-field-error" role="alert">{error}</p><Button size="compact" onClick={reload}>{t('reload')}</Button></>}
    {preview&&<>
      <p className={styles.deletePrompt}>{t('deleteConfirmation',{name:preview.name})}</p>
      {!!issue&&<p className="sr-field-error" role="alert">{errorMessage(issue,'models:couldNotDelete')}</p>}
      {referenced&&<div className={styles.references}>
        {preview.isDefault&&<strong>{t('defaultReference')}</strong>}
        {count>0&&<section>
          <strong>{t('referenceSessions',{total:count})}</strong>
          <ul>{(expanded?preview.sessions:preview.sessions.slice(0,5)).map(row=>
            <li key={row.sessionId} title={row.sessionId}>
              {row.worldName&&<span>{row.worldName} · </span>}{row.title||row.sessionId}
            </li>)}</ul>
          {count>5&&<Button size="compact" variant="text" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
            {t(expanded?'collapseReferences':'expandReferences',{total:count})}
          </Button>}
        </section>}
      </div>}
      {preview.isDefault&&<p>{t('clearDefault')}</p>}
      {count>0&&<p>{t(preview.hasOtherDefault?'reopenWithDefault':'reopenWithoutDefault')}</p>}
    </>}
  </Modal>;
}
