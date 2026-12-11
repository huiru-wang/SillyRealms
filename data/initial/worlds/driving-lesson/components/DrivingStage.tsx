import React from 'react';
import {useSRSession,useSRStateAPI,useSRState} from '@sillyrealms/sdk';
import SpeechPlayer from 'sillyrealms/tts/SpeechPlayer';
import {createSpeechQueue} from '@sr-world/driving-lesson/speech';
import PersonalityPicker from './PersonalityPicker';
import {nextSilence,beginTurn,personalities,clockText,initial,ingest,maps,mountView,observation,parseLine,restore,step} from '@sr-world/driving-lesson';

function PreviousCard({card,age,label}){
  const initialAge=React.useRef(age);
  return <div className="drive-dialog drive-old" style={{animationDelay:-initialAge.current+'s'}}
    onAnimationEnd={e=>{e.currentTarget.hidden=true;}}>
    <b>小禾 · {label}</b>{card.speech && <p>{card.speech}</p>}
  </div>;
}

const target = {scope:'session'};
const copy = value => JSON.parse(JSON.stringify(value));
export default function DrivingStage() {
  const {runs,events,status,latestRunId,send}=useSRSession(),api=useSRStateAPI();
  const voice=useSRState('xiaoheVoiceProfile',{scope:'global'});
  const [brotherCards,setBrotherCards]=React.useState([]);
  const [playBlocked,setPlayBlocked]=React.useState(false);
  const player=React.useMemo(()=>createSpeechQueue(setPlayBlocked),[]);
  React.useEffect(()=>{
    if(!voice.loading)player.enable(Boolean(voice.value));
  },[voice.loading,voice.value,player]);
  const host=React.useRef(null),game=React.useRef(null);
  if(!game.current)game.current=initial();
  const gate=React.useRef(true),choosing=React.useRef(false);
  const [personality,setPersonality]=React.useState('');
  const [picker,setPicker]=React.useState(false),[loadFailed,setLoadFailed]=React.useState(false);
  const [bootKey,retryBoot]=React.useReducer(x=>x+1,0);
  function openPicker(){if(!choosing.current){gate.current=true;setPicker(true);}}
  function closePicker(){gate.current=false;setPicker(false);}
  async function savePersonality(value){
    const [result]=await api.update(target,[{path:'xiaohePersonality',value}]);
    if(!result?.success)throw new Error('保存失败');
    setPersonality(value);closePicker();
  }
  const syncRef=React.useRef(null);
  const live=React.useRef({status,latestRunId});live.current={status,latestRunId,send};
  const [hud,setHud]=React.useState(()=>copy(game.current));
  const [dismissed,setDismissed]=React.useState(false);
  const [notice,setNotice]=React.useState('');
  React.useEffect(()=>{
    const node=host.current;
    let closed=false,ready=false,runId='',base=initial(),body='',uiTime=0,writing=null,saved='',revision=0;
    let calibratedId=null;
    let buffered=[],cancelView=()=>{};
    const abort=new AbortController();
    let liveExecution=null;
    const outputs=new Map();
    function ingestOutput(final=false) {
      const state=game.current;
      const previous=state.queue.length;
      ingest(state,body,final);
      if(liveExecution===state.source){
        for(const command of state.queue.slice(previous))if(command.op==='say')player.say(command.text);
      }
    }
    function start(id,text) {
      const state=game.current;
      if(state.source===id) return;
      player.reset();liveExecution=null;
      if(id===runId) game.current=copy(base);
      else base=copy(state);
      if(game.current.phase!=='finished')setDismissed(false);
      beginTurn(game.current,text);calibratedId=null;
      runId=id;game.current.source=id;game.current.seen=0;outputs.clear();body='';revision++;
    }
    async function save(flush=false){
      if(writing && flush)await writing;
      if(closed||!ready||writing||live.current.status!=='idle')return false;
      const current=copy(game.current);
      const value={version:3,runId,base,current,observed:observation(current)};
      const key=JSON.stringify(value);
      if(key===saved)return true;
      writing=(async()=>{
        try{
          const [receipt]=await api.update(target,[{path:'lesson',value}]);
          if(receipt?.success){saved=key;return true;}
          if(!closed && receipt?.errorCode!=='STATE_WRITE_LOCKED')setNotice('车况暂未保存');
        }catch(error){if(!closed && error?.code!=='STATE_WRITE_LOCKED')setNotice('车况暂未保存');}
        return false;
      })();
      try{return await writing;}finally{writing=null;}
    }
    async function requestSilence(prompt){
      const state=game.current,timer=state.silence;
      choosing.current=true;
      try{
        if(!await save(true))throw new Error('驾驶席观察未保存');
        if(closed || state!==game.current || timer!==state.silence || state.phase!=='playing' || gate.current)return;
        if(live.current.status!=='idle')throw new Error('会话忙');
        await live.current.send(prompt);
      }catch{
        if(!closed && state.silence===timer){
          timer.paused=true;
          setNotice('主动回合暂停，哥哥可以继续说话');
        }
      }finally{choosing.current=false;}
    }
    async function reconcile(id,stamp){
      if(!id)return;
      try{
        const run=await runs.get(id,{signal:abort.signal});
        if(closed||stamp!==revision||live.current.latestRunId && live.current.latestRunId!==id)return;
        const user=run.messages.find(m=>m.role==='user');
        if(!user){calibratedId=id;return;}
        start(id,user.content);
        const messages=run.messages.filter(m=>m.role==='assistant');
        if(messages.length){
          for(const m of messages){
            if(m.status!=='streaming' || m.content.length>=(outputs.get(m.id)?.length??0))outputs.set(m.id,m.content);
          }
          body=[...outputs.values()].join('\n');ingestOutput(run.status==='completed');
          if(run.status==='completed'&&!body.split('\n').some(line=>parseLine(line)))setNotice('本轮未识别驾驶指令，可请妹妹再试一次');
        }
        if(run.status==='completed' || run.status==='stopped'){
          calibratedId=id;
          if(run.status==='stopped')game.current.silence.paused=true;
        }
      }catch{if(!closed)setNotice('等待同步最近一轮');}
    }
    function receive(e){
      if(!ready){buffered.push(e);return;}
      const d=e.data;
      if(e.event==='run.created'){
        const message=d.messages[0], newTurn=d.runId!==runId;
        start(d.runId,message.content);
        if(newTurn && !game.current.proactive && message.content.trim()){
          setBrotherCards(cards=>[...cards.slice(-4),{id:message.id,text:message.content}]);
        }
        liveExecution=d.runId;setNotice('');return;
      }
      if(e.event==='run.delta'){
        if(game.current.source!==d.runId){void reconcile(d.runId,revision);return;}
        const m=d.messages[0];
        const previous=outputs.get(d.messageId)??'';
        if(!m.snapshot && d.offset>previous.length){void reconcile(d.runId,revision);return;}
        outputs.set(d.messageId,m.snapshot?.content??(previous+m.delta.content.slice(previous.length-d.offset)));
        body=[...outputs.values()].join('\n');
        ingestOutput();return;
      }
      if(e.event==='run.stopped'&&game.current.source===d.runId){liveExecution=null;player.reset();game.current.silence.paused=true;}
      void reconcile(d.runId,revision);
    }
    const off=events.subscribe(['run.created','run.delta','run.completed','run.stopped'],receive);
    const sync=()=>{if(ready && live.current.status!=='unknown')void reconcile(live.current.latestRunId,revision);};
    syncRef.current=()=>{sync();if(!choosing.current)void save();};
    const timer=setInterval(()=>{if(!gate.current && !choosing.current && !writing)void save();},500);
    async function boot(){
      try {
        const [[field,selected],[opening]]=await Promise.all([
          api.query(target,['lesson','xiaohePersonality'],{signal:abort.signal}),
          api.query({scope:'run'},['lessonScene'],{signal:abort.signal})
        ]);
        if(closed)return;
        if(!field || !selected || !opening)throw new Error('无法读取练车存档');
        const selectedKey=Object.hasOwn(personalities,selected?.value)?selected.value:'';
        gate.current=!selectedKey;setPersonality(selectedKey);setPicker(!selectedKey);setLoadFailed(false);
        const lesson=field?.value;
        game.current=restore(lesson?.current,opening?.value);
        base=lesson?.base?restore(lesson.base,game.current.scene):copy(game.current);
        runId=lesson?.runId??'';
        ready=true;
        for(const e of buffered)receive(e);buffered=[];
        sync();setHud(copy(game.current));
        cancelView=mountView(node,()=>game.current,dt=>{
          if(gate.current)return;
          step(game.current,dt);
          if(live.current.status==='idle' && calibratedId && calibratedId===live.current.latestRunId && !choosing.current){
            const prompt=nextSilence(game.current);
            if(prompt)void requestSilence(prompt);
          }
          uiTime+=dt;
          if(uiTime>=.12){uiTime=0;setHud({...game.current});}
        },player.mouthOpen);
      }catch(error){if(!closed){gate.current=true;setLoadFailed(true);setNotice('舞台加载失败 · '+String(error.message??error));}}
    }
    void boot();
    return ()=>{closed=true;player.reset();clearInterval(timer);abort.abort();off();cancelView();syncRef.current=null;};
  },[api,runs,events,bootKey,player]);
  React.useEffect(()=>{if(status==='idle')syncRef.current?.();},[status,latestRunId]);
  const moods={calm:'专注',happy:'开心',angry:'有点气',nervous:'紧张',surprised:'吃惊',hurt:'委屈'};
  return <section className="drive-stage">
    <style>{`
      .drive-stage{position:absolute;inset:0;overflow:hidden;background:#f6ddbb;color:#fff8e6;font:500 14px/1.45 system-ui,sans-serif}
      .drive-scene{position:absolute;inset:0}.drive-head,.drive-foot{position:absolute;left:18px;right:18px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;pointer-events:none}
      .drive-head{top:18px}.drive-foot{bottom:calc(var(--sr-composer-inset,76px) + 14px);align-items:flex-end}
      .drive-tag,.drive-tele,.drive-dialog{background:#203e3deb;box-shadow:0 3px 14px #112b3022;border:1px solid #ffffff36;border-radius:10px}
      .drive-tag,.drive-tele,.drive-dialog{padding:10px 14px}.drive-tag strong,.drive-dialog b{display:block;color:#ffe0a3}.drive-tag small,.drive-tele small{color:#d1e3d3}
      .drive-tele{min-width:106px;font-variant-numeric:tabular-nums}.drive-speed{font-size:25px;font-weight:700;line-height:1.1}.drive-tele meter{display:block;width:100%;height:8px;accent-color:#93cbb4}
      .drive-dialog{max-width:32em;flex:0 1 auto}.drive-dialog p{margin:3px 0 0;color:white}.drive-notice{color:#ffd090}
      .drive-result{position:absolute;inset:0;display:grid;place-items:center;background:#1028277a}.drive-result article{background:#fff4db;color:#234b49;padding:28px;border-radius:14px;min-width:min(260px,75vw);box-shadow:0 12px 60px #0d282c55}.drive-result h2{margin:.2em 0}.drive-result button{font:inherit;color:#fff8df;background:#255852;border:0;border-radius:6px;padding:8px 16px;cursor:pointer}
      .drive-stack{display:flex;flex-direction:column;align-items:flex-start;gap:5px;max-height:64vh;overflow:hidden;justify-content:flex-end}
      .drive-name{color:#ffe0a3;background:transparent;border:0;padding:0;font:inherit;font-weight:700;cursor:pointer;pointer-events:auto}
      .drive-old{animation:drive-fade 10s linear both}.drive-old p{font-size:.94em}@keyframes drive-fade{0%,90%{opacity:.77}100%{opacity:0}}
      .drive-brother{align-self:flex-end;min-width:0;max-width:min(30em,90%);margin-inline-start:24px;background:#fff0ce;color:#433824;border-inline-start:4px solid #aa722d;animation:drive-brother-rise 9s ease-out both;overflow-wrap:anywhere}
      .drive-brother b{color:#694516}.drive-brother p{color:inherit;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
      @keyframes drive-brother-rise{0%{opacity:0;transform:translateY(8px)}8%,48%{opacity:1;transform:translateY(0)}100%{opacity:0;transform:translateY(-28px)}}
      @media(prefers-reduced-motion:reduce){.drive-brother{animation-name:drive-brother-fade}@keyframes drive-brother-fade{0%,60%{opacity:1}100%{opacity:0}}}
      .drive-dialog button{pointer-events:auto}
      dialog.drive-picker{position:fixed;inset:auto;margin:0;transform:translate(-50%,-50%);box-sizing:border-box;width:364px;padding:24px;overflow:auto;
        border:1px solid #a4b7a5;border-radius:18px;color:#213e37;background:#fcf6e8;box-shadow:0 22px 70px #10272555;font:500 15px/1.5 system-ui,sans-serif}
      .drive-picker::backdrop{background:#132c2b88}
      .drive-picker-heading{display:flex;align-items:center;gap:14px;margin:0 0 22px;padding-bottom:17px;border-bottom:1px solid #d9decb}
      .drive-picker-heading img{border-radius:50%;object-fit:cover;border:2px solid #fff;box-shadow:0 0 0 1px #c9d1b9}
      .drive-picker h2{margin:0;font-size:22px;font-weight:650;line-height:1.25}
      .drive-picker label{display:block;color:#496054;font-size:13px;font-weight:600}
      .drive-picker select{display:block;width:100%;box-sizing:border-box;margin:6px 0 0;padding:10px 12px;min-height:44px;border:1px solid #94a99b;border-radius:8px;background:#fffdf7;color:#213e37;line-height:1.4;font-family:inherit;font-size:16px;font-weight:600;cursor:pointer;color-scheme:light}
      .drive-picker #personality-sample{margin:14px 0 20px;padding:8px 12px;border-inline-start:3px solid #cb9956;background:#f4eddb;color:#44594d;font-size:14px}
      .drive-picker footer{display:flex;gap:10px}.drive-picker button{flex:1;min-height:44px;border:0;border-radius:8px;background:#255852;color:#fffaf0;font:inherit;font-weight:650;cursor:pointer}
      .drive-picker button:hover:enabled{background:#184640}.drive-picker button:disabled{opacity:.55;cursor:default}
      .drive-picker button:first-child:not(:last-child){flex:0 0 28%;background:#e5e8db;color:#314d42}
      .drive-picker :is(select,button):focus-visible{outline:2px solid #48776a;outline-offset:3px}
      @media(max-width:590px){.drive-foot,.drive-head{left:8px;right:8px}.drive-dialog{font-size:12px}}
    `}</style>
    {voice.value && <SpeechPlayer key={voice.value} profileId={voice.value} controls="hidden" onReady={player.bind}/>}
    <div ref={host} className="drive-scene"/>
    <div className="drive-head"><div className="drive-tag"><strong>{maps[hud.scene].name}</strong><small>{hud.parked?'练习完成':maps[hud.scene].goal} · {clockText(hud.gameTick)}</small></div>
      <div className="drive-tele"><b className="drive-speed">{Math.round(Math.abs(hud.v)*3.6)}</b> km/h　<b>{hud.gear}</b>
        <small style={{display:'block'}}>车况 {Math.round(hud.hp)}%</small><meter value={hud.hp} max="100" aria-label="车辆耐久"/></div></div>
    <div className="drive-foot"><div className="drive-stack">
      {hud.cards.map(card=><PreviousCard key={card.id+'-'+card.tick} card={card} age={(hud.gameTick-card.tick)/60} label={moods[card.mood]}/>)}
      {brotherCards.map(card=><div className="drive-dialog drive-brother" key={card.id}
        onAnimationEnd={()=>setBrotherCards(cards=>cards.filter(item=>item.id!==card.id))}>
        <b>哥哥 · 副驾</b><p>{card.text}</p>
      </div>)}
      <div className="drive-dialog"><button className="drive-name" disabled={!personality || status!=='idle'} onClick={openPicker}>小禾 · {moods[hud.mood]}</button>
        {hud.speech && <p>{hud.speech}</p>}
        {(hud.hit||notice)&&<small className="drive-notice">{notice||hud.hit}</small>}
        {playBlocked && <button onClick={()=>player.resume()}>播放小禾的台词</button>}
        {loadFailed && <button onClick={()=>{setLoadFailed(false);retryBoot();}}>重试</button>}
      </div>
    </div></div>
    {picker && <PersonalityPicker current={personality} busy={status!=='idle'} onSave={savePersonality} onClose={closePicker}/>}
    {hud.phase==='finished' && !dismissed && <div className="drive-result">
      <article role="dialog" aria-modal="true" aria-labelledby="lesson-result">
        <small>{maps[hud.scene].name}</small><h2 id="lesson-result">{hud.parked?'练习完成':'事故结算'}</h2>
        <p>{hud.parked?maps[hud.scene].goal:hud.hit || '车辆损毁'}</p>
        <p>用时 {clockText(hud.gameTick)}　最终耐久 {Math.round(hud.hp)}%</p>
        {hud.accident && <p>{hud.accident.belt?'安全带扣住了小禾，她留在车内。':'小禾未系安全带，已从车内弹出。'}</p>}
        <button onClick={()=>setDismissed(true)}>查看场地</button>
      </article>
    </div>}
  </section>;
}
