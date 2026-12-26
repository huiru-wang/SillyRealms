import {traces} from '../client/trace.js';
import {useEffect,useRef,useState,useMemo} from 'react';
import {PanelRight} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {SidebarToggle} from '../../ui/components/ui/SidebarToggle.js';
import {Button,IconButton} from '../../ui/components/ui/Button.js';
import {ErrorNotice} from '../../ui/app/ui.js';
import {themeClass} from '../../ui/theme-contract.js';
import {useManagement} from '../controls/management/ManagementData.js';
import {SessionPanel,useSessionPanel} from './SessionPanel.js';
import styles from '../../ui/styles/Sessions.module.css';
import type {Prepared,UIChange,Selection} from '@sillyrealms/contracts/session';
import {keyOf} from '@sillyrealms/contracts/stage';
import type {SessionEvent} from '@sillyrealms/contracts/session-events';
import type {Deployment} from '@sillyrealms/contracts/deployment';
import {readLayouts,saveLayout,readStoryAfter,saveStoryAfter,readStoryRunAside,saveStoryRunAside} from './preferences.js';
import type {Surface,Feedback,UIControl,StageUpdate} from '@sillyrealms/contracts/frame';
import {ServerError,type Client} from '../transport/http.js';
import {session} from '../client/session.js';
import {mount} from './channel.js';
import {drafts} from './draft.js';
import {ModelControls} from './ModelControls.js';

function stageView({sessionId,title,runtimeConfig,effectiveAgentId,main,ui}:Prepared):StageUpdate{
  return {view:{sessionId,title,runtimeConfig,effectiveAgentId,main,ui}};
}

type Page={client:Client;deployment:Deployment;surface:Surface;sessionId:string};
export function StageHost({client,deployment,surface,sessionId}:Page){
  const {t}=useTranslation('sessions');
  const {refreshSessions,refreshModels}=useManagement();
  const panel=useSessionPanel();
  const trace=useMemo(()=>traces(client,sessionId),[client,sessionId]);
  const [rect,anchor]=useState<{x:number;y:number;width:number;height:number}|null>(null);
  const [status,label]=useState('connecting'),[ready,connected]=useState(false);
  const frame=useRef<HTMLIFrameElement>(null),write=useRef<(req:object)=>Promise<unknown>>(async()=>{});
  const [busy,setBusy]=useState(false),[errors,setErrors]=useState<Extract<Feedback,{type:'ui.instance.error'}>[]>([]);
  const [located,setLocated]=useState<Extract<Feedback,{type:'ui.located'}>>();
  const send=useRef<(msg:UIControl)=>void>(()=>{}),retry=useRef(()=>{});
  const escape=useRef(()=>{});
  function locate(key:string|null){
    const row=view?.runtimeConfig.ui.components.find(r=>keyOf(r)===key);
    const source=row&&view?.ui[row.providerId];
    panel.setHighlightKey(key);setLocated(undefined);
    send.current({type:'ui.locate',target:row&&source?{providerId:row.providerId,id:row.id,version:source.version}:null});
  }
  escape.current=()=>{if(panel.highlightKey)locate(null);else panel.close();};
  useEffect(()=>{if(!panel.open||panel.tab!=='components')locate(null);},[panel.open,panel.tab]);
  const [view,show]=useState<Prepared>(),[error,fail]=useState(''),[attempt,reopen]=useState(0),[closed,disconnect]=useState(false);
  useEffect(()=>{
    const life=new AbortController(),{signal}=life;
    const api=session(client,sessionId,signal),draft=drafts(sessionId);
    let current:Prepared|undefined,reading:AbortController|undefined,pending=false;
    const queued:SessionEvent[]=[];
    let refreshPlugins=false;
    function pluginsChanged(){
      refreshPlugins=true;
      if(current&&!pending&&!signal.aborted){refreshPlugins=false;void manage();}
    }
    const fatal=(e:Error)=>{panel.close();fail(e.message==='FRAME_PROTOCOL'?t('stage:ui.protocol'):e.message);disconnect(true);life.abort();};
    show(undefined);disconnect(false);connected(false);anchor(null);label('connecting');fail('');
    setErrors([]);setBusy(false);panel.setHighlightKey(null);
    function deliver(next:Prepared){
      if(signal.aborted)return;
      if(current?.runtimeConfig.apiModelConfigId&&next.runtimeConfig.apiModelConfigId===null)refreshModels();
      show(current=next);
      bridge.replace(stageView(next));
    }
    function apply(ui:Selection){
      if(current)deliver({...current,runtimeConfig:{...current.runtimeConfig,ui}});
    }
    async function refresh(){
      reading?.abort();
      const controller=reading=new AbortController();
      try{
        const base=await api.read(controller.signal);
        if(!controller.signal.aborted&&current)deliver({...current,...base,runtimeConfig:{...base.runtimeConfig,ui:current.runtimeConfig.ui}});
      }catch(e){if(!controller.signal.aborted&&!signal.aborted)fail((e as Error).message);}
    }
    async function manage(change?:{ui:UIChange}){
      if(!current||pending||signal.aborted)return false;
      pending=true;setBusy(true);fail('');
      try{
        if(!change){
          const next=await api.prepare();
          if(signal.aborted)return;
          setErrors(old=>old.filter(e=>next.ui[e.target.providerId]?.version===e.target.version));
          panel.setHighlightKey(null);
          bridge.send({type:'ui.locate',target:null});
          // Only entering a session restores the preference. Other windows keep their own live switch.
          deliver({...next,observationEnabled:current.observationEnabled});
        }else{
          const saved=await api.patch(change);
          if(!signal.aborted&&saved.id===sessionId)apply(saved.runtimeConfig.ui);
        }
        return true;
      }catch(e){
        if(signal.aborted)return false;
        if(change&&!(e instanceof ServerError)){
          try {apply((await api.read()).runtimeConfig.ui);}
          catch{if(!signal.aborted)fatal(Error(t('reenter')));return;}
        }
        if(!signal.aborted)fail(t('stage:ui.saveFailed'));
        return false;
      }finally{pending=false;if(!signal.aborted)setBusy(false);if(refreshPlugins)pluginsChanged();}
    }
    retry.current=()=>void manage();
    write.current=async change=>{
      if('ui' in change)return manage(change as {ui:UIChange});
      const saved=await api.patch(change);
      if('observationEnabled' in change&&current&&!signal.aborted&&saved.id===sessionId)
        show(current={...current,observationEnabled:saved.observationEnabled});
      return saved;
    };
    function event(e:SessionEvent){
      if(!current){queued.push(e);return;}
      if(e.provider==='platform'&&e.event==='session.configuration.updated'){void refresh();}
      if(e.provider==='platform'&&'threadId' in e.data){
        const finished=e.event==='run.completed'||e.event==='run.stopped'||e.event==='run.deleted';
        if(e.data.threadId==='main'){
          if(e.event==='run.created'||e.event==='run.summarized')label('generating');
          if(e.event==='run.summarizing')label('summarizing');
          if(finished){label('connected');refreshSessions();}
        }
      }
      bridge.send({type:'notification',...e});
    }
    const bridge=mount(frame.current!,deployment,client,life,{
      anchor,observing:()=>current?.observationEnabled??false,escape:()=>escape.current(),connected:()=>connected(true),
      fail:fatal,draft:draft.write,recovery:draft,
      feedback(msg){
        if(!current||signal.aborted)return;
        if(msg.type==='ui.layout.changed'){
          try{saveLayout(sessionId,msg.layout);}catch{fail(t('stage:ui.storage'));}
          return;
        }
        if(msg.type==='ui.story.expanded'){
          void api.saveExpansion(msg.key,msg.expanded).catch(()=>{
            if(!signal.aborted)fail(t('stage:ui.saveFailed'));
          });
          return;
        }
        const target=msg.target;
        if(current.ui[target.providerId]?.version!==target.version)return;
        if(msg.type==='ui.storyAfter.selected'||msg.type==='ui.storyRunAside.selected'){
          const aside=msg.type==='ui.storyRunAside.selected';
          const selected=keyOf(target);
          if(!current.ui[target.providerId]?.slots.some(s=>s.id===target.id&&s.slot===(aside?'story.run.aside':'story.after'))||
            !current.runtimeConfig.ui.components.some(c=>c.enabled&&keyOf(c)===selected))return;
          try{(aside?saveStoryRunAside:saveStoryAfter)(sessionId,selected);}catch{fail(t('stage:ui.storage'));}
          return;
        }
        if(msg.type==='ui.instance.error'){
          setErrors(old=>[...old.filter(e=>e.instance!==msg.instance),...msg.phase==='clear'?[]:[msg]]);
        }else setLocated(msg);
      }
    });
    send.current=bridge.send;
    async function enter(){
      const watch=await api.observe(trace.notify,pluginsChanged);
      void watch(event).then(()=>{throw Error('会话连接已断开，请重新读取会话。');}).catch(e=>{
        if(signal.aborted)return;
        bridge.send({type:'disconnected'});fatal(e);
      });
      const [initial,history]=await Promise.all([api.prepare({enter:true}),api.history()]);
      if(signal.aborted)return;
      show(current=initial);label(initial.main.activeRun?'generating':'connected');
      const {storyAfterExpanded,storyRunAsideExpanded}=initial;
      bridge.init({...surface,kind:'session',storyExpansion:{storyAfterExpanded,storyRunAsideExpanded},layouts:readLayouts(sessionId),storyAfterSelection:readStoryAfter(sessionId),storyRunAsideSelection:readStoryRunAside(sessionId),stage:stageView(initial),history,draft:draft.read(),recoveries:draft.recoveries()},[]);
      for(const item of queued.splice(0))event(item);
      if(refreshPlugins)pluginsChanged();
    }
    void enter().catch(e=>{if(!signal.aborted)fatal(e);});
    return ()=>life.abort();
  },[client,sessionId,trace,attempt,deployment,surface,refreshModels,refreshSessions]);
  async function patch(change:object){
    fail('');
    try{await write.current(change);return true;}catch(e){fail((e as Error).message);return false;}
  }
  const title=view?.title??'';
  return <section ref={panel.container} className={styles.detail} data-session-detail={sessionId}>
    <div className={styles.workspace} data-docked={panel.open&&!panel.overlay} inert={panel.open&&panel.overlay}>
      <header inert={panel.open&&panel.overlay} className={styles.topbar+' '+themeClass('session-toolbar')}>
        <SidebarToggle/>
        <div className={styles.identity}><h1 title={title}>{title}</h1></div>
        <div className={styles.topActions}>
          <span role="status" className={styles.status} data-connected={!!view&&!closed}>
            <i aria-hidden/>{t(closed?'connecting':status)}
          </span>
          <IconButton disabled={!view||closed||panel.saving} aria-label={t('panel')} aria-controls="session-panel"
            aria-expanded={panel.open} onClick={panel.open?panel.close:panel.show}>
            <PanelRight aria-hidden="true" strokeWidth={1.6} size={19}/>
          </IconButton>
        </div>
      </header>
      {error&&<div role="alert"><ErrorNotice message={error}/><Button onClick={()=>closed?reopen(attempt+1):fail('')}>{closed?t('reenter','重新进入'):t('common:close')}</Button></div>}
      <div className={styles.stageSlot}>
        <iframe ref={frame} key={sessionId+':'+attempt} title="会话舞台" sandbox="allow-scripts allow-same-origin" referrerPolicy="origin"/>
        {view&&ready&&<ModelControls rect={rect} session={view} patch={patch} disabled={closed}/>}
      </div>
    </div>
    {view&&!closed&&<SessionPanel busy={busy||closed} errors={errors} located={located} locate={locate} retry={instance=>instance?send.current({type:'ui.retry',instance}):retry.current()} trace={trace} panel={panel} view={view} write={change=>write.current(change)}/>}
  </section>;
}
