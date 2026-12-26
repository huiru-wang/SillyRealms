import React from 'react';
import {ActivityIcon} from './activity-icon.js';
import {PreserveReading,ReadingViewport,useReadingScroll} from './reading-viewport.js';
import {useContext,useSyncExternalStore,useState,type ReactNode,type ButtonHTMLAttributes} from 'react';
import {useRuntime,useLive} from './runtime.js';
import type {Message,RunView,ToolView} from '@sillyrealms/contracts/session-events';
import {MessageBody} from './document.js';
export {Document,MessageBody} from './document.js';
export function ComposerButton(props:ButtonHTMLAttributes<HTMLButtonElement>){
  return <button type="button" {...props} className={'sr-composer-button '+(props.className??'')}/>;
}
export function ErrorNotification({message,children,onClose}:{message?:string;children?:ReactNode;onClose?:()=>void}){
  return <div className="sr-error" role="alert">{message??children}{onClose&&<button onClick={onClose}>×</button>}</div>;
}
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const staggerMs = 60,
  revealMs = 400,
  pauseMs = 200;

function waitingText(text: string) {
  const characters = segmenter ? Array.from(segmenter.segment(text), (item) => item.segment) : [text];
  const shineDelay = Math.max(0, characters.length - 1) * staggerMs + revealMs + pauseMs;
  const glyphs = (reveal: boolean) =>
    characters.map((character, index) =>
      /^(?:\r\n|[\r\n\u2028\u2029])$/u.test(character) ? (
        <br key={index} />
      ) : (
        <span
          key={index}
          className={'sr-loading-glyph' + (reveal ? ' sr-loading-char' : '')}
          style={reveal ? ({ '--sr-loading-char-delay': index * staggerMs + 'ms' } as React.CSSProperties) : undefined}
        >
          {character}
        </span>
      )
    );
  return (
    <span className="sr-loading-text">
      <span className="sr-loading-accessible">{text}</span>
      <span
        key={text}
        className="sr-loading-visual"
        aria-hidden="true"
        style={
          {
            '--sr-loading-shine-delay': shineDelay + 'ms',
            '--sr-loading-reveal-duration': revealMs + 'ms',
          } as React.CSSProperties
        }
      >
        <span className="sr-loading-reveal">{glyphs(true)}</span>
        <span className="sr-loading-shine">{glyphs(false)}</span>
      </span>
    </span>
  );
}

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const [tracking,setTracking]=useState(false);
  const {viewport,flow}=useReadingScroll(tracking);
  return (
    <details className="sr-reasoning" onToggle={event=>{
      setTracking(event.currentTarget.open&&live);
      if(event.currentTarget.open&&!live&&viewport.current)viewport.current.scrollTop=0;
    }}>
      <summary>{live ? waitingText('思考中') : '思考完成'}</summary>
      <div ref={viewport} tabIndex={0} className="sr-reasoning-content"><div ref={flow}>{text}</div></div>
    </details>
  );
}

function ToolActivity({ tools }: { tools: readonly ToolView[] }) {
  if (!tools.length) return null;
  const rows = tools.map(tool =>
    <div key={JSON.stringify([tool.assistantEntryId, tool.toolCallId])} className="sr-tool" data-status={tool.status}>
      <ActivityIcon kind="atom" />
      <span>{tool.label} · {tool.status === 'running' ? waitingText(tool.summary) : tool.summary}</span>
    </div>);
  if (tools.length === 1) return <div className="sr-tools" role="status">{rows}</div>;
  const labels = { running: '执行中', success: '成功', failed: '失败', interrupted: '中断' };
  const counts = Object.entries(labels).flatMap(([status, label]) => {
    const count = tools.filter(item => item.status === status).length;
    return count ? [count + ' 次' + label] : [];
  });
  const running = tools.some(tool => tool.status === 'running');
  return <details className="sr-tools">
    <summary aria-live="polite" data-status={running ? 'running' : undefined}>
      <ActivityIcon kind="atom" />
      <span>{tools.length} 次工具调用 · {counts.join('，')}</span>
    </summary>
    {rows}
  </details>;
}

export type StoryItem={message:Message;runId:string};
export type StoryViewProps={
  before?:ReactNode;
  after?:ReactNode;
  renderTurnAside?:(turn:Pick<RunView,'id'|'status'>)=>ReactNode;
  renderMessage?:(item:StoryItem)=>ReactNode;
};
class BodyBoundary extends React.Component<{children:ReactNode;message:Message}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<MessageBody message={this.props.message}/>:this.props.children;}
}
function CustomBody({item,render}:{item:StoryItem;render:NonNullable<StoryViewProps['renderMessage']>}){return render(item);}
function Turn({message,runId,tools,render}:{message:Message;runId:string;tools:readonly ToolView[];render:StoryViewProps['renderMessage']}){
  return <>
    <article className={'sr-message '+message.role} data-sr-message={message.role} data-role={message.role} data-message={message.id} data-status={message.status}
      aria-label={message.role==='user'?'玩家':'故事'}>
      {message.role==='assistant'&&message.reasoning_content&&
        <Reasoning text={message.reasoning_content} live={message.status==='streaming'&&!message.content}/>}
      {message.content&&(render?<BodyBoundary message={message}><CustomBody render={render} item={{message,runId}}/></BodyBoundary>:<MessageBody message={message}/>)}
    </article>
    <ToolActivity tools={tools.filter(t=>t.afterMessageId===message.id)}/>
  </>;
}
export function StoryView(props:StoryViewProps){
  const {status}=useLive();
  return <ReadingViewport generating={status==='generating'}><Messages {...props}/></ReadingViewport>;
}
function Messages({before,after,renderMessage,renderTurnAside}:StoryViewProps){
  const preserve=useContext(PreserveReading);
  const r=useRuntime();
  const page=useSyncExternalStore(r.historyWatch,r.history);
  const [loading,setLoading]=useState(false);
  return <>
    {before}<section data-sr-story="" className="sr-story"><div className="sr-chat-messages">
    {page.hasMore&&<button disabled={loading} onClick={()=>{
      preserve();setLoading(true);
      r.earlier().catch(e=>{r.report(e);}).finally(()=>setLoading(false));
    }}>更早的轮次</button>}
    {!page.items.length&&<div className="sr-empty">从一句话开始故事</div>}
    {[...page.items].reverse().map(run=>{
      const messages=run.messages.map(m=><Turn render={renderMessage} key={m.id} message={m} runId={run.id} tools={run.tools}/>);
      return <section className="sr-turn" key={run.id} data-run={run.id}>
        {renderTurnAside?<div className="sr-turn-row">
          <div className="sr-turn-body">{messages}</div>
          {renderTurnAside({id:run.id,status:run.status})}
        </div>:messages}
        {run.finishedAt!==null&&r.renderActions?.(run)}
        {run.status==='stopped'&&<small>{run.stopReason}</small>}
      </section>;
    })}
    </div></section>{after}
  </>;
}
