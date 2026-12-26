import {useEffect,useRef,useState} from 'react';
import {ChevronRight} from 'lucide-react';
import type {Timeline,Summary,NodeInfo,NodeDetail} from '@sillyrealms/contracts/trace';
import type {TraceClient} from '../../client/trace.js';
import {Button,RowButton} from '../../../ui/components/ui/Button.js';
import {useLabels,duration} from './labels.js';
import {PayloadDialog} from './PayloadDialog.js';
import {usePresence} from '../../../ui/components/ui/usePresence.js';
import css from './Trace.module.css';

type Target={trace:TraceClient;item:Summary};
type Selected={node:NodeInfo;part?:string;parent?:NodeInfo};
export function TimelineView({trace,item,active}:Target&{active:boolean}){
  const {t}=useLabels();
  const [timeline,set]=useState<Timeline>(),[selected,select]=useState<Selected>();
  const [limit,more]=useState(30),[error,fail]=useState(false);
  const id=item.executionId;
  const cache=useRef(new Map<number,Timeline>());
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    async function read(){
      const items:NodeInfo[]=[];
      let cursor:number|null=0,page:Timeline;
      do{
        const old:Timeline|undefined=cache.current.get(cursor);
        const frozen=old?.cursor!==null&&old?.items.every(n=>n.status!=='running');
        page=old&&(frozen||old.execution.revision===item.revision)?old:await trace.timeline(id,cursor,controller.signal);
        if(controller.signal.aborted)return;
        cache.current.set(cursor,page);
        items.push(...page.items);
        cursor=page.cursor;
      }while(cursor!==null&&items.length<limit);
      if(!controller.signal.aborted){set({...page,items});fail(false);}
    }
    void read().catch(()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[active,trace,id,item.revision,limit]);
  if(error)return <p role="alert" className={css.error}>{t('链路读取失败','Timeline unavailable','履歴を取得できません')}</p>;
  if(!timeline)return <p className={css.note}>{t('读取链路…','Loading…','読込中…')}</p>;
  return <div className={css.timeline}>
    {item.parentRunId&&<p className={css.identifier}>{t('原轮','Original run','元のターン')} · {item.parentRunId}</p>}
    {item.reason&&!(item.mode==='complete'&&item.reason==='stop')&&
      <p className={css.note}>{t('结束原因','Reason','終了理由')} · {item.reason}</p>}
    {item.pendingNodes>0&&item.endedAt!==null&&<p className={css.note}>{t('仍有异步节点执行中','Async steps still running','非同期処理を実行中')}</p>}
    {timeline.items.map(node=><Step active={active} key={node.nodeId} trace={trace} item={item} node={node} select={select}/>)}
    {timeline.cursor&&<Button variant="text" onClick={()=>more(n=>n+30)}>{t('加载更多节点','More steps','さらに表示')}</Button>}
    {selected&&<PayloadDialog key={selected.node.nodeId} trace={trace} id={id} selected={selected} revision={item.revision}
      budget={timeline.items.find(n=>n.kind==='budget'&&n.meta.phase==='initial'&&n.status==='completed')}
      current={timeline.items.find(n=>n.nodeId===selected.node.nodeId)??selected.node} close={()=>select(undefined)}/>}
  </div>;
}

function Step({active,trace,item,node,select}:Target&{active:boolean;node:NodeInfo;select:(value:Selected)=>void}){
  const {t,title,status}=useLabels();
  const [expanded,expand]=useState(false);
  const disclosure=useRef<HTMLDivElement>(null);
  const visible=usePresence(disclosure,expanded?true:null);
  const hook=node.kind==='hook';
  return <>
    <RowButton className={css.node} aria-expanded={hook?expanded:undefined}
      onClick={()=>hook?expand(!expanded):select({node})} title={status[node.status]}>
      <small>{String(node.seq).padStart(2,'0')}</small>
      {hook&&<em>Hook</em>}
      <span>{title(node)}</span>
      <small data-status={node.status}>{node.status!=='completed'&&status[node.status]+' '}
        {hook&&node.meta.count!==undefined?node.meta.count+t(' 个实现',' handlers',' 件'):duration(node.startedAt,node.endedAt)}</small>
      <ChevronRight size={13}/>
    </RowButton>
    {visible&&<div ref={disclosure} inert={!expanded} className={css.disclosure}>
      <div><Handlers active={active&&expanded} trace={trace} id={item.executionId} revision={item.revision} hook={node} select={select}/></div>
    </div>}
  </>;
}

function Handlers({active,trace,id,hook,select,revision}:{active:boolean;revision:number;trace:TraceClient;id:string;hook:NodeInfo;select:(value:Selected)=>void}){
  const {t,status,parts,title}=useLabels();
  const summaryOnly=hook.meta.name==='run.completed';
  const change=hook.endedAt===null?revision:0;
  const [detail,set]=useState<NodeDetail>(),[error,fail]=useState(false);
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    void trace.node(id,hook.nodeId,controller.signal).then(set,()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[active,trace,id,hook.nodeId,hook.endedAt,change]);
  return <div className={css.handlers}>
    {!summaryOnly&&<Button size="compact" variant="text" onClick={()=>select({node:hook,part:'input'})}>{t('查看 Hook 输入','Hook input','Hook 入力')}</Button>}
    {error&&<span role="alert">{t('读取失败','Unavailable','取得失敗')}</span>}
    {detail?.children.map(node=>{
      const participant=node.meta.participant;
      const label=participant ? participant.name+'('+participant.id+')' : title(node);
      const summary=<>
        <span title={participant?.version ? label+' · '+participant.version : label}>{label}</span>
        <small data-status={node.status}>{status[node.status]} · {duration(node.startedAt,node.endedAt)}</small>
      </>;
      if(summaryOnly)return <div className={css.handler} key={node.nodeId}>{summary}</div>;
      return <details key={node.nodeId}>
        <summary className={css.handler}><ChevronRight size={13} aria-hidden="true"/>{summary}</summary>
        {['input','output','result',...node.meta.error?['error']:[]].map(part=><Button key={part} variant="text" size="compact"
          onClick={()=>select({node,part,parent:hook})}>{parts[part]}</Button>)}
      </details>;
    })}
  </div>;
}
