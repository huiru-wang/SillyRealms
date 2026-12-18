import React, {useLayoutEffect, useRef, useState} from 'react';
import {useSRAgent, useSRCommand, useSRLocale, useSRPlugin, useSRSession} from '@sillyrealms/sdk';
import messages from '../messages.json';
import promptParts from './promptParts';
import generationTools from './generation.js';
import defaults from '../defaults.json';

const generation = generationTools();
const styles = `
.sr-action-suggestions {
  --gutter: clamp(16px, 4%, 32px);
  width: min(680px, calc(100% - var(--gutter) - var(--gutter)));
  margin: 24px auto 16px;
  color: var(--reading-text);
}
@media (max-width: 600px) { .sr-action-suggestions { --gutter: 14px; } }
.sr-action-suggestions h2 {
  margin: 0; padding: 10px 12px 2px; color: var(--reading-muted); font: 600 12px/1.5 system-ui, sans-serif;
}
.sr-action-suggestions .suggestion-card {
  border: 1px solid var(--reading-border); border-radius: 12px; background: var(--reading-surface);
}
.sr-action-suggestions ul { margin: 0; padding: 0; list-style: none; }
.sr-action-suggestions .suggestion-loading {
  display: flex; align-items: center; justify-content: center; gap: 10px;
  min-height: 88px; box-sizing: border-box; padding: 16px;
  font: 500 14px/1.5 system-ui, sans-serif; color: var(--reading-muted);
}
.sr-action-suggestions .suggestion-loading::before {
  content: ""; width: 14px; height: 14px; flex: none; box-sizing: border-box;
  border: 1.5px solid var(--reading-border); border-inline-start-color: currentColor; border-radius: 50%;
}
@media (prefers-reduced-motion: no-preference) {
  .sr-action-suggestions .suggestion-loading::before { animation: sr-suggestions-spin 900ms linear infinite; }
  .sr-action-suggestions .suggestion-loading, .sr-action-suggestions .suggestion-results {
    animation: sr-suggestions-in 120ms ease-out;
  }
  .sr-action-suggestions button { transition: background-color 120ms ease-out; }
}
@keyframes sr-suggestions-spin { to { transform: rotate(1turn); } }
@keyframes sr-suggestions-in { from { opacity: 0; } to { opacity: 1; } }
.sr-action-suggestions li {
  display: flex; align-items: center; gap: 4px; padding: 4px;
}
.sr-action-suggestions li + li { border-top: 1px solid var(--reading-border); }
.sr-action-suggestions button {
  border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer;
}
.sr-action-suggestions .suggestion-text {
  flex: 1; min-width: 0; padding: 8px; text-align: start; overflow-wrap: anywhere;
  font-size: var(--sr-story-font-size, 16px); line-height: 1.55;
}
.sr-action-suggestions .suggestion-send {
  display: grid; place-items: center; flex: none; width: 36px; height: 36px; color: var(--reading-muted);
}
@media (hover: hover) {
  .sr-action-suggestions button:enabled:hover { background: var(--surface-hover); color: var(--reading-text); }
}
.sr-action-suggestions button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.sr-action-suggestions button:enabled:active { background: var(--surface-active); }
.sr-action-suggestions button:disabled { color: var(--text-disabled); cursor: default; }
.sr-action-suggestions [role="alert"] { color: var(--danger); }
`;

export default function ActionSuggestions() {
  const session = useSRSession(), {data} = useSRPlugin();
  const agent = useSRAgent();
  const source = generation.source(session);
  const copy = messages[useSRLocale()];
  const currentCopy = useRef(copy);
  useLayoutEffect(() => { currentCopy.current = copy; }, [copy]);
  const card = useRef<HTMLDivElement>(null);
  const [loadingHeight,setLoadingHeight] = useState(0);
  const [items,setItems] = useState<string[]>([]);
  const [pending,setPending] = useState(false);
  const [sending,setSending] = useState(false);
  const [error,setError] = useState<'tooLong'|'closed'|'sendFailed'|null>(null);
  const active = useRef<AbortController|null>(null);
  const shown = useRef<string|null>(null);
  const sendLock = useRef(false);
  useLayoutEffect(() => {
    function reset() {
      const prior = active.current;
      active.current = null;
      shown.current = null;
      prior?.abort();
      setItems([]); setPending(false); setError(null);
    }
    reset();
    const off = session.events.subscribe(['run.created','run.stopped','message.deleted','world.updated'], event => {
      if ('threadId' in event.data && event.data.threadId !== 'main') return;
      reset();
    });
    return () => {
      off();
      active.current?.abort();
      active.current = null;
      shown.current = null;
    };
  }, [source, session.events]);
  const disabledReason = session.status !== 'idle' || !session.latestRunId
    ? {default:'等待剧情就绪',translations:{en:'Wait for the story',ja:'物語の準備中'}}
    : source ? undefined : {default:'请先选择预设和文本模型',translations:{en:'Select a preset and text model',ja:'プリセットとテキストモデルを選択してください'}};
  useSRCommand({
    id:'suggest',
    title:{default:'行动建议',translations:{en:'Action suggestions',ja:'行動の提案'}},
    description:{default:'根据当前剧情生成可选行动',translations:{en:'Suggest next actions based on the current scene',ja:'現在の場面に合う行動を提案'}},
    placeholder:{default:'输入额外要求（可选）',translations:{en:'Optional instructions',ja:'追加の条件（任意）'}},
    color:'#0F766E',
    disabledReason,
    async execute({rawArgs, signal, agent: commandAgent, session: current}) {
      const agentId = current?.runtimeConfig?.agentId;
      if (!agentId || !source || generation.source(current) !== source || active.current || sendLock.current) return;
      const request = new AbortController();
      active.current = request;
      const lifetime = AbortSignal.any([request.signal,signal]);
      const valid = () => active.current === request && !lifetime.aborted && generation.source(current) === source;
      setLoadingHeight(card.current?.clientHeight ?? 0);
      setPending(true); setError(null);
      try {
        const row = await data.get(defaults.address);
        if (!valid()) return;
        const template = row ? row.value : defaults.promptTemplate;
        if (typeof template !== 'string') throw Error(currentCopy.current.invalidTemplate);
        let input = '';
        for (const {text} of promptParts(template,rawArgs)) {
          if (input.length + text.length > 100000) throw Error(currentCopy.current.promptTooLong);
          input += text;
        }
        if (!input.trim()) throw Error(currentCopy.current.emptyPrompt);
        const result = await generation.generate(commandAgent, agentId, input, 512, lifetime);
        if (!valid()) return;
        if (result === null) throw Error(currentCopy.current.incomplete);
        const suggestions = generation.suggestions(result,currentCopy.current.invalidResult);
        shown.current = source;
        setItems(suggestions);
      } catch (cause) {
        if (valid()) throw cause;
      } finally {
        if (active.current===request) { active.current=null; setPending(false); }
      }
    },
  });
  function available() {
    return source && shown.current === source && !sendLock.current && !active.current;
  }
  async function send(text:string) {
    if (!available()) return;
    sendLock.current=true; setSending(true); setError(null);
    function accepted() {
      if (shown.current !== source) return;
      shown.current=null;
      setItems([]);
    }
    try {
      await agent.run({threadId:'main',input:text}, {onAccepted:accepted});
      accepted();
    } catch {
      if (shown.current === source) setError('sendFailed');
    } finally {
      sendLock.current=false; setSending(false);
    }
  }
  if (!items.length && !pending && !error) return null;
  return <section className="sr-action-suggestions" aria-label={copy.title}>
    <style>{styles}</style>
    <div className="suggestion-card" ref={card}>
      {pending ? (
        <div className="suggestion-loading" role="status" style={{minHeight:loadingHeight || undefined}}>
          {copy.generating}
        </div>
      ) : items.length > 0 && <div className="suggestion-results">
        <h2>{copy.title}</h2>
        <ul>{items.map(text => <li key={text}>
          <button type="button" className="suggestion-text" title={copy.fill} onClick={async()=>{
            if (!available()) return;
            setError(null);
            const result=await session.setDraft(text);
            if (shown.current !== source) return;
            if (!result.ok) setError(result.reason==='draft_too_long' ? 'tooLong' : 'closed');
          }}>{text}</button>
          <button type="button" className="suggestion-send" title={copy.send} aria-label={copy.sendItem+text}
            disabled={sending || session.status!=='idle'} onClick={()=>void send(text)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>
          </button>
        </li>)}</ul>
      </div>}
    </div>
    {error && <small role="alert">{copy[error]}</small>}
  </section>;
}
