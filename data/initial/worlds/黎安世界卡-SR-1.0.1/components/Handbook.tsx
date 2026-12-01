import React, {useRef, useState} from 'react';
import {useSRSession, useSRState, useSRStateAPI} from '@sillyrealms/sdk';
import type {Value} from '@sillyrealms/sdk';
import Gazetteer from './Gazetteer';

import OriginQuestions from './OriginQuestions';

const sections = ['状态','修为·武学','地点','线路','阶段','功能开关'];
const routes=[['与黎安同行','归隐线','江湖线','嫁衣线'],['选择组织','叛离线','病娇线','遥游线','堕魔线'],['异路','误解线','复仇线']];
const stages=['初来','学艺','及笄','同行','未来'];
type Values=Record<string,Value>;
const record=(v:Value | undefined):Values=>v && typeof v==='object' && !Array.isArray(v) ? v : {};
type Write=(path:string,value:Value,scope?:'message'|'session')=>Promise<void>;

function Field({path,label,value,scope,write,busy}:{path:string;label:string;value:Value;scope:'message'|'session';write:Write;busy:boolean}) {
  const [draft,edit]=useState<string|null>(null),[error,report]=useState('');
  const display=String(value??'');
  const [min,max] = path === '时间.第几载' ? [0,99] : path === '黎安.年龄' ? [13,30] : [16,60];
  const submit=async()=>{
    if(draft===null)return;
    let next:Value=draft.trim();
    if(typeof value==='number'){
      next=Number(draft);
      if(!draft.trim()||!Number.isInteger(next)||next<min||next>max){report('请输入 '+min+' 至 '+max+' 的整数。');return;}
    }
    try{await write(path,next,scope);edit(null);report('');}catch{/* The panel shows the write error. */}
  };
  return <div className="jh-field"><strong>{label}</strong>{draft===null?<><span>{display||'未填写'}</span><button disabled={busy} onClick={()=>{report('');edit(display);}}>编辑</button></>
    : <>{path==='user.性别'
      ? <select aria-label={label} value={draft} onChange={e=>edit(e.target.value)}><option value="">留空</option>
          {Array.from(new Set(['他','她','ta','futanari',display])).filter(Boolean).map(v=><option key={v}>{v}</option>)}</select>
      : typeof value==='number' ? <input aria-label={label} type="number" min={min} max={max} value={draft} onChange={e=>edit(e.target.value)}/>
      : <textarea aria-label={label} value={draft} onChange={e=>edit(e.target.value)}/>}{error&&<small role="alert">{error}</small>}
      <button disabled={busy} onClick={()=>void submit()}>保存</button><button onClick={()=>edit(null)}>取消</button></>}</div>;
}

export function ageStage(age:number) {
  if (!Number.isInteger(age)||age<13||age>99) return '';
  return age<15?'初来':age<17?'学艺':age<19?'及笄':'同行';
}

export default function Handbook() {
  const api = useSRStateAPI(), {status} = useSRSession();
  const [open,setOpen] = useState(false);
  const [tab,setTab] = useState('状态'), [person,choosePerson] = useState('黎安');
  const trigger = useRef<HTMLButtonElement>(null);
  function closePanel() {
    setOpen(false);
    trigger.current?.focus();
  }
  const target = {scope:'session'} as const;
  const lianState = useSRState('黎安'), playerState = useSRState('user'), timeState = useSRState('时间');
  const sceneState = useSRState('场景'), eventState = useSRState('事件');
  const settingsState = useSRState('游玩设置',target), personaState = useSRState('人设',target);
  const routesState = useSRState('自订线路册',target), routeState = useSRState('当前线路',target);
  const calendar = useSRState('节令核对',target);
  const reads = [lianState, playerState, timeState, sceneState, eventState, settingsState, personaState, routesState, routeState, calendar];
  const [saving,setSaving]=useState(false),[notice,notify]=useState(''),[confirmFuture,setConfirmFuture]=useState(false);
  const [routeName,setRouteName]=useState(''),[direction,setDirection]=useState('');
  const settings = record(settingsState.value), persona = record(personaState.value);
  const lian = record(lianState.value), player = record(playerState.value), chosen = person==='黎安' ? lian : player;
  const busy = saving || status !== 'idle' || reads.some(read => read.value === undefined);
  const inFlight=useRef(false);
  async function write(path:string,value:Value,scope:'session'|'message'='session'){
    if(inFlight.current||busy)throw Error('正在处理本局资料');
    inFlight.current=true;setSaving(true);notify('');
    try {
      const [result]=await api.update({scope},[{path,value}]);
      if(!result?.success)throw Error(result?.errorCode||'保存失败');
      const actual=(await api.query({scope},[path]))[0]?.value;
      if(JSON.stringify(actual)!==JSON.stringify(value))throw Error('读回值有差异，请重新核对。');
      notify('已保存');
    }catch(e){notify(e instanceof Error?e.message:'保存失败');throw e;}
    finally{inFlight.current=false;setSaving(false);}
  }
  const change=(path:string,value:Value)=>void write(path,value).catch(()=>{});
  const toggle=(field:string,value:string)=>change('游玩设置.'+field,settings[field]===value?'':value);
  function fields(obj:Values,root:string,scope:'message'|'session',keys:string[]) {
    return keys.map(k=><Field key={root+'.'+k} path={root+'.'+k} label={k==='年龄'?'当前年龄':k}
      value={obj[k] ?? ''} scope={scope} write={write} busy={busy}/>);
  }
  const custom=Array.isArray(routesState.value)?routesState.value.map(record):[];
  const route=record(routeState.value);
  const isRoute=(type:string,name:Value)=>route.类型===type && route.名称===name;
  const selectRoute=(type:'内置'|'自订',name:Value,direction:Value='')=>
    write('当前线路',isRoute(type,name)?{类型:'自由',名称:'',走向:''}:{类型:type,名称:name,走向:direction});
  const time=record(timeState.value),clock=record(calendar.value),fest=record(settings.手动节日);
  const autoNames=clock.公历===time.公历&&clock.农历===time.农历?Object.keys(record(clock.命中)).filter(k=>record(clock.命中)[k]):[];
  const setAgeStage=()=>{const next=ageStage(Number(lian.年龄));if(next)change('游玩设置.阶段',next);else notify('年龄超出阶段范围，请手动选择。');};
  const button=(field:string,v:string)=><button key={v} disabled={busy} aria-pressed={settings[field]===v} onClick={()=>toggle(field,v)}>{v}</button>;
  return <aside className="jh" aria-label="江湖侧栏" onKeyDown={e=>{
    if (e.key==='Escape' && open && !e.defaultPrevented) { e.stopPropagation(); closePanel(); }
  }}>
    <div className="jh-rail"><button type="button" ref={trigger} aria-expanded={open} aria-controls="jh-pane"
      onClick={()=>setOpen(!open)}>江湖手札</button></div>
    <section id="jh-pane" className="jh-pane" aria-label="江湖手札" hidden={!open}>
      {open && <><header><h2>江湖手札</h2><button onClick={closePanel}>收起</button></header>
      <nav aria-label="手札栏目">{sections.map(s=><button key={s} aria-pressed={tab===s} onClick={()=>{setTab(s);notify('');setConfirmFuture(false);}}>{s}</button>)}</nav>
      <div key={tab} className="jh-body">
      <div role="status">{notice}</div>
      {reads.some(row=>row.error) && <p role="alert">手札读取失败。<button onClick={()=>reads.filter(row=>row.error).forEach(row=>void row.refresh())}>重新读取</button></p>}
      {(tab==='状态'||tab==='修为·武学')&&<><div className="jh-tools">{['黎安','玩家'].map(n=><button key={n} aria-pressed={person===n} onClick={()=>choosePerson(n)}>{n==='玩家'?(String(persona.姓名||'玩家')):n}</button>)}</div>
        {fields(chosen,person==='黎安'?'黎安':'user','message',Object.keys(chosen).filter(key=>
          key!=='衣着' && (tab==='修为·武学') === ['修为','武学'].includes(key)))}
        {tab==='状态' && <>
          {person==='黎安' && <fieldset><legend>衣着</legend>{fields(record(lian.衣着),'黎安.衣着','message',['上身','下身','配饰'])}</fieldset>}
          <h3>时日与近况</h3>{fields(time,'时间','message',Object.keys(time))}
          {fields(record(sceneState.value),'场景','message',['天气'])}
          <Field path="事件" label="事件" value={eventState.value ?? ''} scope="message" write={write} busy={busy}/>
        </>}</>}
      {tab==='地点'&&<Gazetteer player={String(player.地点||'')} lian={String(lian.地点||'')}/>}
      {tab==='功能开关'&&<><fieldset><legend>当前身份</legend>
        {fields(persona,'人设','session',['姓名'])}{fields(player,'user','message',['性别','年龄','民间身份','技能'])}</fieldset>
        <fieldset><legend>开局经历</legend><small>开局年龄用于推算往事，当前年龄随剧情推进。</small>
        {fields(persona,'人设','session',['开局年龄','背景','经历','性格','游玩偏好'])}</fieldset>
        <fieldset><legend>这些年 · 五问</legend><OriginQuestions edit disabled={busy}
          answers={Array.isArray(persona.五问)?persona.五问.map(v=>{const a=record(v);return {问题:String(a.问题),答案:String(a.答案),关键词:String(a.关键词)};}):[]}
          onChange={answers=>change('人设.五问',answers)}/></fieldset></>}
      {tab==='线路'&&<><p>单选，再点一次取消。选定的走向随剧情展开。</p>{routes.map(([group,...items])=><fieldset key={group}><legend>{group}</legend>{items.map(v=><button key={v} disabled={busy} aria-pressed={isRoute('内置',v)} onClick={()=>void selectRoute('内置',v).catch(()=>{})}>{v}</button>)}</fieldset>)}
        <h3>自订线路</h3>{custom.map(item=><button key={String(item.名称)} disabled={busy} aria-pressed={isRoute('自订',item.名称)} onClick={()=>void selectRoute('自订',item.名称,item.走向).catch(()=>{})}>{String(item.名称)}</button>)}
        <label>线路名<input value={routeName} onChange={e=>setRouteName(e.target.value)}/></label><label>前提、期待与回避项<textarea value={direction} onChange={e=>setDirection(e.target.value)}/></label>
        <button disabled={busy||!routeName.trim()||!direction.trim()} onClick={async()=>{
          const row={名称:routeName.trim(),走向:direction.trim()};if(custom.some(r=>r.名称===row.名称)){notify('已有同名线路');return;}
          try{await write('自订线路册',[...custom,row]);await selectRoute('自订',row.名称,row.走向);setRouteName('');setDirection('');}
          catch{/* Saved routes remain available for selection. */}
        }}>保存并选用</button></>}
      {tab==='阶段'&&<><p>黎安当前 {String(lian.年龄)} 岁。手动选择可再次点击取消。</p><div>{stages.map(v=>button('阶段',v))}</div>
        <button disabled={busy} onClick={()=>String(lian.已揭真相||'').includes('爆发点_组织变故')?setConfirmFuture(true):setAgeStage()}>按年龄选择一次</button>
        {confirmFuture&&<fieldset><legend>变故之后，两人已经分别或一方下落、生死未明吗？</legend>
          <button disabled={busy} onClick={()=>{change('游玩设置.阶段','未来');setConfirmFuture(false);}}>已分别或失联</button>
          <button disabled={busy} onClick={()=>{if(settings.阶段==='未来')setAgeStage();else notify('已保留当前阶段');setConfirmFuture(false);}}>继续同行或尚未明确</button></fieldset>}</>}
      {tab==='功能开关'&&<><fieldset><legend>难度与要素</legend><select aria-label="难度" disabled={busy} value={String(settings.难度)} onChange={e=>change('游玩设置.难度',e.target.value)}>{['简单','普通','恨仇'].map(v=><option key={v}>{v}</option>)}</select>
        {['仙侠','志怪','黎安重心'].map(k=><label key={k}><input type="checkbox" checked={settings[k]===true} disabled={busy} onChange={e=>change('游玩设置.'+k,e.target.checked)}/>{k}</label>)}</fieldset>
        <fieldset><legend>六个爆发点</legend>{Object.entries(record(settings.爆发点)).map(([k,v])=><label key={k}><input type="checkbox" disabled={busy} checked={v===true} onChange={e=>change('游玩设置.爆发点.'+k,e.target.checked)}/>{k}</label>)}</fieldset>
        <fieldset><legend>节日</legend><select aria-label="节日模式" disabled={busy} value={String(settings.节日模式)} onChange={e=>change('游玩设置.节日模式',e.target.value)}><option>自动</option><option>手动</option></select>
          {settings.节日模式==='自动'?<p>{clock.公历===time.公历 && clock.农历===time.农历 ? String(clock.说明||time.公历) : '正在核对剧情日期…'}　{autoNames.join('、')}</p>:Object.keys(fest).map(k=><label key={k}><input type="checkbox" checked={fest[k]===true} disabled={busy} onChange={e=>change('游玩设置.手动节日.'+k,e.target.checked)}/>{k}</label>)}</fieldset>
        </>}
      </div></>}</section>
    <style>{`
.jh-stage {--jh-rail:46px;height:100%;min-height:0;position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;overflow:hidden}
.jh-reading {min-width:0;min-height:0;display:flex;flex-direction:column}
.jh-reading>.sr-story {flex:1}
.jh {font:15px/1.6 "Songti SC",serif;color:#322c23;display:flex;flex-direction:row-reverse;min-height:0;min-width:0}
.jh-rail {width:var(--jh-rail);background:#e9e4d5;border-inline-start:1px solid #b4ab97;display:flex;flex-direction:column;align-items:stretch;padding-top:10px}
.jh .jh-rail button {writing-mode:vertical-rl;align-self:center;min-width:40px;min-height:102px;letter-spacing:.12em;border:0;margin:0;border-radius:0;background:transparent;color:#504638;display:grid;place-items:center}
.jh .jh-rail button[aria-expanded=true] {background:#40564c;color:#fff}
.jh .jh-rail button:focus-visible,.jh-pane button:focus-visible {outline:2px solid #a05b37;outline-offset:-3px}
.jh-pane {min-width:0;width:clamp(340px,33vw,460px);background:#faf5ea;border-inline-start:1px solid #b4ab97;display:flex;flex-direction:column;overflow:hidden;padding-bottom:var(--sr-story-bottom-inset,0px);box-sizing:border-box}
.jh-pane[hidden] {display:none}
.jh-pane>header,.jh-pane>nav {padding:8px 14px}
.jh-body {min-height:0;overflow:auto;overscroll-behavior:contain;padding:8px 14px 20px;scrollbar-gutter:stable}
.jh-body fieldset {min-inline-size:0}
@media(max-width:719px){
  .jh-pane {position:absolute;inset:0 var(--jh-rail) 0 0;width:auto;z-index:2}
  .jh-stage:has(.jh-pane:not([hidden])) .jh-reading {visibility:hidden}
}
@media(max-height:500px){
  .jh-pane>header,.jh-pane>nav {padding-block:2px}
}
.jh header,.jh-tools,.jh nav {display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}.jh header {justify-content:space-between}.jh h2,.jh h3 {margin:.4rem 0}.jh nav {border-block:1px solid #c5b59b;padding:.5rem 0}
.jh button,.jh input,.jh select,.jh textarea {font:inherit;color:inherit}
.jh button,.jh select,.jh textarea,.jh input:not([type=checkbox]) {background:#fffbf2;border:1px solid #aa987c;border-radius:4px;padding:.25rem .6rem;max-width:100%;box-sizing:border-box}
.jh button {cursor:pointer;margin:2px}.jh button[aria-pressed=true] {color:#fff;background:#653e34}.jh button:disabled{opacity:.55}
.jh label {display:block;margin:.45rem 0}.jh label>textarea,.jh label>input:not([type=checkbox]),.jh details>textarea {display:block;width:100%}
.jh .jh-field {display:flex;align-items:baseline;flex-wrap:wrap;gap:.6rem;border-bottom:1px solid #ddd2bc;padding:.3rem 0}.jh-field span,.jh-field textarea {flex:1;min-width:8rem}
.jh fieldset,.jh details {margin:.7rem 0;padding:.6rem;border:1px solid #c5b59b}.jh pre {white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
.jh-map {position:relative;background:#e7e4d3;overflow:auto;max-height:45dvh;border:1px solid #c5b59b;margin-top:.5rem;cursor:grab}.jh-map img{display:block;width:100%;height:100%}.jh-map .jh-pin{position:absolute;transform:translate(-50%,-50%);margin:0;padding:1px 4px;border-radius:999px;line-height:1;color:#633b29;background:#fff9e7}
.jh [role=status]:not(:empty){position:sticky;top:0;background:#fff7dc;padding:.25rem .5rem;z-index:1}.jh-facts {display:grid;grid-template-columns:max-content minmax(0,1fr);gap:.4rem .8rem}.jh .jh-facts dd{margin:0;overflow-wrap:anywhere}.jh dt {font-weight:600}.jh dd{margin-left:1rem}
`}</style></aside>;
}
