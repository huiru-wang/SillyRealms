import {errorMessage} from '../../../ui/i18n/errors.js';
import {ApiError} from '../../client/request.js';
import {ReadingStyleField} from './ReadingStyleField.js';
import {useNotify} from '../../../ui/components/ui/Notifications.js';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Network,MonitorCog,SlidersHorizontal} from 'lucide-react';
import {Field,Input,Panel} from '../../../ui/components/ui/Field.js';
import {builtinTheme} from '../../controls/appearance/index.js';
import {deleteInterfaceTheme,importInterfaceTheme} from '../../controls/appearance/index.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {Button,UploadButton} from '../../../ui/components/ui/Button.js';
import {SelectField} from '../../../ui/components/ui/SelectField.js';
import {Range} from '../../../ui/components/ui/Range.js';
import {PageHeader} from '../../../ui/components/ui/PageHeader.js';
import {currentLocale} from '../../../ui/i18n/instance.js';
import {useTheme} from '../../controls/appearance/index.js';
import {ErrorNotice,Loading} from '../../../ui/app/ui.js';
import {useManagement, type AppSettings} from '../../controls/management/ManagementData.js';
import {presetOptionsPath, presetLabel, type Summary as PresetSummary} from '../../client/preset-editor.js';
import {usePagedResource} from '../../controls/management/data.js';
import {supportsTextBinding, type ModelConfig} from '../../client/model-types.js';
import {MIN_MOSAIC_DENSITY,MAX_MOSAIC_DENSITY} from '../../controls/management/cover-mosaic.js';
import styles from './SettingsPage.module.css';
import {DEFAULT_LOCALE,SUPPORTED_LOCALES,isAppLocale,languageNames} from '../../../ui/locale.js';

function Licenses(){
 const {t}=useTranslation('settings');
 const [open,setOpen]=useState(false);
 const [terms,setTerms]=useState<{license:string;notices:string}>();
 const [loading,setLoading]=useState(false);
 const [failed,setFailed]=useState(false);
 async function load(){
  setFailed(false);
  setLoading(true);
  try{
   const response=await fetch('/assets/licenses.txt');
   if(!response.ok)throw Error('LICENSES_UNAVAILABLE');
   const text=await response.text();
   const boundary=text.indexOf('\f');
   if(boundary<1)throw Error('LICENSES_INCOMPLETE');
   setTerms({license:text.slice(0,boundary).trim(),notices:text.slice(boundary+1).trim()});
  }catch{setFailed(true);}
  finally{setLoading(false);}
 }
 return <>
  <div><Button variant="text" size="compact" onClick={()=>{
   setOpen(true);
   if(!terms&&!loading)void load();
  }}>{t('licenses')}</Button></div>
  {open&&<Modal title={t('licenses')} size="editor" onClose={()=>setOpen(false)}>
   {failed?<ErrorNotice message={t('licensesFailed')} onRetry={()=>void load()}/>:
    terms?<article className={styles.licenses}>
     {terms.license.split('\n\n').map((paragraph,index)=>
      index===0||/^\d+\. /.test(paragraph)?<h3 key={index}>{paragraph}</h3>:<p key={index}>{paragraph}</p>)}
     <details>
      <summary>{t('additionalNotices')}</summary>
      <pre tabIndex={0}>{terms.notices}</pre>
     </details>
    </article>:<span role="status">{t('common:loading')}</span>}
  </Modal>}
 </>;
}

export function SettingsPage(){
 const notify=useNotify();
 const {t}=useTranslation('settings');
 const themeLocale=currentLocale();
 const {theme,themeOptions,chooseTheme,mode}=useTheme();
 const fallback=builtinTheme(mode==='light'?'light':'dark');
 const [importingTheme,setImportingTheme]=useState(false);
 const [readingCatalogRevision,setReadingCatalogRevision]=useState(0);
 async function importTheme(file:File){
   setImportingTheme(true);
   try{
     const includesReadingStyle=await importInterfaceTheme(file);
     if(includesReadingStyle)setReadingCatalogRevision(value=>value+1);
     notify({feedback:'imported',key:includesReadingStyle?'settings:themeAndReadingStyleImported':'settings:themeImported'});
   }
   catch(error){notify({error});}
   finally{setImportingTheme(false);}
 }
 const {settings,saveSettings,saveLocale,localeSaving,modelsRevision,
  coverMosaicDensity,setCoverMosaicDensity,saveCoverMosaicDensity,coverMosaicSaving,coverMosaicError}=useManagement();
 const models=usePagedResource<ModelConfig>('/api-model-configs?limit=100',modelsRevision,true);
 const presets=usePagedResource<PresetSummary>(presetOptionsPath,0,true);
 const options=presets.page?.items??[];
 const defaultPreset=settings.value?.defaultAgentId??options.find(item=>item.isDefault)?.id;
 const defaultModel=settings.value?.defaultApiModelConfigId;
 const [saving,setSaving]=useState(false);
 const [proxyDraft,setProxyDraft]=useState<string|null>(null);
 const [proxySaving,setProxySaving]=useState(false);
 const [proxyError,setProxyError]=useState('');
 const savedProxy=settings.value?.proxyUrl??'';
 const saveProxy=async()=>{
  if(proxyDraft===null||proxySaving)return;
  setProxyError('');setProxySaving(true);
  try{await saveSettings({proxyUrl:proxyDraft.trim()||null});setProxyDraft(null);notify({feedback:'saved',key:'settings:proxySaved'});}
  catch(error){
    setProxyError(errorMessage(error instanceof ApiError&&error.errorCode==='INVALID_REQUEST'?'settings:invalidProxyUrl':error));
  }
  finally{setProxySaving(false);}
 };
 const saveDefault=async(patch:Partial<Pick<AppSettings,'defaultAgentId'|'defaultApiModelConfigId'>>)=>{
  if(!settings.value||saving||localeSaving)return;
  setSaving(true);
  try{await saveSettings(patch);notify({feedback:'saved',key:'settings:defaultsSaved'});}
  catch(error){notify({error});}
  finally{setSaving(false);}
 };
 const changeLanguage=async(value:string)=>{
  if(!isAppLocale(value)||localeSaving||value===settings.value?.locale)return;
  try{await saveLocale(value);}catch(reason){notify({error:reason});}
 };
 return <section className="page settings-page">
  <PageHeader title={t('title')}/>
  {settings.error&&<ErrorNotice message={settings.error} onRetry={settings.reload}/>}
  <div className="settings-stack">
   <Panel className="settings-group"><div className="settings-group-title"><span className="settings-group-icon"><MonitorCog size={18}/></span><h2>{t('appearance')}</h2><small className={styles.hint}>{t('autoSaveHint')}</small></div>
    <SelectField fieldClassName="settings-row" labelClassName="settings-select-label" label={t('language')} value={settings.value?.locale??DEFAULT_LOCALE} disabled={!settings.value||localeSaving||saving} onChange={event=>void changeLanguage(event.target.value)}>
      {SUPPORTED_LOCALES.map(locale=><option key={locale} value={locale}>{languageNames[locale]}</option>)}
     </SelectField>
    {localeSaving&&<span role="status">{t('savingLanguage')}</span>}
    <SelectField id="settings-theme" fieldClassName="settings-row" labelClassName={"settings-select-label "+styles.readingLabel}
      label={t('theme')} disabled={importingTheme} labelAction={<UploadButton aria-label={t('importTheme')} title={t('importTheme')}
        accept=".zip,.json,application/zip,application/json" disabled={importingTheme} onChange={e=>{const file=e.currentTarget.files?.[0];if(file)void importTheme(file);}}/>}
      getDeleteConfirmation={(id,name)=>{
        if(id===builtinTheme('dark').id||id===builtinTheme('light').id)return;
        return {title:t('deleteNamedTheme',{name}),message:id===theme
          ?t('deleteThemeMessage',{name,fallback:themeOptions.find(option=>option.definition.id===fallback.id)?.names[themeLocale]??fallback.name})
          :t('deleteImportedItemMessage',{name}),onConfirm:()=>deleteInterfaceTheme(id,fallback.id)};
      }} value={theme??''} onChange={event=>chooseTheme(event.target.value)}>
      {theme&&!themeOptions.some(({definition})=>definition.id===theme)&&<option value={theme} data-swatches={['var(--canvas)','var(--selection-bg)','var(--accent)']} disabled>{theme}</option>}
      {themeOptions.map(({definition,names})=><option key={definition.id} value={definition.id} data-swatches={[definition.colors?.canvas,definition.colors?.['selection-bg'],definition.colors?.accent]}>{names[themeLocale]}</option>)}
    </SelectField>
    <ReadingStyleField catalogRevision={readingCatalogRevision}/>
    <div className="settings-row">
     <label className="settings-row-label" htmlFor="settings-mosaic-density"><strong>{t('mosaicDensity')}</strong></label>
     <div className={styles.mosaicControl} aria-busy={coverMosaicSaving}>
      <Range id="settings-mosaic-density" min={MIN_MOSAIC_DENSITY} max={MAX_MOSAIC_DENSITY} step={1} value={coverMosaicDensity}
       onChange={event=>setCoverMosaicDensity(Number(event.target.value))}
       onPointerUp={()=>void saveCoverMosaicDensity()} onPointerCancel={()=>void saveCoverMosaicDensity()}
       onKeyUp={event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key))void saveCoverMosaicDensity();}}
       onBlur={()=>void saveCoverMosaicDensity()}/>
      <output htmlFor="settings-mosaic-density" className={styles.mosaicValue}>{coverMosaicDensity}</output>
     </div>
     {!!coverMosaicError&&<div className={styles.mosaicNotice}><ErrorNotice message={coverMosaicError} onRetry={()=>void saveCoverMosaicDensity()}/></div>}
    </div>
   </Panel>
   <Panel className="settings-group"><div className="settings-group-title"><span className="settings-group-icon"><SlidersHorizontal size={18}/></span><h2>{t('defaults')}</h2><small className={styles.hint}>{t('autoSaveHint')}</small></div>
    {presets.error&&<ErrorNotice message={presets.error} onRetry={presets.reload}/>}
    {models.error&&<ErrorNotice message={models.error} onRetry={models.reload}/>}
    {!settings.value?(settings.loading?<Loading text={t('loading')}/>:null):<div className="settings-rows">
     <SelectField fieldClassName="settings-row" labelClassName="settings-select-label" label={t('defaultPreset')}
       disabled={saving||localeSaving||presets.loading||!options.length} value={defaultPreset??''}
       onChange={event=>void saveDefault({defaultAgentId:event.target.value})}>
      {!options.some(item=>item.id===defaultPreset)&&<option disabled value={defaultPreset??''}>
       {presets.loading?t('loading'):t('presets:unavailable')}
      </option>}
      {options.map(item=><option key={item.id} value={item.id}>{presetLabel(item)}</option>)}
     </SelectField>
     <SelectField fieldClassName="settings-row" labelClassName="settings-select-label" label={t('defaultModel')} disabled={saving||localeSaving} value={defaultModel??''} onChange={event=>void saveDefault({defaultApiModelConfigId:event.target.value||null})}>
      <option value="">{t('unset')}</option>{defaultModel&&!models.page?.items.some(m=>m.id===defaultModel)&&<option value={defaultModel}>{t('currentModel')}</option>}{models.page?.items.filter(supportsTextBinding).map(m=><option key={m.id} value={m.id}>{m.name} · {m.modelId}</option>)}
     </SelectField>
    </div>}
   </Panel>
   <Panel className="settings-group">
    <div className="settings-group-title"><span className="settings-group-icon"><Network size={18}/></span><h2>{t('network')}</h2></div>
    <Field width="url" error={proxyError} label={t('modelProxyUrl')}><Input type="url" value={proxyDraft??savedProxy} placeholder={t('unset')} disabled={!settings.value||proxySaving} onChange={event=>{setProxyError('');setProxyDraft(event.target.value);}}/></Field>
    <div className="settings-row settings-row-action"><Button variant="primary" loading={proxySaving} disabled={proxyDraft===null||proxyDraft.trim()===savedProxy} onClick={()=>void saveProxy()}>{t('saveProxy')}</Button></div>
   </Panel>
   <Licenses/>
  </div>
 </section>;
}
