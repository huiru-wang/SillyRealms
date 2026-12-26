import {useEffect,useMemo,useState} from 'react';
import {Copy} from 'lucide-react';
import type {NodeInfo,NodeDetail} from '@sillyrealms/contracts/trace';
import type {TraceClient} from '../../client/trace.js';
import {Button} from '../../../ui/components/ui/Button.js';
import {Modal} from '../../../ui/components/ui/Modal.js';
import {duration,useLabels} from './labels.js';
import {JsonView} from './JsonView.js';
import css from './Trace.module.css';

type Props={budget:NodeInfo|undefined;revision:number;trace:TraceClient;id:string;selected:{node:NodeInfo;part?:string;parent?:NodeInfo};current:NodeInfo;close:()=>void};
export function PayloadDialog({trace,id,selected,current,close,revision,budget}:Props){
  const {t,parts,title,status}=useLabels();
  const [detail,set]=useState<NodeDetail>(),[error,fail]=useState(false);
  const [active,change]=useState(selected.part);
  const {nodeId,endedAt}=current;
  const changeVersion=endedAt===null?revision:0;
  useEffect(()=>{
    const controller=new AbortController();
    void trace.node(id,nodeId,controller.signal).then(set,()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[trace,id,nodeId,endedAt,changeVersion]);
  const node=detail?.node??current;
  const model=node.kind==='model',handler=!!selected.parent;
  const tabs=[...new Set([...(model?['parameters','input','request','response','result']:handler?['input','output','result']:[]),...detail?.parts??[]])];
  if(node.kind==='context'&&budget)tabs.push('assembled');
  const key=active??tabs[0];
  const noContract=t('无返回值契约','No return value contract','戻り値の契約なし');
  const usage=node.meta.usage;
  const body=key==='assembled'&&budget?budget.nodeId:key==='input'&&selected.parent?selected.parent.nodeId:nodeId;
  return <Modal size="editor" title={title(node)} onClose={close}>
    <div className={css.meta}>
      <strong data-status={node.status}>{status[node.status]}</strong>
      <span>{duration(node.startedAt,node.endedAt)}</span>
      {node.meta.model&&<span>{node.meta.model} · {node.meta.phase}</span>}
      {usage&&<span>{t('输入','Input','入力')} {usage.inputTokens} · {t('输出','Output','出力')} {usage.outputTokens} tokens</span>}
    </div>
    <div className={css.identifier}>{new Date(node.startedAt).toISOString()} → {node.endedAt?new Date(node.endedAt).toISOString():'…'}</div>
    <div className={css.identifier}>nodeId · {nodeId}</div>
    {node.meta.participant&&<div>{node.meta.name} · {node.meta.participant.id} · {node.meta.participant.version}</div>}
    <nav className={css.tabs}>
      {tabs.map(part=><Button variant="tab" aria-current={key===part?'page':undefined} key={part} onClick={()=>change(part)}>
        {model&&part==='input'?t('消息与工具','Messages & tools','メッセージとツール'):parts[part]??part}
      </Button>)}
    </nav>
    {error?<p role="alert">{t('详情读取失败','Cannot read details','詳細の取得に失敗しました')}</p>:
      !detail?<p>{t('加载中…','Loading…','読込中…')}</p>:
      handler&&key==='output'?<p>{noContract}</p>:
      handler&&key==='result'?<JsonView value={node}/>:
      !key||(!detail.parts.includes(key)&&body===nodeId)?<p>{t('不可用','Unavailable','利用不可')}</p>:
      <Body key={key} trace={trace} id={id} node={body} part={key==='assembled'?'result':key} chunks={detail.chunks[key]??0}/>}
  </Modal>;
}

function Body({trace,id,node,part,chunks}:{chunks:number;trace:TraceClient;id:string;node:string;part:string}){
  const {t}=useLabels();
  const [text,set]=useState(''),[next,more]=useState<number|null>(null),[cursor,read]=useState(0);
  const [error,fail]=useState(false),[copied,mark]=useState<boolean>();
  const [formatted,format]=useState(true),[through,position]=useState(0);
  const parsed=useMemo<unknown>(()=>{
    if(!formatted||next!==null||!text)return;
    try{
      return part==='response'?text.trimEnd().split('\n').map(line=>JSON.parse(line)):JSON.parse(text);
    }catch{return undefined;}
  },[text,next,formatted,part]);
  useEffect(()=>{
    if(through>0&&next===null&&through<chunks)read(through);
  },[through,next,chunks]);
  useEffect(()=>{
    const controller=new AbortController();
    void trace.payload(id,node,part,cursor,controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      set(old=>cursor?old+result.content:result.content);
      more(result.cursor);position(result.through);mark(undefined);
    },()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[trace,id,node,part,cursor]);
  return <>
    <div className={css.actions}>
      <Button size="compact" variant="ghost" disabled={next!==null} onClick={()=>{format(!formatted);mark(undefined);}}>
        {formatted?t('原始文本','Raw text','テキスト'):t('格式化 JSON','Format JSON','JSON 整形')}</Button>
      {next!==null&&<Button size="compact" disabled={next===cursor} onClick={()=>read(next)}>
        {t('加载下一块','Load next chunk','次の部分を読み込む')}</Button>}
      <Button size="compact" icon={<Copy size={14}/>} variant="ghost" disabled={!text} onClick={async()=>{
        try{await navigator.clipboard.writeText(parsed===undefined?text:JSON.stringify(parsed,null,2));mark(true);}catch{mark(false);}
      }}>{copied===false?t('复制失败','Copy failed','コピー失敗'):copied?t('已复制','Copied','コピー済み'):
        next!==null?t('复制已加载内容','Copy loaded text','読込済みをコピー'):t('复制','Copy','コピー')}</Button>
    </div>
    {error&&<p role="alert">{t('正文读取失败','Cannot load content','本文の取得に失敗しました')}</p>}
    {parsed===undefined?<pre className={css.payload}>{text}</pre>:<JsonView value={parsed}/>}
  </>;
}
