import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CapabilitiesContext,RuntimeContext,StateContext,WorldContext} from './driving-dialogue-sdk.fixture';
import DrivingStage from '../../../data/initial/worlds/driving-lesson/components/DrivingStage';
import KoharuPortrait from '../../../data/initial/worlds/driving-lesson/components/KoharuPortrait';

const root=createRoot(document.getElementById('root'));
const subscriptions=new Set(), calls=[];
let saved='',locked=true;
const state={
  query:async({scope},paths)=>paths.map(path=>({path,value:scope==='global'?saved:
    path==='xiaohePersonality'?'careful':path==='lessonScene'?'harbor':{}})),
  update:async({scope},updates)=>{
    if(scope==='global'){
      if(locked)return [{success:false,errorCode:'STATE_WRITE_LOCKED'}];
      if(updates[0].path!=='xiaoheVoiceProfile')throw Error('wrong global binding');
      saved=updates[0].value;
    }
    return [{success:true}];
  },
};
const runtime={state,status:'idle',connected:true,latestRunId:null,watch:()=>()=>{},runs:{},
  events:{subscribe:(names,fn)=>{
    const listener=e=>{if(names.includes(e.event))fn(e);};
    subscriptions.add(listener);return ()=>subscriptions.delete(listener);
  }}};
const capabilities={tts:{synthesize:async(id,text,options)=>{
  calls.push([id,text,options.voiceId]);
  return {audio:new Blob([Uint8Array.from(atob('UklGRigAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQQAAAAAAAAA'), c=>c.charCodeAt(0))],{type:'audio/wav'})};
}}};
HTMLMediaElement.prototype.play=async function(){
  Object.defineProperty(this,'paused',{configurable:true,value:false});
  this.dispatchEvent(new Event('playing'));
};
function render(stage){
  flushSync(()=>root.render(<CapabilitiesContext.Provider value={capabilities}>
    <WorldContext.Provider value={{assetUrl:()=>'data:,'}}><StateContext.Provider value={state}>
      {stage?<RuntimeContext.Provider value={runtime}><DrivingStage/></RuntimeContext.Provider>:<KoharuPortrait/>}
    </StateContext.Provider></WorldContext.Provider>
  </CapabilitiesContext.Provider>));
}
function emit(event,data){ for(const fn of subscriptions)fn({event,data}); }
const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
function check(condition,detail){if(!condition)throw Error(detail);}
async function change(value){
  const select=document.querySelector('select');
  select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));await wait();
}
(async()=>{
  render(false);await wait();
  await change('harbor');
  check(saved==='' && document.querySelector('output'),'locked global binding must stay unchanged');
  locked=false;await change('harbor');
  check(saved==='harbor' && document.querySelector('select').value==='harbor','portrait saves global selection');
  render(true);await wait();
  const ids={runId:'r1',messageId:'a1',offset:0};
  const created={...ids,messages:[{id:'u1',role:'user',content:'慢慢向右。'}]};
  emit('run.created',created);
  emit('run.created',created);
  emit('run.delta',{...ids,messages:[{delta:{content:'{"op":"say","text":"好。"}\n{"op":"say","text":"看到了。"}\n'}}]});
  await wait();
  const cards=document.querySelectorAll('.drive-brother');
  check(cards.length===1 && cards[0].textContent.includes('慢慢向右。'),'one passenger card');
  check(getComputedStyle(cards[0]).animationName==='drive-brother-rise','passenger card scrolls up');
  check(JSON.stringify(calls)==='[["speech-connection","好。","warm"]]','only first sister line plays');
  const audio=document.querySelector('audio');
  Object.defineProperty(audio,'ended',{configurable:true,value:true});
  audio.dispatchEvent(new Event('ended'));await wait();
  check(calls.length===2 && calls[1][1]==='看到了。','second line waits for playback end');
  cards[0].dispatchEvent(new Event('animationend',{bubbles:true}));await wait();
  check(!document.querySelector('.drive-brother'),'expired card removed');
  render(false);await wait();await change('');render(true);await wait();
  emit('run.created',created);emit('run.delta',{...ids,messages:[{delta:{content:'{"op":"say","text":"字幕"}\n'}}]});
  await wait();check(!document.querySelector('audio') && calls.length===2,'unbound voice is silent');
  parent.postMessage({title:'passed'},'*');
})().catch(error=>parent.postMessage({title:'failed',error:error.stack},'*'));
