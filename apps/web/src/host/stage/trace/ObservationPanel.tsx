import {useEffect,useRef,useState} from 'react';
import {Activity,ChevronRight,AlertCircle} from 'lucide-react';
import type {Sources,Summary} from '@sillyrealms/contracts/trace';
import type {TraceClient} from '../../client/trace.js';
import {Switch} from '../../../ui/components/ui/Switch.js';
import {InfoHelp} from '../../../ui/components/ui/InfoHelp.js';
import {Button,RowButton} from '../../../ui/components/ui/Button.js';
import {formatPercent as usagePercent,ratio} from '../../../ui/i18n/format.js';
import {useLabels,duration} from './labels.js';
import {TimelineView} from './TimelineView.js';
import {usePresence} from '../../../ui/components/ui/usePresence.js';
import css from './Trace.module.css';

type Props={trace:TraceClient;enabled:boolean;saving:boolean;toggle:(value:boolean)=>void;source:string;filter:(value:string)=>void};
export function ObservationPanel({trace,enabled,saving,toggle,source,filter}:Props){
  const {t}=useLabels();
  const label=t('观测模式','Observation mode','観測モード');
  return <>
    <div className={css.switchRow}>
      <div className={css.switchLabel}>
        <label htmlFor="session-observe">{label}</label>
        <InfoHelp id="session-observe-help" label={t('观测模式说明','About observation mode','観測モードの説明')}
          text={t('开启后记录执行链路。服务重启后保留本会话的开关状态，清空观测记录。','Records execution traces while enabled. Restarting the service clears traces and keeps this session’s setting.','有効にすると実行履歴を記録します。サービスを再起動すると履歴は消去され、セッションの設定は保持されます。')}/>
      </div>
        <Switch id="session-observe" label={label} describedBy="session-observe-help" checked={enabled} disabled={saving} onChange={toggle}/>
    </div>
    {enabled?<Feed trace={trace} source={source} filter={filter}/>:<div className={css.empty}>
      <Activity size={26} strokeWidth={1.4}/>
      <p>{t('开启后，可查看新调用的执行链路。','Turn on to inspect new calls.','有効にすると新しい呼び出しを確認できます。')}</p>
      <small>{t('输入、上下文和模型响应将临时保留至服务停止。','Inputs, context and model responses are kept until the service stops.','入力、コンテキスト、応答はサービス停止まで保持されます。')}</small>
    </div>}
  </>;
}

function Feed({trace,source,filter}:Pick<Props,'trace'|'source'|'filter'>){
  const labels=useLabels(),{t}=labels;
  const [groups,setGroups]=useState<Sources>();
  const [error,fail]=useState(false);
  const [categoryVersion,recount]=useState(0);
  useEffect(()=>{
    let timer:number|undefined;
    const stop=trace.watch(event=>{
      if(event.created||event.incomplete)timer??=window.setTimeout(()=>{timer=undefined;recount(n=>n+1);},300);
    });
    return ()=>{stop();clearTimeout(timer);};
  },[trace]);
  useEffect(()=>{
    const controller=new AbortController();
    void trace.sources(controller.signal).then(data=>{setGroups(data);fail(false);},()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[categoryVersion,trace]);
  const order={platform:0,plugin:1,world:2,unknown:3};
  const categories=groups?.items.slice().sort(({source:a},{source:b})=>
    order[a.kind]-order[b.kind]||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  const active=categories?.find(g=>g.source.id===source)??categories?.[0];
  return <>
    {active&&<nav className={css.categories} aria-label={t('发起方','Caller','呼び出し元')}>
      {categories?.map(({source:caller,count})=>
        <Button key={caller.id} size="compact" variant="ghost" aria-pressed={active.source.id===caller.id} onClick={()=>filter(caller.id)}>
          {labels.source(caller)} <small>{count}</small>
        </Button>)}
    </nav>}
    {(error||groups?.incomplete)&&<p role="alert" className={css.error}><AlertCircle size={14}/> {t('采集异常，记录可能不完整','Some data may be missing','記録が不完全な可能性があります')}</p>}
    {active?<Records key={active.source.id} trace={trace} source={active.source.id} onExpand={filter}/>:
      !error&&<p className={css.empty}>{groups?t('暂无执行记录','No executions yet','実行記録はありません'):t('加载中…','Loading…','読込中…')}</p>}
  </>;
}

function Records({trace,source,onExpand}:Pick<Props,'trace'|'source'>&{onExpand:Props['filter']}){
  const {t}=useLabels();
  const [rows,setRows]=useState<Summary[]>([]);
  const [selected,select]=useState('');
  const [cursor,more]=useState<number|null>(null);
  const [error,fail]=useState(false),[busy,load]=useState(true);
  const loadPage=useRef<(cursor:number)=>void>(()=>{});
  const scroll=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const controller=new AbortController(),{signal}=controller;
    let watermark:number|undefined,refreshing=false,dirty=false,timer:number|undefined;
    function merge(items:Summary[]){
      if(!items.length)return;
      setRows(old=>{
        const byId=new Map(old.map(r=>[r.executionId,r]));
        for(const item of items){
          if((byId.get(item.executionId)?.revision??-1)<item.revision)byId.set(item.executionId,item);
        }
        return [...byId.values()].sort((a,b)=>b.startedAt-a.startedAt);
      });
    }
    function schedule(){
      dirty=true;
      if(refreshing||watermark===undefined||timer!==undefined)return;
      timer=window.setTimeout(async()=>{
        timer=undefined;refreshing=true;dirty=false;
        try{
          let data;
          do{
            data=await trace.list(source,0,signal,watermark);
            if(signal.aborted)return;
            watermark=data.watermark;
            merge(data.items);
          }while(data.cursor!==null);
          fail(false);
        }catch{if(!signal.aborted)fail(true);}
        finally{refreshing=false;if(dirty&&!signal.aborted)schedule();}
      },250);
    }
    const stop=trace.watch(schedule);
    loadPage.current=cursor=>{
      load(true);
      void trace.list(source,cursor,signal).then(data=>{
        if(signal.aborted)return;
        merge(data.items);more(data.cursor);fail(false);load(false);
        watermark??=data.watermark;
        if(dirty)schedule();
      },()=>{if(!signal.aborted){fail(true);load(false);}});
    };
    loadPage.current(0);
    return ()=>{controller.abort();clearTimeout(timer);stop();};
  },[source,trace]);
  const running=rows.some(row=>row.status==='running'||row.pendingNodes>0);
  useEffect(()=>{
    if(!running)return;
    const handle=setInterval(()=>setRows(list=>list.slice()),1000);
    return ()=>clearInterval(handle);
  },[running]);
  return <div ref={scroll} className={css.list}>
    {error&&<p className={css.error} role="alert">{t('无法读取观测记录','Cannot read traces','記録を取得できません')}</p>}
    {!rows.length&&!error&&<p className={css.empty}>{busy?t('加载中…','Loading…','読込中…'):t('暂无执行记录','No executions yet','実行記録はありません')}</p>}
    {rows.map(item=><RecordRow key={item.executionId} trace={trace} item={item} expanded={selected===item.executionId}
      toggle={()=>{
        const id=selected===item.executionId?'':item.executionId;
        if(id)onExpand(source);
        select(id);
        if(id)requestAnimationFrame(()=>{
          const row=scroll.current?.querySelector<HTMLElement>('[data-expanded=true]');
          if(row&&scroll.current)scroll.current.scrollTop+=row.getBoundingClientRect().top-scroll.current.getBoundingClientRect().top;
        });
      }}/>)}
    {!!cursor&&<Button variant="text" disabled={busy} onClick={()=>loadPage.current(cursor)}>
      {t('加载更多记录','More executions','さらに表示')}</Button>}
  </div>;
}

function RecordRow({trace,item,expanded,toggle}:{trace:TraceClient;item:Summary;expanded:boolean;toggle:()=>void}){
  const disclosure=useRef<HTMLDivElement>(null);
  const visible=usePresence(disclosure,expanded?true:null);
  const labels=useLabels(),{t}=labels;
  const {executionId,threadId,agentName,agentId,mode,usage,startedAt,endedAt,status}=item;
  const hitRate=usage?.complete?ratio(usage.cacheReadTokens,usage.inputTokens):null;
  const thread=threadId??t('无 Thread','No thread','スレッドなし');
  const preset=agentName??agentId??t('无预设','No preset','プリセットなし');
  return <article className={css.record} data-expanded={expanded}>
    <RowButton className={css.summary} aria-expanded={expanded} onClick={toggle}>
      <span className={css.row}>
        <ChevronRight size={15}/>
        <time>{new Date(startedAt).toLocaleTimeString('en-GB')}</time>
        <span className={css.tags}>
          <span data-tag="thread" title={thread}>{thread}</span>
          <span data-tag="preset" title={preset}>{preset}</span>
          <span data-tag="mode" title={mode}>{mode}</span>
        </span>
        <span data-status={status}>{labels.status[status]} · {duration(startedAt,endedAt)}</span>
      </span>
      <small className={css.usage}>
        {usage?(usage.complete?'':'≥ ')+usage.totalTokens.toLocaleString():'—'} tokens
        {' · '}{t('缓存命中率','Cache hit rate','キャッシュヒット率')} {hitRate===null?'—':usagePercent(hitRate)}
      </small>
      <span className={css.identifier}>{executionId}</span>
      {item.incomplete&&<span className={css.error}>{t('记录不完整','Incomplete trace','記録が不完全です')}</span>}
    </RowButton>
    {visible&&<div ref={disclosure} inert={!expanded} className={css.disclosure}>
      <div><TimelineView trace={trace} item={item} active={expanded}/></div>
    </div>}
  </article>;
}
