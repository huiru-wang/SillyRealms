import React, {useEffect, useRef, useState} from 'react';
import {useSRLocale, useSRPlugin} from '@sillyrealms/sdk';
import PromptField from './PromptField';
import messages from '../messages.json';
import defaults from '../defaults.json';
const styles = `
.sr-prompt-settings {
  container-type: inline-size; box-sizing: content-box; max-width: 680px; margin: 0; padding: 4px 2px 8px;
  color: var(--text); font: 14px/1.6 var(--font-ui, system-ui, sans-serif);
  --prompt-teal: #0f766e;
}
.sr-prompt-settings *, .sr-prompt-settings *::before { box-sizing: border-box; }
.sr-prompt-settings label { font-weight: 600; }
.prompt-example > label, .prediction-how { display: block; margin: 0 0 8px; font-size: 13px; color: var(--text-secondary); }
.sr-prompt-settings .prompt-composer {
  --sample-padding: 12px; --sample-editor-height: 184px; --sample-font: 15px;
  display: grid; grid-template-columns: var(--touch-target,32px) minmax(0,1fr) auto var(--control-prominent-height,44px);
  align-items: center; gap: 6px; min-width: 0; width: 100%; padding: var(--sample-padding);
  border: 1px solid color-mix(in srgb,var(--stroke) 75%,transparent); border-radius: var(--radius-composer,16px);
  background: color-mix(in srgb,var(--surface) 72%,transparent);
  -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 8%), var(--glass-shadow);
}
@media (max-width:760px) {
  .sr-prompt-settings .prompt-composer { --sample-padding: 10px; --sample-editor-height: 168px; --sample-font: 16px; }
}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))) {
  .sr-prompt-settings .prompt-composer { background: var(--sidebar-bg); }
}
@media (prefers-reduced-transparency:reduce) {
  .sr-prompt-settings .prompt-composer { background: var(--sidebar-bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
}
.prompt-composer > .prompt-field { grid-column: 1/-1; min-width: 0; }
.prompt-toolbar { grid-column: 1/-1; display: grid; grid-template-columns: inherit; align-items: center; gap: inherit; }
.sr-prompt-settings .prompt-toolbar button {
  display: grid; place-items: center; height: var(--control-prominent-height,44px); padding: 0; border: 0;
  background: transparent; color: var(--text-secondary); opacity: 1; cursor: default;
}
.prompt-toolbar .prompt-collapse { width: var(--touch-target,32px); }
.prompt-toolbar .prompt-mic, .prompt-toolbar .prompt-send { width: var(--control-prominent-height,44px); }
.sr-prompt-settings .prompt-toolbar .prompt-send { color: var(--text-muted); }
.sr-prompt-settings .prompt-toolbar .prompt-model {
  display: block; justify-self: end; height: var(--control-height,36px); max-width: min(100%,340px); min-width: 0;
  padding: 0 var(--space-2,8px); overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font: 500 var(--font-13,13px)/1.4 var(--font-ui,system-ui,sans-serif);
}
.sr-prompt-settings .cm-editor { font: inherit; color: inherit; }
.sr-prompt-settings .cm-editor.cm-focused { outline: none; }
.sr-prompt-settings .cm-scroller { font: inherit; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.sr-prompt-settings .cm-line { padding: 0; }
.sr-prompt-settings .cm-content { padding: 0; caret-color: var(--text); }
.sr-prompt-settings .cm-cursor { border-left-color: var(--text); }
.sr-prompt-settings .cm-placeholder, .prediction-example textarea::placeholder {
  color:var(--text-muted); opacity:var(--composer-placeholder-opacity);
}
.prompt-composer .cm-scroller { max-height: min(var(--sample-editor-height),max(44px,34dvh)); line-height: 24px; }
.prompt-composer .cm-content { min-height: 44px; padding: 10px 12px; font: var(--sample-font)/24px system-ui,sans-serif; }
.prompt-chip { display: inline-block; padding: 0 8px; margin-inline-end: 4px; border-radius: 99px;
  background: var(--prompt-teal); color: white; line-height: 24px; white-space: nowrap; vertical-align: top; }
.sr-prompt-settings .prompt-card { margin-top: 24px; border: 1px solid var(--stroke);
  border-radius: var(--radius-card,12px); background: var(--surface); overflow: hidden; }
.prompt-card-head { padding: 18px 20px 0; }
.prompt-card-head label { font-size: 16px; }
.prompt-card-head p { margin: 3px 0 0; color: var(--text-muted); font-size: 13px; }
.prompt-paper { margin: 14px 20px 18px; border: 1px solid var(--stroke); border-radius: 8px; background: var(--canvas); }
.prompt-paper:focus-within { border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }
.prompt-paper .cm-scroller { max-height: min(54vh, 480px); min-height: 176px; line-height: 1.8; }
.prompt-paper .cm-content { padding: 14px 16px; min-height: 176px; font-size: 15px; }
.prompt-paper mark {
  padding: 1px 4px; border-radius: 4px; box-decoration-break: clone; -webkit-box-decoration-break: clone;
  cursor: pointer; white-space: pre-wrap; overflow-wrap: anywhere;
}
.prompt-paper .prompt-argument { background-color: var(--prompt-teal); color: #fff; }
.prompt-paper .prompt-empty { background-color: var(--surface-raised); color: var(--text-muted); border-bottom: 1px dashed currentColor; }
.sr-prompt-settings button { font: inherit; font-size: 13px; cursor: pointer; border-radius: 7px; }
.sr-prompt-settings button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.sr-prompt-settings button:disabled { cursor: default; }
.prompt-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
  padding: 10px 16px; border-top: 1px solid var(--stroke); }
.prompt-save-group { display: flex; align-items: center; gap: 12px; margin-inline-start: auto; }
.prompt-save-group [role=status] { font-size: 12px; color: var(--text-muted); }
.prompt-reset,.prompt-insert { background: transparent; color: var(--text-secondary); border: 0; padding: 7px 4px; }
.prompt-insert { text-decoration: underline; }
.prompt-reset:disabled { color: var(--text-disabled); }
.prompt-save { min-height: 34px; padding: 5px 14px; font-weight: 600; background: var(--action-primary-bg);
  color: var(--action-primary-fg); border: 1px solid transparent; }
.prompt-save:disabled { background: var(--surface-raised); border-color: var(--stroke); color: var(--text-muted); }
@media (hover:hover) {
  .prompt-reset:enabled:hover,.prompt-insert:enabled:hover { color: var(--text); background: var(--surface-hover); }
  .prompt-save:enabled:hover { background: var(--action-primary-hover); }
}
.sr-prompt-settings [role=alert] { margin-top: 8px; color: var(--danger); }
@media (prefers-reduced-motion:no-preference) {
  .sr-prompt-settings button,.prompt-paper { transition: background-color 130ms ease-out, border-color 130ms ease-out, box-shadow 130ms ease-out; }
}
@container (max-width:420px) {
  .prompt-card-head { padding: 14px 12px 0; } .prompt-paper { margin: 12px; }
  .prompt-paper .cm-content { padding: 10px 12px; } .prompt-actions { padding: 8px; }
  .prompt-save-group { flex-wrap: wrap; justify-content: end; gap: 6px; }
}

.sr-prompt-settings [hidden] { display:none; }
.prompt-tabs { display:flex; padding:4px; gap:4px; border-radius:12px; background:var(--surface-hover); }
.prompt-tabs button { flex:1; min-height:36px; border:1px solid transparent; background:transparent; color:var(--text-secondary); padding:4px 8px; }
.prompt-tabs button[aria-pressed=true] { background:var(--surface-raised); color:var(--text); border-color:var(--stroke); font-weight:600; }
.prompt-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:20px; }
.prompt-heading h2 { margin:0; font-size:16px; font-weight:600; }
.prompt-heading code { color:var(--text-muted); font-size:13px; }
.prompt-intro { color:var(--text-secondary); margin:4px 0 16px; }
.prediction-example { padding:12px; background:var(--surface); border:1px solid var(--stroke); border-radius:12px; }
.prediction-example:focus-within { border-color:var(--focus); box-shadow:0 0 0 1px var(--focus); }
.prediction-example textarea,.prompt-paper textarea { width:100%; display:block; font:inherit; color:inherit; resize:vertical; border:0; background:transparent; outline:none; }
.prediction-example textarea { padding:0; font-size:16px; line-height:24px; min-height:48px; resize:none; }
.prediction-example footer { margin-top:8px; display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:13px; color:var(--text-secondary); }
.prediction-example button { flex:none; border:1px solid var(--control-border); color:var(--text); background:var(--surface-raised); padding:4px 12px; min-height:32px; }
.prediction-example button:hover { background:var(--surface-hover); }
.prompt-paper textarea { padding:12px 16px; line-height:1.7; min-height:176px; font-size:15px; }
@container (max-width:420px) { .prompt-paper textarea { font-size:16px; padding:12px; } }
`;

function PredictionDemo() {
  const copy=messages[useSRLocale()];
  const [draft,setDraft]=useState('');
  const field=useRef<HTMLTextAreaElement>(null);
  return <div className="prediction-example">
    <textarea id="prediction-sample" ref={field} aria-label={copy.demo} aria-describedby="prediction-how" rows={2}
      placeholder={copy.demoText} value={draft}
      onKeyDown={event=>{
        if (!draft && event.key===' ' && !event.repeat && !event.nativeEvent.isComposing && event.keyCode!==229 &&
            !event.shiftKey && !event.metaKey && !event.altKey && !event.ctrlKey) {
          event.preventDefault();
          setDraft(copy.demoText);
        }
      }}
      onChange={event=>setDraft(event.target.value)}/>
    <footer>
      <span aria-live="polite">{draft ? copy.draft : copy.demo}</span>
      <button type="button" onClick={()=>{
        setDraft(draft ? '' : copy.demoText);
        field.current?.focus();
      }}>{draft ? copy.again : copy.accept}</button>
    </footer>
  </div>;
}

export default function Setting() {
  const copy=messages[useSRLocale()];
  const [prediction,select]=useState(false);
  return <div className="sr-prompt-settings">
    <style>{styles}</style>
    <div className="prompt-tabs">
      <button type="button" aria-pressed={!prediction} aria-controls="manual-settings" onClick={()=>select(false)}>{copy.manual}</button>
      <button type="button" aria-pressed={prediction} aria-controls="prediction-settings" onClick={()=>select(true)}>{copy.auto}</button>
    </div>
    <PromptPanel prediction={false} hidden={prediction}/>
    <PromptPanel prediction hidden={!prediction}/>
  </div>;
}

function PromptPanel({prediction,hidden}:{prediction:boolean;hidden:boolean}) {
  const copy=messages[useSRLocale()];
  const {data}=useSRPlugin();
  const key=prediction ? defaults.predictionAddress : defaults.address;
  const original=prediction ? defaults.predictionPrompt : defaults.promptTemplate;
  const match=useRef<{id:string; version:number}>();
  const [conflict,setConflict]=useState(false);
  const keepDraft=useRef(false);
  const [enabled,setEnabled]=useState(false);
  const [saved,setSaved]=useState<string|null>(null);
  const [text,setText]=useState(original);
  const [sample,setSample]=useState<string>();
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState(false);
  const [error,setError]=useState('');
  const [loadAttempt,retry]=useState(0);
  const sampleEditor=useRef<{focus:()=>void}|null>(null);
  const templateEditor=useRef<{insertArgument:()=>void}|null>(null);
  useEffect(()=>{
    let current=true;
    setError('');
    data.get(key).then(row=>{
      if (!current) return;
      match.current=row ? {id:row.id, version:row.version} : undefined;
      const prompt=prediction ? row?.value?.prompt : row?.value;
      const initial=typeof prompt==='string' ? prompt : original;
      setEnabled(prediction && row?.value?.enabled===true);
      if (!keepDraft.current) setText(initial);
      keepDraft.current=false; setSaved(initial); setConflict(false);
    }).catch(reason=>{ if (current) setError(String(reason)); });
    return ()=>{current=false;};
  },[data,key,original,prediction,loadAttempt]);
  const args=sample ?? copy.sample;
  const dirty=saved!==null && text!==saved;
  const locked=saved===null || saving || conflict;
  function edit(value:string) { setText(value); setNotice(false); if (!conflict) setError(''); }
  async function save(prompt:string,nextEnabled:boolean) {
    if (locked || !prompt.trim()) return;
    setSaving(true); setNotice(false); setError('');
    try {
      const address=match.current ? {...key, ifMatch:match.current} : key;
      if (prompt===original && !nextEnabled) {
        if (match.current) await data.delete(address);
        match.current=undefined;
      } else {
        const value=prediction ? {enabled:nextEnabled,...(prompt!==original ? {prompt} : {})} : prompt;
        const row=await data.set({...address,value});
        match.current={id:row.id, version:row.version};
      }
      setEnabled(nextEnabled); setSaved(prompt); setNotice(true);
    } catch (reason) {
      if (reason?.code==='PLUGIN_DATA_CONFLICT' || reason?.errorCode==='PLUGIN_DATA_CONFLICT') {
        keepDraft.current=dirty; setConflict(true); setError(copy.conflict);
      } else setError(String(reason));
    }
    finally { setSaving(false); }
  }
  return <section hidden={hidden} id={prediction ? 'prediction-settings' : 'manual-settings'}>
    <div className="prompt-heading">
      <h2>{prediction ? copy.auto : copy.title}</h2>
      {prediction ? <button type="button" role="switch" className="sr-switch" aria-label={copy.enable}
        aria-checked={enabled} aria-describedby="prediction-usage prediction-how" disabled={locked}
        onClick={()=>{if (saved!==null) void save(saved,!enabled);}}>
        <span className="sr-switch-track"><span className="sr-switch-thumb"/></span>
      </button> : <code>/suggest</code>}
    </div>
    {prediction ? <>
      <p className="prompt-intro" id="prediction-usage">{copy.autoUsage}</p>
      <p className="prediction-how" id="prediction-how">{copy.how}</p>
      <PredictionDemo/>
    </> : <>
      <p className="prompt-intro">{copy.manualUsage}</p>
      <div className="prompt-example">
      <label htmlFor="suggestion-sample">{copy.sampleLabel}</label>
      <div className="prompt-composer">
        <PromptField id="suggestion-sample" label={copy.sampleLabel} value={args} locked={false}
          chip={copy.title} hint={copy.sampleHint} emptyLabel="" onChange={setSample}
          onReady={view=>{sampleEditor.current=view;}}/>
        <div className="prompt-toolbar" aria-hidden="true" inert>
          <button type="button" className="prompt-collapse" disabled>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M6.5 15.5h5" strokeLinecap="round"/>
            </svg>
          </button>
          <button type="button" className="prompt-model" disabled>DeepSeek V4.1 Flash</button>
          <button type="button" className="prompt-mic" disabled>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>
            </svg>
          </button>
          <button type="button" className="prompt-send" disabled>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14m-7-7 7 7-7 7"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
    </>}
    <div className="prompt-card">
      <div className="prompt-card-head">
        <label htmlFor={prediction ? 'prediction-template' : 'suggestion-template'}>{prediction ? copy.predictionLabel : copy.template}</label>
        <p>{prediction ? copy.predictionHelp : text.includes('{{args}}') ? copy.help : copy.noArgs}</p>
        {!prediction && !text.includes('{{args}}') && <button className="prompt-insert" type="button" disabled={locked} onClick={()=>templateEditor.current?.insertArgument()}>{copy.insert}</button>}
      </div>
      <div className="prompt-paper">
        {prediction ? <textarea id="prediction-template" rows={8} readOnly={locked} value={text}
          onChange={event=>edit(event.target.value)}/> :
        <PromptField id="suggestion-template" label={copy.template} value={text} locked={locked}
          sample={args} hint="" emptyLabel={copy.emptyArg} onChange={edit}
          onArgumentClick={()=>sampleEditor.current?.focus()} onReady={view=>{templateEditor.current=view;}}/>}
      </div>
      <div className="prompt-actions">
        <button className="prompt-reset" type="button" disabled={locked || text===original}
          onClick={()=>edit(original)}>{copy.reset}</button>
        <div className="prompt-save-group">
          <span role="status">{saving ? copy.saving : dirty ? copy.unsaved : notice ? copy.saved : ''}</span>
          <button className="prompt-save" type="button" disabled={locked || !dirty || !text.trim()} onClick={()=>void save(text,enabled)}>{copy.save}</button>
        </div>
      </div>
    </div>
    {error && <div role="alert">{error} {(saved===null || conflict) && <button type="button" onClick={()=>retry(n=>n+1)}>{copy.retry}</button>}</div>}
  </section>;
}
