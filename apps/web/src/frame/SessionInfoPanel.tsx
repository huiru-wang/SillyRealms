import {useLayoutEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {RefreshCw,X} from 'lucide-react';
import type {Runtime} from '@sillyrealms/sdk/runtime';
import type {ThreadUsage} from '@sillyrealms/contracts/session-events';
import {formatNumber,formatPercent,ratio} from '../ui/i18n/format.js';
import styles from '../ui/styles/Sessions.module.css';
import type {PanelId} from './commands.js';
import {usageStats,useSessionUsage,type Snapshot} from './session-usage.js';

const segmentLabels={input:'input','cache-read':'cacheRead','cache-write':'cacheWrite',output:'output'};
function Legend({usage}:{usage:ThreadUsage|undefined}){
  const {t}=useTranslation('sessions');
  const writes=[usage,usage?.latestRunUsage,usage?.latestContext].some(row=>row?.cacheWriteTokens);
  return <ul className={styles.infoLegend}>
    {Object.entries(segmentLabels).map(([key,label])=>key==='cache-write'&&!writes?null:
      <li key={key}><i aria-hidden data-segment={key}/>{t(label)}</li>)}
  </ul>;
}

function UsageRow({title,usage,cumulative=false,empty=false}:{
  title:string;usage:Snapshot;cumulative?:boolean;empty?:boolean;
}){
  const {t}=useTranslation('sessions');
  const {hit,total,parts,partial}=usageStats(usage,cumulative);
  const cache=t('cacheHit',{rate:formatPercent(hit)});
  const description=parts.length&&usage?t('usageDescription',{scope:title,input:formatNumber(usage.inputTokens!),
    output:formatNumber(usage.outputTokens!),read:formatNumber(usage.cacheReadTokens!),write:formatNumber(usage.cacheWriteTokens!)}):'';
  return <section aria-label={title} className={styles.infoRow}>
    <div className={styles.infoHeading}>
      <span><strong>{title}</strong><span>{cache}</span>{partial&&<small>{t('partialUsage')}</small>}</span>
      <span>{empty?t('noRunUsage'):total!=null?<><b>{formatNumber(total)}</b> Tokens</>:'—'}</span>
    </div>
    {total&&parts.length?<div className={styles.infoBar} role="img" aria-label={description+cache+' · '+formatNumber(total)+' Tokens'}>
      {parts.map(({key,value})=><span key={key} data-segment={key} style={{width:value/total*100+'%'}}/>)}
    </div>:<div className={styles.infoBar} aria-hidden/>}
  </section>;
}

function Status({sessionId,usage}:{sessionId:string;usage:ThreadUsage|undefined}){
  const {t}=useTranslation('sessions');
  const snapshot=usage?.latestContext,failure=usage?.budgetFailure;
  const fraction=ratio(snapshot?.inputTokens,snapshot?.maxContextTokens);
  const progress=fraction==null?null:Math.min(1,Math.max(0,fraction));
  const value=snapshot&&fraction!=null?formatNumber(snapshot.inputTokens!)+' / '+formatNumber(snapshot.maxContextTokens)
    +' ('+formatPercent(fraction)+')':usage&&!snapshot?t('noRequest'):'—';
  return <>
    <dl className={styles.infoIds}>
      <dt>{t('sessionId')}</dt><dd>{sessionId}</dd>
      <dt>{t('threadId')}</dt><dd>main</dd>
    </dl>
    <section className={styles.infoRow}>
      <div className={styles.infoHeading}><strong>{t('contextWindow')}</strong><span>{value}</span></div>
      {progress==null?<div className={styles.infoBar} aria-hidden/>:
        <div className={styles.infoBar} role="progressbar" aria-label={t('contextWindow')} aria-valuetext={value}
          aria-valuenow={progress*100}><span style={{width:progress*100+'%'}}/></div>}
    </section>
    {failure&&<div className={styles.infoNote} role="status">
      {t('budgetFailure',{estimate:formatNumber(failure.estimatedInput),limit:formatNumber(failure.inputLimit)})}
      {' · '}{t('budgetPhase_'+failure.phase,{excess:formatNumber(failure.excessTokens)})}
      {' · '}{t('budgetReason_'+failure.kind)}
      {failure.nodes.map((node,i)=><span key={i}> · {node.name} {formatNumber(node.tokens)}</span>)}
    </div>}
  </>;
}

type Props={runtime:Runtime;sessionId:string;kind:PanelId|undefined;close:()=>void};
export function SessionInfoPanel({runtime,sessionId,kind,close}:Props){
  const {t}=useTranslation('sessions');
  const ref=useRef<HTMLDivElement>(null);
  const [previous,retain]=useState<PanelId>();
  const visible=kind??previous;
  const {snapshot,error,retry}=useSessionUsage(runtime,!!kind);

  useLayoutEffect(()=>{
    if(!kind){
      if(!ref.current)return;
      if(matchMedia('(prefers-reduced-motion: reduce)').matches){retain(undefined);return;}
      const timer=setTimeout(()=>retain(undefined),200);
      return ()=>clearTimeout(timer);
    }
    retain(kind);
    const panel=ref.current!;
    const outside=(event:Event)=>{if(!(event.target instanceof Node&&panel.contains(event.target)))close();};
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.isComposing)return;
      event.preventDefault();event.stopPropagation();close();
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',escape,true);
    window.addEventListener('blur',outside);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',escape,true);
      window.removeEventListener('blur',outside);
    };
  },[kind,close]);

  useLayoutEffect(()=>{
    if(!visible)return;
    const panel=ref.current!,composer=panel.parentElement!;
    const measure=()=>{
      const room=composer.getBoundingClientRect().top-(visualViewport?.offsetTop??0)-10;
      panel.toggleAttribute('data-compact',room<285);
      // Keep all rows in view even during a keyboard or landscape resize.
      panel.style.zoom='1';
      panel.style.removeProperty('--info-scale');
      // Keep the three headings at one size, including locales with longer labels.
      let scale=1;
      for(const row of panel.querySelectorAll<HTMLElement>('.'+styles.infoHeading+',.'+styles.infoLegend)){
        if(row.scrollWidth>row.clientWidth)scale=Math.min(scale,(row.clientWidth-2)/row.scrollWidth);
      }
      if(scale<1)panel.style.setProperty('--info-scale',String(scale));
      if(panel.offsetHeight>room)panel.style.zoom=String(Math.max(0.1,room/panel.offsetHeight));
    };
    const observer=new ResizeObserver(measure);
    observer.observe(composer);observer.observe(panel);measure();
    window.addEventListener('resize',measure);
    visualViewport?.addEventListener('resize',measure);visualViewport?.addEventListener('scroll',measure);
    return ()=>{
      observer.disconnect();window.removeEventListener('resize',measure);
      visualViewport?.removeEventListener('resize',measure);visualViewport?.removeEventListener('scroll',measure);
    };
  },[visible,snapshot,error]);

  if(!visible)return null;
  const busy=!error&&!snapshot;
  const latest=snapshot?.latestRunUsage;
  return <div ref={ref} role="dialog" aria-label={t(visible)} data-session-info={visible} className={styles.sessionInfo}
    inert={!kind} data-closing={!kind||undefined} onAnimationEnd={event=>{
      if(!kind&&event.target===event.currentTarget)retain(undefined);
    }}>
    <header>
      <strong>{t(visible)}</strong>
      <button type="button" aria-label={t('common:closeDialog')} onClick={close}><X aria-hidden size={17}/></button>
    </header>
    {visible==='usage'&&<Legend usage={snapshot}/>}
    <div className={styles.infoBody} aria-busy={busy}>
      {visible==='usage'?<>
        <UsageRow title={t('latestRequest')} usage={snapshot?.latestContext} empty={!!snapshot&&!snapshot.latestContext}/>
        <UsageRow title={t('latestRun')} usage={latest} empty={!!snapshot&&(!latest||latest.complete&&latest.totalTokens===0)}/>
        <UsageRow title={t('sessionTotal')} usage={snapshot} cumulative/>
      </>:<Status sessionId={sessionId} usage={snapshot}/>}
    </div>
    {error&&<div className={styles.infoNote} role="alert">
      {t(snapshot?'usageRefreshFailed':'usageUnavailable')}
      <button type="button" onClick={retry} aria-label={t('retryUsage')}><RefreshCw aria-hidden size={15}/></button>
    </div>}
  </div>;
}
