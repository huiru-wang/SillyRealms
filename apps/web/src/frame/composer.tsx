import {layoutMotion,usePresence} from '../ui/components/ui/usePresence.js';
import {TurnDialog} from './copy-dialog.js';
import {useTranslation} from 'react-i18next';
import type {EditorView} from '@codemirror/view';
import {themeClass} from '../ui/theme-contract.js';
import {ComposerEditor,chooseCommand} from './ComposerEditor.js';
import {ComposerVoiceMeter} from './ComposerVoiceMeter.js';
import styles from '../ui/styles/Sessions.module.css';
import {useCallback,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {ArrowRight,Mic,Square} from 'lucide-react';
import {useLive} from '@sillyrealms/sdk/runtime';
import {stageErrorMessage} from '../ui/i18n/stage-error.js';
import {dispatchCommand,label,isCommandDraft,parseCommand,resolveCommand,systemCommands,type Command,type PanelId} from './commands.js';
import {SessionInfoPanel} from './SessionInfoPanel.js';
import type {State} from './state.js';

function chipStyle(color?:string){
  if(!color||!/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(color))return {};
  const hex=color.length===4?color.slice(1).replace(/./g,'$&$&'):color.slice(1);
  const luminance=[.2126,.7152,.0722].reduce((sum,k,i)=>{
    const c=parseInt(hex.slice(2*i,2*i+2),16)/255;
    return sum+k*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  },0);
  return {style:{backgroundColor:color,color:luminance>.179?'#000':'#fff'}};
}
function ComposerTools({expanded,children}:{expanded:boolean;children:ReactNode}){
  const {t}=useTranslation('stage');
  const container=useRef<HTMLDivElement>(null),row=useRef<HTMLDivElement>(null);
  const [overflow,fold]=useState(false),[open,show]=useState(false);
  useLayoutEffect(()=>{
    const el=container.current!,items=row.current!;
    if(!expanded){show(false);return;}
    const measure=()=>{
      const tooWide=items.offsetWidth>el.clientWidth;
      fold(tooWide);
      if(!tooWide)show(false);
    };
    const resize=new ResizeObserver(measure);
    resize.observe(el);resize.observe(items);measure();
    return ()=>resize.disconnect();
  },[expanded]);
  const folded=overflow&&!open;
  return <div ref={container} className={styles.toolArea} hidden={!expanded} inert={!expanded}
    onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();show(false);}}}>
    {overflow&&<button type="button" data-tools-toggle aria-expanded={open} onClick={()=>show(!open)}>{t('ui.composer_button')} {open?'▴':'▾'}</button>}
    <div className={styles.toolTray} data-folded={folded} inert={folded}>
      <div ref={row} className={styles.composerButtons}>{children}</div>
    </div>
  </div>;
}
export function Composer({state,children}:{state:State;children:ReactNode}){
  const {runtime:r,changes}=state;
  const draft=useSyncExternalStore(changes,r.draft),extensions=useSyncExternalStore(changes,state.commands);
  const prediction=useSyncExternalStore(changes,state.prediction);
  const {status,view}=useLive(),active=r.history().activeRunId;
  const {t,i18n}=useTranslation();
  const commands=useMemo(()=>[...systemCommands(id=>t('sessions:'+id)),...extensions],[extensions,t]);
  const [panel,display]=useState<PanelId>();
  const [recovered,previewRecovery]=useState('');
  const [expanded,expand]=useState(true),[dismissed,dismiss]=useState(false),[preview,show]=useState(false);
  const anchor=useRef<HTMLSpanElement>(null),overlay=useRef<HTMLDivElement>(null),editor=useRef<EditorView>(null),level=useRef(0);
  const closePanel=useCallback(()=>display(undefined),[]);
  const voice=useRef<AbortController|null>(null);
  const [gesture,setGesture]=useState<'listening'|'armed'|'finishing'>('listening');
  const press=useRef(0),releaseSend=useRef(false),[spoken,commitSpeech]=useState<number>();
  useLayoutEffect(()=>{
    if(spoken===undefined)return;
    commitSpeech(undefined);
    if(r.draft().revision===spoken)void send();
  },[spoken]);

  const {busy:submitting,recoveries}=useSyncExternalStore(changes,state.submit.read);
  const recovery=recoveries.at(-1);
  const [recording,record]=useState(0),[error,warn]=useState('');
  const [index,select]=useState(0);
  const [saved,remember]=useState<{revision:number;args:string;selection?:{anchor:number;head:number}|undefined}>();
  const [token,bind]=useState<string>();
  const text=draft.text,suffix=saved?.revision===draft.revision?saved.args:'';
  const parsed=parseCommand(text,commands,r.locale,suffix);
  const bound=token&&text.startsWith(token+' ')?token:undefined;
  const cmd=resolveCommand(parsed.matches,parsed.query,bound);
  const chosen=bound&&cmd?.group!=='system'?cmd:undefined;
  const query=parsed.query.toLocaleLowerCase(r.locale);
  const groups=['system','plugin','world'] as const;
  const matches=useMemo(()=>isCommandDraft(text)?groups.flatMap(group=>{
    const rows=commands.filter(c=>c.group===group&&
      [c.item.id,c.ownerId,label(c.item.title,r.locale)].some(key=>key.toLocaleLowerCase(r.locale).includes(query)));
    return group==='system'?rows:rows.sort((a,b)=>label(a.item.title,r.locale).localeCompare(label(b.item.title,r.locale),r.locale)||a.item.id.localeCompare(b.item.id));
  }):[],[commands,text,query,r.locale]);
  const open=expanded&&!dismissed&&isCommandDraft(text)&&!bound&&!(cmd&&parsed.editingArgs);
  const menu=useRef<HTMLDivElement>(null);
  const visibleCommands=usePresence(menu,open?matches:null);
  const previewRef=useRef<HTMLDivElement>(null);
  const height=useRef(0);
  const hint=expanded&&!panel&&!recording&&!text&&status==='idle'?prediction:undefined;
  const previewText=usePresence(previewRef,preview&&hint?hint:null);
  useLayoutEffect(()=>state.error(warn),[state]);
  useLayoutEffect(()=>{if(submitting)warn('');},[submitting]);
  useLayoutEffect(()=>{
    const element=overlay.current!,stage=element.closest<HTMLElement>('.stage-main')!;
    // Follow the reading column as docked sidebars resize. Overlay drawers leave its bounds intact.
    const reading=stage.querySelector<HTMLElement>('.world-body > .world-reading > .stage-reading > .stage-column-bounds')!;
    let last='';
    const measure=()=>{
      const node=anchor.current;
      const box=node?.getBoundingClientRect();
      const rect=box&&node?.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))?
        {x:box.x,y:box.y,width:box.width,height:box.height}:null;
      const key=JSON.stringify(rect);
      if(key!==last){state.anchor(rect);last=key;}
      height.current=element.offsetHeight;
      stage.style.setProperty('--sr-composer-inset',height.current+'px');
    };
    const align=()=>{
      const {left,width}=reading.getBoundingClientRect();
      const start=left-stage.getBoundingClientRect().left;
      element.style.setProperty('--reading-start',start+'px');
      element.style.setProperty('--reading-width',width+'px');
      measure();
    };
    // Animate only an explicit fold. Typing, streaming and initial restore stay immediate.
    const from=height.current,to=element.offsetHeight;
    const motion=from&&from!==to&&!matchMedia('(prefers-reduced-motion: reduce)').matches?
      element.animate([{height:from+'px'},{height:to+'px'}],layoutMotion(element)):null;
    const resize=new ResizeObserver(align);
    resize.observe(stage);resize.observe(element);resize.observe(reading);
    stage.querySelectorAll('.world-rail').forEach(rail=>resize.observe(rail));
    align();
    const clock=setInterval(measure,200);
    return ()=>{clearInterval(clock);resize.disconnect();motion?.cancel();state.anchor(null);};
  },[state,expanded]);
  useLayoutEffect(()=>()=>voice.current?.abort(),[]);
  function edit(value:string){display(undefined);r.edit(value);warn('');select(0);dismiss(false);}
  function openPicker(){
    const view=editor.current;
    if(!view||view.composing)return;
    cancelVoice();display(undefined);show(false);
    const selection=isCommandDraft(text)?saved?.selection:view.state.selection.main;
    const args=isCommandDraft(text)?parsed.args:text;
    const to=view.state.doc.length-args.replace(/\r\n?/g,'\n').length;
    view.dispatch({changes:{from:0,to,insert:args.startsWith('/')?'/ ':'/'},selection:{anchor:1},userEvent:'input'});
    remember({revision:r.draft().revision,args,selection});
    select(0);dismiss(false);bind(undefined);view.focus();
  }
  useLayoutEffect(()=>{
    if(!open||!menu.current||!editor.current)return;
    const node=menu.current,field=editor.current.dom;
    const measure=()=>node.style.setProperty('--command-room',Math.max(0,field.getBoundingClientRect().top-(visualViewport?.offsetTop??0)-12)+'px');
    const resize=new ResizeObserver(measure);
    resize.observe(field.parentElement!);visualViewport?.addEventListener('resize',measure);visualViewport?.addEventListener('scroll',measure);measure();
    return ()=>{resize.disconnect();visualViewport?.removeEventListener('resize',measure);visualViewport?.removeEventListener('scroll',measure);};
  },[open]);
  function choose(command:Command){
    const field=editor.current;
    if(!field||field.composing||voice.current||r.draft().revision!==draft.revision)return;
    if(command.item.disabledReason)return warn(label(command.item.disabledReason,r.locale));
    if(command.group==='system'){
      if(parsed.args.slice(0,parsed.args.length-suffix.length).trim()){
        dismiss(true);warn(t('sessions:noArguments'));return;
      }
      const end=suffix.replace(/\r\n?/g,'\n').length;
      const selection=suffix&&saved?.selection||{anchor:end,head:end};
      field.dispatch({changes:{from:0,to:field.state.doc.length-end},selection,scrollIntoView:true});
      remember(undefined);bind(undefined);warn('');show(false);display(command.item.id);
    }else chooseCommand(field,{key:'/'+command.item.id},parsed.args);
    dismiss(true);
  }
  useLayoutEffect(()=>{
    if(!recording||!press.current)return;
    const timer=setTimeout(()=>{if(press.current)setGesture('armed');},2000);
    return ()=>clearTimeout(timer);
  },[recording]);
  function finishVoice(send:boolean){
    press.current=0;releaseSend.current=send;setGesture('finishing');
    void r.invoke('platform','voice.stop',{}).catch(r.report);
  }
  function cancelVoice(){press.current=0;releaseSend.current=false;voice.current?.abort();record(0);voice.current=null;}
  async function dictate(){
    if(voice.current)return finishVoice(false);
    setGesture('listening');level.current=0;
    let recognized=false;
    const controller=voice.current=new AbortController();
    const range=editor.current!.state.selection.main,start=range.from,end=range.to;
    let revision=draft.revision;
    record(Date.now());
    try{
      await r.invoke('platform','voice',{locale:r.locale},{signal:controller.signal,progress:(_,data)=>{
        if(controller.signal.aborted||r.draft().revision!==revision)return cancelVoice();
        const v=data as {phase:string;text:string;level?:number};if(v.phase==='level')level.current=v.level??0;
        if(v.phase==='result'){
          recognized=!!v.text.trim();
          edit(recognized?text.slice(0,start)+v.text+text.slice(end):text);revision=r.draft().revision;
        }
      }});
      if(releaseSend.current&&recognized&&!controller.signal.aborted)commitSpeech(revision);
    }catch(e){if(!controller.signal.aborted)r.report(e);}
    finally{if(voice.current===controller)cancelVoice();}
  }
  async function send(){
    if(cmd?.group==='system')return choose(cmd);
    if(submitting||!text.trim()||editor.current?.composing||status==='unknown')return;
    if(isCommandDraft(text)&&!cmd)return warn(t('sessions:commandUnavailable'));
    if(cmd?.item.disabledReason)return warn(label(cmd.item.disabledReason,r.locale));
    if(!cmd&&(!view?.effectiveAgentId||!view.runtimeConfig.apiModelConfigId))return warn('请先选择可用的会话预设和模型');
    const clear=()=>{if(r.draft().revision===draft.revision)edit('');};
    warn('');cancelVoice();
    if(cmd){
      if(r.draft().revision!==draft.revision)return;
      if(!dispatchCommand(cmd,parsed.args,r.report))return warn(t('sessions:commandUnavailable'));
      clear();
      return;
    }
    if(status==='idle'){
      await state.submit.exclusive(()=>state.submit.run(text.startsWith('//')?text.slice(1):text,clear));
    }
  }
  const stop=()=>r.invoke('platform','stop',{runId:active}).catch(r.report);
  const available=!!text.trim()&&!submitting&&status==='idle';
  const toggle=<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="2.5" y="4.5" width="19" height="15" rx="3"/>
    <path d={expanded?'M6.5 15.5h5':'M12.5 8.5h5'} strokeLinecap="round"/></svg>;
  function key(event:KeyboardEvent){
    if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){void send();return true;}
    if(!open&&isCommandDraft(text)&&!chosen&&event.key==='ArrowDown'){dismiss(false);return true;}
    if(open){
      if(event.key==='Escape'){dismiss(true);return true;}
      if(matches.length&&(event.key==='ArrowDown'||event.key==='ArrowUp')){
        const next=(index+(event.key==='ArrowUp'?-1:1)+matches.length)%matches.length;
        select(next);document.getElementById('cmd-'+next)?.scrollIntoView({block:'nearest'});return true;
      }
      if((event.key==='Tab'||event.key==='Enter')&&matches[index]){
        choose(matches[index]);return true;
      }
    }
    return false;
  }
  return <div ref={overlay} className="frame-composer" data-sr-composer-surface data-collapsed={!expanded||undefined}>
    {error&&<div role="alert" className="sr-error">{stageErrorMessage(error,k=>t(k),k=>i18n.exists(k))}<button onClick={()=>warn('')}>×</button></div>}
    {recovered&&<TurnDialog panel={{kind:'recovery',text:recovered}} close={()=>previewRecovery('')}/>}
    {recovery&&<div className="sr-recovery" role="status">
      <span>{t(recovery.uncertain?'stage:turn.uncertain':'stage:turn.saved')}</span>
      <button type="button" onClick={()=>{
        if(state.submit.restore(recovery))expand(true);
        else previewRecovery(recovery.text);
      }}>{t('stage:turn.retrieve')}</button>
      <button type="button" aria-label={t('stage:turn.dismiss')} onClick={()=>void state.submit.clear(recovery)}>×</button>
    </div>}
    {!!recording&&<ComposerVoiceMeter started={recording} amplitude={level} hint={gesture}/>}
    <ComposerTools expanded={expanded}>{children}</ComposerTools>
    <div className={styles.composerAnchor}>
    {expanded&&view&&<SessionInfoPanel key={view.sessionId} runtime={r} sessionId={view.sessionId}
      kind={open?undefined:panel} close={closePanel}/>}
    <div data-prediction={hint?(hint.length>100?'long':'short'):undefined} className={expanded?styles.composer+' '+themeClass('composer'):undefined}>
      {hint&&hint.length>100&&<button className={styles.predictionMore} onClick={()=>show(true)}>{t('sessions:predictionTitle')}</button>}
      {previewText&&<div ref={previewRef} aria-hidden={!preview||!hint} inert={!preview||!hint} className={styles.predictionPanel} role="dialog" aria-label={t('sessions:predictionTitle')}>
        <p>{previewText}</p><div><button onClick={()=>show(false)}>{t('common:cancel')}</button>
        <button onClick={()=>{edit(previewText);show(false);}}>{t('sessions:usePrediction')}</button></div></div>}
      <ComposerEditor editor={editor} hidden={!expanded} text={text}
        selected={chosen?{key:'/'+chosen.item.id}:undefined}
        chip={chosen?{...chipStyle(chosen.item.color),id:'sr-chosen-command',title:label(chosen.item.title,r.locale)}:null}
        hint={chosen?label(chosen.item.placeholder,r.locale):hint||t('sessions:replyPlaceholder')}
        attributes={{'aria-label':t('sessions:enterMessage'),'aria-multiline':'true',...open&&{'aria-controls':'commands','aria-expanded':'true',...matches[index]&&{'aria-activedescendant':'cmd-'+index}}}}
        getPrediction={()=>hint??null} onEdit={(value,entry)=>{
          cancelVoice();edit(value);bind(entry?.key);
          const args=!chosen&&value==='/'+text?text:suffix;
          if(!entry&&args&&isCommandDraft(value)&&value.endsWith(args))remember({revision:r.draft().revision,args,selection:saved?.selection});
        }} onKey={key}/>
      {!expanded?<button className={styles.expand} data-composer-expand aria-label={t('sessions:expandComposer')} aria-expanded={false}
        onClick={()=>expand(true)}>{toggle}</button>:<>
        {visibleCommands&&<div ref={menu} aria-hidden={!open} inert={!open} className={styles.commandMenu+' '+themeClass('command-menu')} id="commands" role="listbox" aria-label={t('sessions:commands')}>
          {!visibleCommands.length&&<span>{t('sessions:commandUnavailable')}</span>}
          {groups.map(group=>{
            const rows=visibleCommands.filter(c=>c.group===group);
            return rows.length>0&&<div key={group} role="group" aria-label={t('sessions:commandGroup.'+group)}>
              <strong>{t('sessions:commandGroup.'+group)}</strong>
              {rows.map(entry=>{
                const i=visibleCommands.indexOf(entry),{item}=entry,title=label(item.title,r.locale);
                return <button type="button" key={group+':'+item.id} role="option" className={themeClass('command-option')} id={'cmd-'+i}
                  aria-selected={i===index} aria-disabled={!!item.disabledReason} onMouseDown={e=>e.preventDefault()}
                  onPointerMove={()=>select(i)} onClick={()=>choose(entry)}>
                  <span>{title}</span>
                  {rows.some(c=>c!==entry&&label(c.item.title,r.locale)===title)&&<small>{entry.ownerId}</small>}
                  {(item.disabledReason||item.description)&&<small>{label(item.disabledReason??item.description,r.locale)}</small>}
                </button>;
              })}
            </div>;
          })}
        </div>}
        <button className={styles.collapse} aria-expanded aria-label={t('sessions:collapseComposer')} onClick={()=>{display(undefined);expand(false);}}>{toggle}</button>
        <button className={styles.commandBadge} aria-haspopup="listbox" aria-expanded={open} data-command-count={commands.length} aria-label={t('sessions:commands')}
          onClick={openPicker}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m14 8-4 8" strokeLinecap="round"/></svg>
        </button>
        <span className={styles.modelAnchor} ref={anchor} aria-hidden/>
        <span className={styles.voiceAnchor}><button type="button" className={styles.voiceTrigger+' sr-stage-mic'}
          disabled={status!=='idle'||submitting}
          onPointerDown={e=>{
            if(!e.isPrimary||e.button!==0)return;
            e.currentTarget.setPointerCapture(e.pointerId);
            if(!voice.current)press.current=Date.now();
            void dictate();
          }}
          onPointerUp={e=>{
            if(!e.isPrimary||!press.current)return;
            if(Date.now()-press.current>=2000)finishVoice(true);
            press.current=0;
          }} onPointerCancel={cancelVoice} onContextMenu={e=>e.preventDefault()}
          onClick={e=>{if(e.detail===0)void dictate();}} title={t('sessions:voiceGesture')} aria-pressed={!!recording}
          aria-label={t(recording?'sessions:voiceStop':'sessions:voiceStart')}>{recording?<Square size={16}/>:<Mic size={18}/>}</button></span>
        <button className={styles.send} aria-label={t(active?'sessions:stopGeneration':'sessions:sendMessage')}
          disabled={!active&&(!available||!!recording)} onClick={()=>void(active?stop():send())}>
          {active?<Square size={16}/>:<ArrowRight size={19}/>}</button>
      </>}
    </div>
    </div>
  </div>;
}
