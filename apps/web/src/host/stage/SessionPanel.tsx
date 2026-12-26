import type {TraceClient} from '../client/trace.js';
import {ObservationPanel} from './trace/ObservationPanel.js';
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {ComponentPanel,type Management} from './ComponentPanel.js';
import {Activity,Settings2,Blocks,Regex,X} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import type {Prepared} from '@sillyrealms/contracts/session';
import {Button,IconButton} from '../../ui/components/ui/Button.js';
import {useNotify} from '../../ui/components/ui/Notifications.js';
import {Input} from '../../ui/components/ui/Field.js';
import {Range} from '../../ui/components/ui/Range.js';
import {trapTab} from '../../ui/components/ui/focus-navigation.js';
import {usePresence} from '../../ui/components/ui/usePresence.js';
import {useTabIndicator} from '../../ui/components/ui/useTabIndicator.js';
import {ErrorNotice} from '../../ui/app/ui.js';
import {useManagement} from '../controls/management/ManagementData.js';
import styles from './SessionPanel.module.css';

export function useSessionPanel(){
  const container=useRef<HTMLElement>(null);
  const [tab,select]=useState('components');
  const [highlightKey,setHighlightKey]=useState<string|null>(null);
  const [available,measure]=useState(window.innerWidth);
  const [status,setStatus]=useState<'closed'|'open'|'saving'>('closed');
  const close=useCallback(()=>setStatus(current=>current==='saving'?current:'closed'),[]);
  useLayoutEffect(()=>{
    const element=container.current!;
    const observer=new ResizeObserver(()=>measure(element.clientWidth));
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  return {
    container,available,tab,select,highlightKey,setHighlightKey,overlay:available<=760,open:status!=='closed',saving:status==='saving',
    show:()=>setStatus('open'),close,save:()=>setStatus('saving')
  };
}

type Props={
  panel:ReturnType<typeof useSessionPanel>;
  view:Prepared;
  write:(change:object)=>Promise<unknown>;
};
export function SessionPanel({panel,view,write,trace,...management}:Props&{trace:TraceClient}&Management){
  const {tab,select,highlightKey}=panel;
  const {t}=useTranslation('sessions');
  const {open,close,overlay,available,saving}=panel;
  const notify=useNotify();
  const [savingObservation,setSavingObservation]=useState(false);
  const [source,filter]=useState('');
  async function toggleObservation(observationEnabled:boolean){
    if(savingObservation)return;
    setSavingObservation(true);
    try{
      await write({observationEnabled});
      if(!observationEnabled)filter('');
    }catch(error){
      if(!(error instanceof Error&&error.name==='AbortError'))notify({error:'stage:ui.saveFailed'});
    }finally{setSavingObservation(false);}
  }
  const [preferred,resize]=useState(380);
  const [dragging,drag]=useState(false);
  const tabs=useTabIndicator(tab);
  const max=Math.max(0,Math.min(800,available-(overlay?48:360))),min=Math.min(300,max);
  const bounded=(n:number)=>Math.min(max,Math.max(min,Math.round(n)));
  const width=bounded(preferred);
  const start=useRef({x:0,width:0});
  const items=[{id:'components',label:t('stage:ui.components'),Icon:Blocks},{id:'rules',label:t('stage:ui.rules'),Icon:Regex},{id:'settings',label:t('common:settings'),Icon:Settings2},{id:'observations',label:t('observations'),Icon:Activity}];

  const drawer=useRef<HTMLElement>(null);
  const visible=usePresence(drawer,open?true:null);
  useEffect(()=>{
    if(!open)return;
    function key(event:KeyboardEvent){
      if(overlay&&drawer.current&&!drawer.current.closest('[inert]'))trapTab(event,drawer.current);
      if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&!document.querySelector('dialog[open]')){
        if(highlightKey)management.locate(null);else close();
      }
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[open,overlay,close,highlightKey,management]);

  return <>
    {overlay&&<button inert={!open} type="button" tabIndex={-1} className={styles.shade} aria-hidden="true" onClick={close}/>}
    <aside ref={drawer} id="session-panel" aria-label={t('panel')} role={overlay?'dialog':'complementary'} aria-modal={overlay&&open||undefined}
      className={styles.panel} data-open={open} data-overlay={overlay} data-dragging={dragging}
      style={{'--session-panel-width':width+'px'} as CSSProperties} inert={!open}>
      <header className={styles.header}>
        <nav role="tablist" aria-label={t('panel')} ref={tabs} onKeyDown={event=>{
          const {key}=event;
          if(!['ArrowLeft','ArrowRight','Home','End'].includes(key))return;
          event.preventDefault();
          const current=items.findIndex(item=>item.id===tab);
          const step=key==='ArrowLeft'?-1:1;
          const index=key==='Home'?0:key==='End'?items.length-1:(current+step+items.length)%items.length;
          select(items[index]!.id);
          event.currentTarget.querySelectorAll('button')[index]?.focus();
        }}>
          {items.map(({id,label,Icon})=><Button key={id} id={'tab-'+id} role="tab" variant="tab"
            aria-controls={'panel-'+id} aria-selected={tab===id} aria-current={tab===id?'page':undefined}
            tabIndex={tab===id?0:-1} onClick={()=>select(id)} icon={<Icon size={16}/>}>{label}</Button>)}
        </nav>
        <IconButton aria-label={t('closePanel')} disabled={saving} onClick={close}><X size={18}/></IconButton>
      </header>
      {visible&&(tab==='components'||tab==='rules')&&<ComponentPanel {...management} view={view} write={write} panel={panel}/>}
      <div hidden={tab!=='settings'} id="panel-settings" role="tabpanel" aria-labelledby="tab-settings" className={styles.settings+' sr-tab-panel'}>
        {visible&&<Configuration panel={panel} view={view} write={write}/>}
      </div>
      <div hidden={tab!=='observations'} id="panel-observations" role="tabpanel" aria-labelledby="tab-observations" className={styles.settings+' sr-tab-panel'}>
        {open&&tab==='observations'&&<ObservationPanel trace={trace} enabled={view.observationEnabled} source={source} filter={filter}
          saving={savingObservation} toggle={toggleObservation}/>}
      </div>
      <div role="separator" aria-controls="session-panel" aria-orientation="vertical" aria-label={t('panelWidth')}
        aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0} className={styles.handle}
        onPointerDown={event=>{
          if(event.button!==0)return;
          start.current={x:event.clientX,width};
          event.currentTarget.setPointerCapture(event.pointerId);
          drag(true);
        }}
        onPointerMove={event=>{
          if(event.currentTarget.hasPointerCapture(event.pointerId))resize(bounded(start.current.width+start.current.x-event.clientX));
        }}
        onLostPointerCapture={()=>drag(false)}
        onKeyDown={event=>{
          const sizes:Record<string,number>={Home:min,End:max,ArrowLeft:width+8,ArrowRight:width-8};
          if(event.key in sizes){event.preventDefault();resize(bounded(sizes[event.key]!));}
        }}/>
    </aside>
  </>;
}

function Configuration({view,write,panel}:Props){
  const {saving,close}=panel;
  const {t}=useTranslation('sessions');
  const {refreshSessions}=useManagement();
  const notify=useNotify();
  const [error,fail]=useState('');
  const [title,rename]=useState<string>(),[font,setFont]=useState<number>();
  const size=font??view.runtimeConfig.fontSize;
  async function submit(){
    if(saving)return;
    panel.save();fail('');
    try{
      if(size!==view.runtimeConfig.fontSize)await write({fontSize:size});
      if(title!==undefined&&title.trim()!==(view.title??'')){
        await write({title:title.trim()||null});
        refreshSessions();
      }
      setFont(undefined);
      rename(undefined);
      notify({feedback:'saved',key:'sessions:settingsSaved'});
    }catch(e){
      fail((e as Error).message);
    }finally{panel.show();}
  }
  return <form className={styles.form} onSubmit={event=>{event.preventDefault();void submit();}}>
    <div className={styles.body}>
      <div className="host-session-settings">
        <fieldset className="host-settings-fields" disabled={saving}>
          <legend>{t('groupGeneral')}</legend>
          <label>{t('title')}<Input value={title??view.title??''} onChange={event=>rename(event.target.value)} maxLength={120}/></label>
        </fieldset>
        <fieldset className="host-settings-fields" disabled={saving}>
          <legend>{t('groupReading')}</legend>
          <div className="host-reading-settings">
            <label id="host-reading-title" htmlFor="host-reading-font-size">{t('fontSize')}</label>
            <Range id="host-reading-font-size" aria-labelledby="host-reading-title" disabled={saving} min={13} max={21} step={1}
              value={size} onChange={event=>setFont(Number(event.target.value))} aria-valuetext={size+' '+t('pixels')}/>
            <span className="host-reading-preview" style={{fontSize:size+'px'}}>{t('fontPreview')}</span>
          </div>
        </fieldset>
        {error&&<ErrorNotice message={error}/>}
      </div>
    </div>
    <footer className={styles.actions}>
      <Button variant="secondary" disabled={saving} onClick={close}>{t('common:cancel')}</Button>
      <Button type="submit" variant="primary" disabled={saving}>{t(saving?'saving':'saveSettings')}</Button>
    </footer>
  </form>;
}
