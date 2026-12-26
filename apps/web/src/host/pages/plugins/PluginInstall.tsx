import {useCallback,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {FileArchive,Github,TriangleAlert} from 'lucide-react';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {Button,UploadButton} from '../../../ui/components/ui/Button.js';
import {Field,Input} from '../../../ui/components/ui/Field.js';
import {errorMessage} from '../../../ui/i18n/errors.js';
import {api,json} from '../../client/request.js';
import {inspectGitHub,type PluginManifest,type PluginProgress,type PluginSource} from '../../client/plugins.js';
import {PluginSourceBadge} from '../../controls/management/ManagementData.js';
import {PluginCapabilities} from './PluginCapabilities.js';
import type {PluginItem} from './catalog.js';
import styles from './Plugins.module.css';

type Preview={
  installId:string;manifest:PluginManifest;operation:'install'|'upgrade'|'reinstall'|'downgrade'|'replace';
  source:PluginSource;commit?:string;
  previous:{version:string;enabled:boolean;commit?:string}|null;
  retainedData:boolean;previousTasks:boolean;
  versionChange:number;notes?:string;
  preset:{name:string;revision:number|null;referenceCount:number}|null;
};
const labels={install:'pluginConfirmInstall',upgrade:'pluginConfirmUpgrade',downgrade:'pluginConfirmDowngrade',
  replace:'pluginConfirmReplace',reinstall:'pluginConfirmReinstall'} as const;

function PluginHeading({name,source}:{name:string;source:PluginSource}){
  return <div className={styles.previewTitle}>
    <strong title={name}>{name}</strong>
    <PluginSourceBadge source={source}/>
  </div>;
}

function Review({item}:{item:Preview}){
  const {t}=useTranslation('common');
  const {manifest,previous,preset}=item;
  return <div className={styles.preview}>
    <div>
      <PluginHeading name={manifest.name} source={item.source}/>
      <p>{manifest.id}{manifest.author&&' · '+manifest.author}</p>
    </div>
    <dl className={styles.facts}>
      {previous&&<><dt>{t('pluginCurrentVersion')}</dt><dd>v{previous.version}</dd></>}
      <dt>{t('pluginVersion')}</dt><dd>v{manifest.version}</dd>
      <PluginCapabilities manifest={manifest}/>
      {item.source==='github'&&<><dt>{t('pluginReviewNotes')}</dt><dd className={styles.notes}>{item.notes||t('pluginNoNotes')}</dd></>}
      {preset&&<><dt>{t('pluginInstallPreset')}</dt><dd>{preset.name} · {preset.revision===null?t('pluginNewPreset'):
        t('pluginPresetImpact',{total:preset.referenceCount})}</dd></>}
    </dl>
    <section className={styles.risk}>
      <b><TriangleAlert size={16} aria-hidden="true"/>{t('pluginRisk')}</b>
      <p>{t('pluginRiskText')} {item.source==='github'&&t('pluginGithubRisk')}</p>
      <p>{t(previous?'pluginReuse':'pluginFirstInstall')}</p>
      {item.retainedData&&<p className={styles.warning}>{t('pluginRetainedData')}</p>}
      {item.previousTasks&&<p>{t('pluginPreviousTasks')}</p>}
      {previous&&!previous.enabled&&<p>{t('pluginStayOff')}</p>}
      {item.operation==='replace'&&<p>{t('pluginOriginWarning')}</p>}
      {item.versionChange<0&&<p>{t('pluginDowngradeWarning')}</p>}
      {previous&&item.versionChange===0&&<p>{t('pluginSameVersion')}</p>}
      {previous?.commit&&item.commit&&previous.commit!==item.commit&&item.versionChange<=0&&item.operation!=='replace'&&
        <p>{t('pluginAnomaly')}</p>}
    </section>
  </div>;
}
function discard(id:string){
  void api('/plugins/inspect/'+encodeURIComponent(id),{method:'DELETE'}).catch(()=>{ /* Server also expires the preview. */ });
}
export function PluginInstall({target,close,installed}:{target:PluginItem|null;close:()=>void;installed:(item:PluginItem)=>void}){
  const {t}=useTranslation('common');
  const [local,setLocal]=useState(false);
  const [url,setUrl]=useState(''),[file,setFile]=useState<File>();
  const [preview,setPreview]=useState<Preview>();
  const [progress,setProgress]=useState<PluginProgress>();
  const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
  const request=useRef<AbortController|null>(null),ticket=useRef<string|null>(null);
  const inspect=useCallback(async()=>{
    if(request.current)return;
    const abort=new AbortController();
    request.current=abort;
    setBusy(true);setError(undefined);setProgress(undefined);
    try{
      let result:Preview;
      if(local){
        const body=new FormData();
        if(file)body.set('file',file);
        result=await api<Preview>('/plugins/inspect',{method:'POST',body,signal:abort.signal});
      }else{
        result=await inspectGitHub<Preview>(target?.id,url.trim(),abort.signal,value=>{
          if(!abort.signal.aborted)setProgress(value);
        });
      }
      if(abort.signal.aborted){discard(result.installId);return;}
      ticket.current=result.installId;
      setPreview(result);
    }catch(reason){if(!abort.signal.aborted)setError(reason);}
    finally{if(!abort.signal.aborted){request.current=null;setBusy(false);}}
  },[file,local,target,url]);
  useEffect(()=>{
    if(target)void inspect();
    return ()=>{
      request.current?.abort();request.current=null;
      if(ticket.current){discard(ticket.current);ticket.current=null;}
    };
  },[inspect,target]);
  async function confirm(){
    if(!ticket.current||request.current)return;
    const installId=ticket.current;
    ticket.current=null;
    const abort=new AbortController();
    request.current=abort;
    setBusy(true);
    try{
      const {item}=await api<{item:PluginItem}>('/plugins/install',{method:'POST',signal:abort.signal,body:json({installId})});
      if(!abort.signal.aborted)installed(item);
    }catch(reason){
      if(!abort.signal.aborted){setPreview(undefined);setError(reason);}
    }finally{request.current=null;setBusy(false);}
  }
  const confirming=!!preview&&busy;
  const choose=(value:boolean)=>{setLocal(value);setError(undefined);};
  return <Modal title={t(preview?'pluginReview':'pluginInstall')}
    onBeforeClose={()=>!confirming} onClose={close} footer={<>
      <Button disabled={confirming} onClick={close}>{t('pluginCancel')}</Button>
      <Button variant="primary" loading={busy} disabled={!preview&&(local?!file:!target&&!url.trim())}
        onClick={()=>void (preview?confirm():inspect())}>
        {preview?t(labels[preview.operation]):t('pluginNext')}
      </Button>
    </>}>
    {preview?<Review item={preview}/>:<div className={styles.preview}>
      {!target&&<div className={styles.channels}>
        <Button icon={<Github size={16}/>} disabled={busy} aria-pressed={!local} aria-label={t('pluginGithub')} onClick={()=>choose(false)}>GitHub</Button>
        <Button icon={<FileArchive size={16}/>} disabled={busy} aria-pressed={local} onClick={()=>choose(true)}>{t('pluginZip')}</Button>
      </div>}
      {target&&<div>
        <PluginHeading name={target.name||target.id} source={target.source}/>
        <p>{target.github?.repository||target.id}</p>
      </div>}
      {local?<div className={styles.drop} onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault();
        if(busy)return;
        const files=e.dataTransfer.files;
        if(files.length!==1){setError('INVALID_PLUGIN_PACKAGE');setFile(undefined);return;}
        setFile(files[0]);setError(undefined);
      }}>
        <UploadButton accept=".zip,application/zip" disabled={busy} onChange={e=>{setError(undefined);setFile(e.currentTarget.files?.[0]);}}>
          {t('pluginPick')}
        </UploadButton>
        <p>{file?.name||t('pluginDrop')}</p>
      </div>:!target&&<Field label={t('pluginAddress')} description={t('pluginPublic')}>
        <Input value={url} disabled={busy} type="url" placeholder="https://github.com/alice/sr-memory"
          onChange={e=>{setUrl(e.target.value);setError(undefined);}}
          onKeyDown={e=>{if(e.key==='Enter'&&url.trim()&&!e.nativeEvent.isComposing)void inspect();}}/>
      </Field>}
      {busy&&<p role="status">
        {local?t('pluginInspecting'):progress?.phase==='verifying'?t('pluginVerifying'):
          progress?.phase==='downloading'?t('pluginDownloading'):t('pluginChecking')}
        {progress?.bytes!==undefined&&<> · {Math.ceil(progress.bytes/1024)} KiB</>}
      </p>}
      {!!error&&<div role="alert">{errorMessage(error)}</div>}
    </div>}
  </Modal>;
}
