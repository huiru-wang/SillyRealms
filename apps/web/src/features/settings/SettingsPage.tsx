import {ApiError} from '../../api';
import {ReadingStyleField} from './ReadingStyleField';
import {useNotify} from '../../components/ui/Notifications';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Network,MonitorCog,SlidersHorizontal} from 'lucide-react';
import {Field,Input,Panel} from '../../components/ui/Field';
import {builtinTheme} from '../../styles/theme';
import {deleteInterfaceTheme,importInterfaceTheme} from '../../styles/load-themes';
import {Button,UploadButton} from '../../components/ui/Button';
import {SelectField} from '../../components/ui/SelectField';
import {Range} from '../../components/ui/Range';
import {PageHeader} from '../../components/ui/PageHeader';
import {currentLocale} from '../../i18n/instance.ts';
import {useTheme} from '../../hooks/useTheme';
import {ErrorNotice,Loading} from '../../app/ui';
import {useManagement} from '../../app/ManagementData';
import {usePagedResource} from '../../data';
import {supportsTextBinding, type ModelConfig} from '../models/types';
import {MIN_MOSAIC_DENSITY,MAX_MOSAIC_DENSITY} from '../worlds/cover-mosaic';
import styles from './SettingsPage.module.css';
import {DEFAULT_LOCALE,SUPPORTED_LOCALES,isAppLocale,languageNames} from '@sillyrealms/sdk/locale';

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
     notify({key:includesReadingStyle?'settings:themeAndReadingStyleImported':'settings:themeImported'});
   }
   catch(error){notify({error});}
   finally{setImportingTheme(false);}
 }
 const {settings,saveSettings,saveLocale,localeSaving,modelsRevision,
  coverMosaicDensity,setCoverMosaicDensity,saveCoverMosaicDensity,coverMosaicSaving,coverMosaicError}=useManagement();
 const models=usePagedResource<ModelConfig>('v1/api-model-configs?limit=100',modelsRevision,true);
 const defaultModel=settings.value?.item.defaultApiModelConfigId;
 const [saving,setSaving]=useState(false);
 const [proxyDraft,setProxyDraft]=useState<string|null>(null);
 const [proxySaving,setProxySaving]=useState(false);
 const savedProxy=settings.value?.item.proxyUrl??'';
 const saveProxy=async()=>{
  if(proxyDraft===null||proxySaving)return;
  setProxySaving(true);
  try{await saveSettings({proxyUrl:proxyDraft.trim()||null});setProxyDraft(null);notify({key:'settings:proxySaved'});}
  catch(error){notify({error:error instanceof ApiError&&error.errorCode==='INVALID_REQUEST'?'settings:invalidProxyUrl':error});}
  finally{setProxySaving(false);}
 };
 const changeDefaultModel=async(value:string)=>{
  const defaultApiModelConfigId=value||null;
  if(!settings.value||saving||defaultApiModelConfigId===defaultModel)return;
  setSaving(true);
  try{await saveSettings({defaultApiModelConfigId});notify({key:'settings:defaultsSaved'});}
  catch(error){notify({error});}
  finally{setSaving(false);}
 };
 const changeLanguage=async(value:string)=>{
  if(!isAppLocale(value)||localeSaving||value===settings.value?.item.locale)return;
  try{await saveLocale(value);}catch(reason){notify({error:reason});}
 };
 return <section className="page settings-page">
  <PageHeader title={t('title')}/>
  {settings.error&&<ErrorNotice message={settings.error} onRetry={settings.reload}/>}
  <div className="settings-stack">
   <Panel className="settings-group"><div className="settings-group-title"><span className="settings-group-icon"><MonitorCog size={18}/></span><h2>{t('appearance')}</h2></div>
    <SelectField fieldClassName="settings-row" labelClassName="settings-select-label" label={t('language')} value={settings.value?.item.locale??DEFAULT_LOCALE} disabled={!settings.value||localeSaving||saving} onChange={event=>void changeLanguage(event.target.value)}>
      {SUPPORTED_LOCALES.map(locale=><option key={locale} value={locale}>{languageNames[locale]}</option>)}
     </SelectField>
    {localeSaving&&<span role="status">{t('savingLanguage')}</span>}
    <SelectField id="settings-theme" fieldClassName="settings-row" labelClassName={"settings-select-label "+styles.readingLabel}
      label={t('theme')} disabled={importingTheme} labelAction={<UploadButton aria-label={t('importTheme')} title={t('importTheme')}
        accept=".zip,.json,application/zip,application/json" disabled={importingTheme} onChange={e=>{const file=e.currentTarget.files?.[0];if(file)void importTheme(file);}}/>}
      getDeleteConfirmation={(id,name)=>{
        if(id===builtinTheme('dark').id||id===builtinTheme('light').id)return;
        return {title:t('deleteNamedTheme',{name}),message:id===theme
          ?t('deleteThemeMessage',{name,fallback:themeOptions.find(option=>option.definition===fallback)?.names[themeLocale]??fallback.name})
          :t('deleteImportedItemMessage',{name}),onConfirm:()=>deleteInterfaceTheme(id)};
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
   <Panel className="settings-group"><div className="settings-group-title"><span className="settings-group-icon"><SlidersHorizontal size={18}/></span><h2>{t('defaults')}</h2></div>
    {models.error&&<ErrorNotice message={models.error} onRetry={models.reload}/>}
    {!settings.value?(settings.loading?<Loading text={t('loading')}/>:null):<div className="settings-rows">
     <SelectField fieldClassName="settings-row" labelClassName="settings-select-label" label={t('defaultModel')} disabled={saving||localeSaving} value={defaultModel??''} onChange={event=>void changeDefaultModel(event.target.value)}>
      <option value="">{t('unset')}</option>{defaultModel&&!models.page?.items.some(m=>m.id===defaultModel)&&<option value={defaultModel}>{t('currentModel')}</option>}{models.page?.items.filter(supportsTextBinding).map(m=><option key={m.id} value={m.id}>{m.name} · {m.modelId}</option>)}
     </SelectField>
    </div>}
   </Panel>
   <Panel className="settings-group">
    <div className="settings-group-title"><span className="settings-group-icon"><Network size={18}/></span><h2>{t('network')}</h2></div>
    <Field label={t('modelProxyUrl')}><Input type="url" value={proxyDraft??savedProxy} placeholder="http://127.0.0.1:7897" disabled={!settings.value||proxySaving} onChange={event=>setProxyDraft(event.target.value)}/></Field>
    <div className="settings-row settings-row-action"><Button variant="primary" loading={proxySaving} disabled={proxyDraft===null||proxyDraft.trim()===savedProxy} onClick={()=>void saveProxy()}>{t('saveProxy')}</Button></div>
   </Panel>
  </div>
 </section>;
}
