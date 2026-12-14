import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {RuntimeContext,StateContext,CapabilitiesContext} from '../../../packages/sr-sdk/src/stage/context';
import DrivingStage from 'driving-stage';

const root=createRoot(document.getElementById('root'));
const subscriptions=new Set();
const state={
  query:async(_target,paths)=>paths.map(path=>({path,value:
    path==='xiaohePersonality'?'careful':path==='lessonScene'?'harbor':{}})),
  update:async()=>[{success:true}],
};
const runtime={state,status:'idle',connected:true,latestRunId:null,watch:()=>()=>{},runs:{},
  events:{subscribe:(names,fn)=>{
    const listener=e=>{if(names.includes(e.event))fn(e);};
    subscriptions.add(listener);return ()=>subscriptions.delete(listener);
  }}};
function emit(event,data){ for(const fn of subscriptions)fn({event,data}); }
const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
function check(condition,detail){if(!condition)throw Error(detail);}
(async()=>{
  flushSync(()=>root.render(<StateContext.Provider value={state}>
    <RuntimeContext.Provider value={runtime}><CapabilitiesContext.Provider value={{models:{}}}><DrivingStage/></CapabilitiesContext.Provider></RuntimeContext.Provider>
  </StateContext.Provider>));await wait();
  const ids={runId:'r1',messageId:'a1',offset:0};
  const created={...ids,messages:[{id:'u1',role:'user',content:'慢慢向右。'}]};
  emit('run.created',created);
  emit('run.created',created);
  emit('run.delta',{...ids,messages:[{delta:{content:'{"op":"say","text":"好。"}\n{"op":"say","text":"看到了。"}\n'}}]});
  await wait();
  const cards=document.querySelectorAll('.drive-brother');
  check(cards.length===1 && cards[0].textContent.includes('慢慢向右。'),'one passenger card');
  check(getComputedStyle(cards[0]).animationName==='drive-brother-rise','passenger card scrolls up');
  cards[0].dispatchEvent(new Event('animationend',{bubbles:true}));await wait();
  check(!document.querySelector('.drive-brother'),'expired card removed');
  parent.postMessage({title:'passed'},'*');
})().catch(error=>parent.postMessage({title:'failed',error:error.stack},'*'));
