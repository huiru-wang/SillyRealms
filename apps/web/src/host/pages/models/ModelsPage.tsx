import {errorMessage} from '../../../ui/i18n/errors.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {useTranslation} from 'react-i18next';
import {useRef,useState} from 'react';
import {useNavigate,useParams} from 'react-router-dom';
import {Check,KeyRound,LoaderCircle,Plus,Settings2,ShieldCheck,Star,Trash2} from 'lucide-react';
import {WorkspaceItem} from '../../../ui/components/ui/WorkspaceItem.js';
import {PageHeader} from '../../../ui/components/ui/PageHeader.js';
import {Badge,Input,Field} from '../../../ui/components/ui/Field.js';
import {Switch} from '../../../ui/components/ui/Switch.js';
import {SelectField} from '../../../ui/components/ui/SelectField.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {Button,IconButton} from '../../../ui/components/ui/Button.js';
import {api,json} from '../../client/request.js';
import {ErrorNotice,Loading} from '../../../ui/app/ui.js';
import {useManagement} from '../../controls/management/ManagementData.js';
import {usePagedResource,useResource} from '../../controls/management/data.js';
import {changeProvider,connectionName,findCatalogModel,keepsSavedSelection,modelDraft,modelDraftError} from './catalog.js';
import {DeleteModelDialog} from './DeleteModelDialog.js';
import {ModelMetadata} from './ModelMetadata.js';
import {ModelConnectionTest} from './ModelConnectionTest.js';
import {supportsTextBinding, type ModelCatalog, type ModelConfig, type ModelDraft} from '../../client/model-types.js';
import styles from './ModelsPage.module.css';

function ModelTags({tags}:{tags:readonly string[]}) {
 const {t}=useTranslation('models');
 const label=(tag:string)=>tag==='text-generation'?t('textGeneration'):tag==='image-text-to-text'?t('imageText'):tag;
 return tags.length ? <span className={styles.tags}>{tags.map(tag=><Badge key={tag} overflow="wrap" title={tag}>{label(tag)}</Badge>)}</span> : null;
}

export function ModelsPage(){
 const notify=useNotify();
  const {t} = useTranslation('models');
 const {modelId}=useParams(),navigate=useNavigate();
 const {settings,saveSettings,modelsRevision,refreshModels}=useManagement();
 const configs=usePagedResource<ModelConfig>('/api-model-configs?limit=50',modelsRevision);
 const catalog=useResource<ModelCatalog>('/providers/models');
 const providers=catalog.value?.items??[];
 const selectedId=modelId??configs.page?.items[0]?.id;
 const detail=useResource<ModelConfig>(selectedId?'/api-model-configs/'+encodeURIComponent(selectedId):null,modelsRevision);
 const selected=detail.value;
 const [draft,setDraft]=useState<ModelDraft|null>(null),[busy,setBusy]=useState(false);
 const [deleting,setDeleting]=useState<ModelConfig|null>(null);
 const [saveError,setSaveError]=useState('');
 const [invalid,setInvalid]=useState<'name'|'key'|null>(null);
 const pending=useRef(false);
 const items=configs.page?.items??[],defaultId=settings.value?.defaultApiModelConfigId;
 const selectedModel=selected?findCatalogModel(providers,selected.providerId,selected.modelId):undefined;
 const draftProvider=providers.find(provider=>provider.providerId===draft?.providerId);
 const draftModel=draft?findCatalogModel(providers,draft.providerId,draft.modelId):undefined;
 const catalogStatus=catalog.loading
  ?<p className={styles.catalogStatus} role="status"><LoaderCircle size={15} className="spinner-icon"/>{t('loadingModelCatalog')}</p>
  :catalog.error?<ErrorNotice message={catalog.error} onRetry={catalog.reload}/>
  :catalog.value&&!providers.length?<div className={styles.catalogStatus} role="status"><span>{t('noModelsAreAvailableInTheCatalog')}</span><Button size="compact" variant="ghost" onClick={catalog.reload}>{t('reload')}</Button></div>
  :null;

 const persist=async()=>{
  if(!draft||pending.current)return;
  setSaveError('');
  const validation=modelDraftError(draft,catalog.value?.items??null);
  if(validation){
   const field=!connectionName(draft,draftModel)?'name':'key';
   setInvalid(field);
   setSaveError(validation);
   return;
  }
  setInvalid(null);
  pending.current=true;setBusy(true);
  try{
   const body={useProxy:draft.useProxy,name:connectionName(draft,draftModel),providerId:draft.providerId,modelId:draft.modelId,...(draft.apiKey.trim()?{apiKey:draft.apiKey.trim()}:{})};
   const result=await api<ModelConfig>('/api-model-configs'+(draft.id?'/'+encodeURIComponent(draft.id):''),{method:draft.id?'PATCH':'POST',body:json(body)});
   setDraft(null);settings.reload();refreshModels();navigate('/models/'+encodeURIComponent(result.id));notify({feedback:'saved',key:'models:modelConfigurationSaved'});
  }catch(reason){setSaveError(errorMessage(reason instanceof Error?reason:t('couldNotSave')));}
  finally{pending.current=false;setBusy(false);}
 };
 const selectDefault=async(id:string)=>{
  if(pending.current)return;pending.current=true;setBusy(true);
  try{await saveSettings({defaultApiModelConfigId:id});notify({feedback:'saved',key:'models:setAsTheApplicationDefaultModel'});}
  catch(reason){setSaveError(errorMessage(reason instanceof Error?reason:t('couldNotSave')));}
  finally{pending.current=false;setBusy(false);}
 };
 const openCreate=()=>setDraft(modelDraft());
 return <section className={styles.page} data-model-workspace data-detail={!!modelId}>
  <PageHeader title={t('models:pageTitle')} actions={<Button variant="primary" icon={<Plus size={17}/>} disabled={busy} onClick={openCreate}>{t('addModel')}</Button>}/>
  <div className={styles.workspace}>
   <section className={styles.library} aria-label={t('modelConfigurationList')}>
    {configs.error&&<ErrorNotice message={configs.error} onRetry={()=>configs.page?void configs.more():configs.reload()}/>}
    {!configs.page&&configs.loading?<Loading text={t('loadingModelConfigurations')}/>:<div className={styles.list} data-model-list>
     {items.map(item=><WorkspaceItem key={item.id} to={'/models/'+encodeURIComponent(item.id)} data-model-item={item.id} selected={selectedId===item.id}>
      <span className={styles.itemHeading}><strong title={item.name}>{item.name}</strong>{defaultId===item.id&&<Badge className={styles.defaultLabel} data-status="default">{t('default')}</Badge>}</span>
      <span className={styles.itemMeta}>{item.providerId} / {item.modelId}</span>
      <ModelTags tags={item.taskTags}/>
     </WorkspaceItem>)}
     {configs.page&&!items.length&&<div className={styles.empty}><KeyRound size={25}/><strong>{t('noModelConfigurationsYet')}</strong><Button onClick={openCreate}>{t('addYourFirstModel')}</Button></div>}
     {configs.page?.hasMore&&<Button disabled={configs.loading} onClick={()=>void configs.more()}>{t('loadMore')}</Button>}
    </div>}
   </section>
   <section className={styles.detail} aria-label={t('modelConfigurationDetails')}>
    {detail.loading&&<Loading text={t('loadingConnection')}/>}
    {detail.error&&<ErrorNotice message={detail.error} onRetry={detail.reload}/>}
    {selected?<>
     <header className={styles.detailHeader}>
      <div className={styles.detailTitle}>
       <h2>{selected.name}</h2>
       <ModelTags tags={selected.taskTags}/>
      </div>
      <div className={styles.detailActions} role="group" aria-label={t('modelConfigurationActions')}>
       {supportsTextBinding(selected)&&<ModelConnectionTest key={selected.id+":"+selected.updatedAt+":"+selected.credentialStatus} model={selected} disabled={busy||!!draft}/>}
       <Button data-action="set-default-model" data-status={defaultId===selected.id?'default':undefined} size="compact" icon={defaultId===selected.id?<Check size={16}/>:<Star size={16}/>} disabled={busy||!settings.value||defaultId===selected.id||!supportsTextBinding(selected)} aria-label={defaultId===selected.id?t('currentDefaultModel'):t('setAsDefaultModel')} title={defaultId===selected.id?t('currentApplicationDefaultModel'):t('useAsDefaultForNewSessions')} onClick={()=>void selectDefault(selected.id)}>{defaultId===selected.id?t('currentDefault'):t('default')}</Button>
       <IconButton size="compact" icon={<Settings2 size={16}/>} aria-label={t('editModelConfiguration')} title={t('editModelConfiguration')} disabled={busy} onClick={()=>setDraft(modelDraft(selected))}/>
       <IconButton size="compact" intent="danger" icon={<Trash2 size={16}/>} aria-label={t('deleteModelConfiguration')} title={t('deleteModelConfiguration')} disabled={busy} onClick={()=>{setDeleting(selected);}}/>
      </div>
     </header>
     <div className={styles.detailBody}>
      <dl className={styles.facts}>
       <div><dt>{t('provider')}</dt><dd>{providers.find(provider=>provider.providerId===selected.providerId)?.name??selected.providerId}</dd></div>
       <div><dt>{t('model')}</dt><dd>{selectedModel?.name??selected.modelId}</dd></div>
       <div><dt>API Key</dt><dd className={styles.credential}>{selected.credentialStatus==='configured'?<><ShieldCheck size={16}/>{t('credentialsSaved')}</>:selected.credentialStatus==='unavailable'?t('credentialStorageIsUnavailable'):t('noSavedCredentials')}</dd></div>
       <div><dt>{t('useProjectProxy')}</dt><dd>{selected.useProxy?t('proxyEnabled'):t('proxyDisabled')}</dd></div>
      </dl>
      <div className={styles.metadataSection}>
       {!draft&&catalogStatus}
       {selectedModel?<ModelMetadata model={selectedModel}/>:catalog.value&&providers.length>0&&<p className={styles.catalogStatus} role="status">{t('thisModelIsNotInTheCatalog')}</p>}
      </div>
      {settings.error&&<ErrorNotice message={settings.error} onRetry={settings.reload}/>}
     </div>
    </>:!detail.loading&&!detail.error&&<div className={styles.empty}><KeyRound size={26}/><h2>{t('selectAModelConfiguration')}</h2></div>}
   </section>
  </div>
  {draft&&<Modal title={draft.id?t('editModelConnection'):t('addModelConnection')} onBeforeClose={()=>!pending.current} onClose={()=>{setSaveError('');setDraft(null);}} footer={<><Button disabled={busy} onClick={()=>{setSaveError('');setDraft(null);}}>{t('cancel')}</Button><Button variant="primary" loading={busy} disabled={!keepsSavedSelection(draft)&&!draftModel} onClick={()=>void persist()}>{t('saveModel')}</Button></>}>

   <div className="editor-form" onChangeCapture={()=>setSaveError('')}>
    <div className={styles.catalogFields}>
     {catalogStatus}
     <SelectField label={t('provider')} searchable disabled={busy||catalog.loading||!providers.length} value={draft.providerId} onChange={event=>{const providerId=event.target.value;setDraft(current=>current?changeProvider(current,providerId):null);}}>
      <option value="">{t('selectAProvider')}</option>
      {draft.providerId&&!draftProvider&&<option value={draft.providerId} disabled>{draft.providerId} ({catalog.value?t('notInCatalog'):t('saved')})</option>}
      {providers.map(provider=><option key={provider.providerId} value={provider.providerId}>{provider.name===provider.providerId?provider.name:provider.name+' · '+provider.providerId}</option>)}
     </SelectField>
     <SelectField label={t('model')} searchable disabled={busy||catalog.loading||!draftProvider?.models.length} value={draft.modelId} onChange={event=>{const selectedModelId=event.target.value;setDraft(current=>current?{...current,modelId:selectedModelId}:null);}}>
      <option value="">{draft.providerId?t('selectAModel'):t('selectAProviderFirst')}</option>
      {draft.modelId&&!draftModel&&<option value={draft.modelId} disabled>{draft.modelId} ({catalog.value?t('notInCatalog'):t('saved')})</option>}
      {draftProvider?.models.map(model=><option key={model.modelId} value={model.modelId}>{model.name===model.modelId?model.name:model.name+' · '+model.modelId}</option>)}
     </SelectField>
     {catalog.value&&draft.modelId&&!draftModel&&<p className={styles.catalogStatus} role="status">{keepsSavedSelection(draft)?t('thisModelIsNotInTheCatalog2'):t('theSelectedModelIsNoLongerIn')}</p>}
    </div>
    <Field width="name" error={invalid==='name'?saveError:undefined} label={t('connectionName')}><Input disabled={busy} value={draft.name} placeholder={draftModel?.name??t('forExampleEverydayStorytelling')} onChange={event=>setDraft({...draft,name:event.target.value})}/></Field>
    <Field width="secret" error={invalid==='key'?saveError:undefined} label="API Key"><Input disabled={busy} type="password" autoComplete="off" value={draft.apiKey} placeholder={draft.id?(draft.original?.providerId===draft.providerId?t('leaveBlankToKeepTheSavedKey'):t('enterANewApiKeyAfterChanging')):t('enterApiKey')} onChange={event=>setDraft({...draft,apiKey:event.target.value})}/></Field>
    <div className={styles.proxyRow}>
     <label htmlFor="model-use-proxy">{t('useProjectProxy')}</label>
     <Switch id="model-use-proxy" label={t('useProjectProxy')} disabled={busy} checked={draft.useProxy} onChange={useProxy=>setDraft({...draft,useProxy})}/>
    </div>
    {!invalid&&saveError&&<div role="alert" className="sr-field-error" ref={node=>{node?.scrollIntoView({block:'nearest'});}}>{saveError}</div>}
    {draftModel&&<><ModelTags tags={draftModel.taskTags??[]}/><ModelMetadata model={draftModel}/></>}
   </div>
  </Modal>}
  {deleting&&<DeleteModelDialog id={deleting.id} close={()=>setDeleting(null)} removed={warning=>{
    setDeleting(null);
    settings.reload();
    refreshModels();
    navigate('/models');
    notify(warning?{error:warning}:{key:'models:modelConfigurationAndCredentialsDeleted'});
  }}/>}
 </section>;
}
