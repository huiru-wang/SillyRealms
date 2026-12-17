import {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ManagementProvider} from '../../src/app/ManagementData';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import type {Session} from '../../src/features/sessions/types';
import type {SessionPatch} from '../../src/features/sessions/client';
import {ComposerModelSelect} from '../../src/stage-host/ComposerModelSelect';
import '../../src/styles/reset.css';
import '../../src/styles/tokens.css';
import '../../src/styles/components.css';

function session(model: string | null, thinkingLevel: Session['runtimeConfig']['thinkingLevel']=null): Session {
  return {id:'s', worldId:'w', worldName:'World', cover:null, title:null, updatedAt:0,
    userCharacterId:'user', tipEntryId:null,
    runtimeConfig:{thinkingLevel,apiModelConfigId:model, agentId:'narrative',openingId:'start', fontSize:16}};
}

function Picker({initial, port}:{initial:string|null; port:MessagePort}) {
  const [item, setItem] = useState(() => session(initial));
  return <ComposerModelSelect session={item} ready port={port} disabled={false} onSaved={setItem}/>;
}

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  const root = createRoot(document.querySelector('#root')!);
  const {port1, port2} = new MessageChannel();
  let modelAvailable=false;
  port2.onmessage = ({data}) => {
    if (data.type === 'model-locate') port2.postMessage({type:'model-anchor', rect:{x:6,y:220,width:160,height:32}});
    if (data.type === 'model-availability') modelAvailable=data.available;
  };
  port1.start();
  const patches: SessionPatch[] = [];
  const savedName='叙事专用 · DeepSeek V4.1 Flash · '+'ProductionConfiguration'.repeat(5)+' · 华东';
  let list = ['latest', 'saved', 'default'];
  let defaultId: string | null = 'default';
  let resolveLastPage: () => void;
  let lastPage: Promise<void>;
  let mount = 0, binding:string|null=null, rejectNext=false;
  let slowPatch:Promise<void>|undefined;

  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    let data;
    if (url.pathname.endsWith('/app-settings')) {
      data = {item:{defaultApiModelConfigId:defaultId, locale:'zh-CN',  coverMosaicDensity:24}};
    } else if(url.pathname.endsWith('/agent-definitions/options')) {
      if(url.search!=='?limit=100')throw Error('Unexpected preset options parameters');
      data={items:[
        {id:'dialogue',name:'Tales',isDefault:false,editable:true,updatedAt:30},
        {id:'narrative',name:'Story',isDefault:true,editable:false,updatedAt:20},
        {id:'poetry',name:'Poetry',isDefault:false,editable:true,updatedAt:10},
      ],hasMore:false,nextCursor:null};
    } else if (url.pathname.endsWith('/options/text')) {
      const second = url.searchParams.has('cursor');
      if (second) await lastPage;
      const ids = second ? list.slice(1) : list.slice(0,1);
      data = {items:ids.map(id => ({id,name:id==='saved'?savedName:id,providerId:'test',modelId:id})), hasMore:!second, nextCursor:second ? null : 'next'};
    } else if (init?.method === 'PATCH') {
      const patch: SessionPatch = JSON.parse(String(init.body));
      patches.push(patch);
      await slowPatch;
      if(rejectNext){
        rejectNext=false;
        return Response.json({success:false,errorCode:'SESSION_WRITE_LOCKED',errorMessage:'Busy',data:null},{status:409});
      }
      binding=patch.runtimeConfig!.apiModelConfigId??binding;
      const item=session(binding,patch.runtimeConfig!.thinkingLevel);
      item.runtimeConfig.agentId=patch.runtimeConfig!.agentId??'narrative';
      data = {item};
    } else if(url.pathname.includes('/api-model-configs/')){
      const id=url.pathname.split('/').at(-1);
      data={item:{id,name:id==='saved'?savedName:id,thinkingLevels:id==='saved'?['off','medium','high']:['off']}};
    } else if(url.pathname.endsWith('/sessions/s')){
      const item = session(binding);
      data={item};
    } else {
      throw Error('Unexpected URL '+url.pathname);
    }
    return Response.json({success:true, errorCode:null, errorMessage:'', data});
  };

  const trigger=()=>document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]:last-of-type')!;
  const slider=()=>document.querySelector<HTMLInputElement>('input[type="range"]')!;
  const click=async(el:HTMLElement)=>{await act(async()=>el.click());};
  async function waitFor(check: () => boolean, description: string) {
    for (let i=0; i<50; i++) {
      if (check()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    throw Error('Timed out waiting for '+description);
  }
  async function enter(initial: string | null) {
    patches.length = 0;
    binding=initial;
    lastPage = new Promise(resolve => { resolveLastPage = resolve; });
    await act(async () => root.render(<NotificationProvider><ManagementProvider key={++mount}>
      <Picker initial={initial} port={port1}/>
    </ManagementProvider></NotificationProvider>));
    await waitFor(() => !!trigger(), 'the anchored picker');
    if (patches.length || !trigger().disabled) throw Error('Used incomplete model options');
    await act(async () => resolveLastPage());
    await waitFor(() => list.length ? !trigger().disabled : trigger().textContent === '暂无文本模型', 'the loaded picker');
  }

  await enter('saved');
  await waitFor(()=>trigger().textContent===savedName+'默认','saved capability');
  if(patches.length)throw Error('Rewrote saved model');
  await click(trigger());
  const bounds=document.querySelector('[role="dialog"]')!.getBoundingClientRect();
  if(bounds.width<=0||bounds.left<0||bounds.right>innerWidth||bounds.top<0||bounds.bottom>trigger().getBoundingClientRect().top)throw Error('Popover must fit above composer');
  const link=document.querySelector<HTMLButtonElement>('[data-model-link]')!;
  function checkName(button:HTMLButtonElement) {
    const text=button.querySelector('span')!;
    if(button.title!==savedName || text.textContent!==savedName || text.scrollWidth<=text.clientWidth ||
      getComputedStyle(text).textOverflow!=='ellipsis') throw Error('Long configuration name should be truncated visually and available in full');
  }
  checkName(trigger());
  checkName(link);
  const reset=document.querySelector<HTMLButtonElement>('button[aria-label="恢复模型默认"]')!;
  const value=slider().parentElement!.nextElementSibling!;
  if(value.textContent!=='默认')throw Error('Unexpected default depth label');
  const track=slider().getBoundingClientRect();
  if(link.getBoundingClientRect().right>reset.getBoundingClientRect().left ||
    reset.getBoundingClientRect().right>bounds.right || reset.getBoundingClientRect().bottom>track.top ||
    track.right>value.getBoundingClientRect().left)throw Error('Long name displaced a composer control');
  const drag=async(index:number)=>{
    await act(async()=>{
      const input=slider();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,String(index));
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
  };
  await drag(3);
  await waitFor(()=>!modelAvailable,'send disabled during drag');
  if(slider().getBoundingClientRect().width!==track.width)throw Error('Track width changed during drag');
  if(patches.length||slider().getAttribute('aria-valuetext')!=='高')throw Error('Drag must only preview');
  let finishPatch!:()=>void;
  slowPatch=new Promise(resolve=>{finishPatch=resolve;});
  await act(async()=>{slider().dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));});
  if(modelAvailable||!slider().disabled)throw Error('Send enabled before persistence');
  await act(async()=>{finishPatch();});
  slowPatch=undefined;
  await waitFor(()=>patches.length===1&&trigger().textContent===savedName+'高'&&modelAvailable,'committed depth');
  if(patches[0].expectedModelConfigId!=='saved'||patches[0].runtimeConfig?.thinkingLevel!=='high')throw Error('Wrong depth patch');
  await click(document.querySelector('button[aria-label="恢复模型默认"]')!);
  await waitFor(()=>patches.length===2&&trigger().textContent===savedName+'默认','reset depth');
  rejectNext=true;
  await drag(1);
  await act(async()=>{slider().dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true}));});
  await waitFor(()=>patches.length===3&&slider()?.value==='0','failed update rollback');
  if(patches[2].runtimeConfig?.thinkingLevel!=='off')throw Error('Explicit off lost');
  await click(document.querySelector('button[data-model-link]')!);
  checkName(document.querySelector<HTMLButtonElement>('button[aria-current="true"]')!);
  const latest=[...document.querySelectorAll<HTMLButtonElement>('button[aria-current]')].find(b=>b.textContent==='latest')!;
  await click(latest);
  await waitFor(()=>patches.length===4&&trigger().textContent==='latest','manual model selection');
  await waitFor(()=>!document.querySelector('[role="dialog"]'),'closed single-level picker');
  if(patches[3].onlyIfModelUnset)throw Error('Manual selection was conditional');
  const presets=document.querySelector<HTMLButtonElement>('button[aria-label^="预设"]')!;
  if(!presets || presets.title!=='Story' || getComputedStyle(presets.querySelector('span')!).display!=='none')throw Error('Narrow preset trigger lacks a label or icon-only mode');
  await click(presets);
  const choices=()=>document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-current]');
  if(document.querySelector('[role="dialog"] input,[role="dialog"] [role="group"]') ||
    [...choices()].map(b=>b.textContent).join(',')!=='Tales,Story,Poetry')throw Error('Expected a flat list in descending update order');
  if(document.activeElement!==choices()[1]||!choices()[1].querySelector('svg[aria-label="默认"]') ||
    choices()[1].getAttribute('aria-current')!=='true')throw Error('Selected preset must be focused and marked');
  await act(async()=>{choices()[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));});
  if(document.activeElement!==choices()[2])throw Error('Arrow key did not reach the next preset');
  slowPatch=new Promise(resolve=>{finishPatch=resolve;});
  await click(choices()[2]);
  await waitFor(()=>!modelAvailable && trigger().disabled && presets.disabled,'saving preset');
  if(JSON.stringify(patches[4])!==JSON.stringify({expectedAgentId:'narrative',runtimeConfig:{agentId:'poetry'}}))throw Error('Preset change overwrote unrelated settings');
  await act(async()=>{finishPatch();});
  slowPatch=undefined;
  await waitFor(()=>modelAvailable&&!presets.disabled,'preset saved');
  await click(presets);
  if(choices()[2].getAttribute('aria-current')!=='true'||document.activeElement!==choices()[2]||
      !choices()[1].querySelector('svg[aria-label="默认"]'))throw Error('Current and default marks diverged');
  await enter(null);
  await waitFor(()=>patches.length===1&&trigger().textContent==='default','auto selection');
  if(!patches[0].onlyIfModelUnset)throw Error('Auto selection must preserve concurrent changes');
  defaultId=null;
  await enter(null);
  await waitFor(()=>patches.length===1&&trigger().textContent==='latest','fallback selection');
  await enter('missing');
  if(patches.length)throw Error('Must not overwrite retired binding');
  list=[];
  await enter(null);
  if(!trigger().disabled)throw Error('Empty picker must be disabled');
  await act(async () => root.unmount());
  port1.close();
  port2.close();
}

run().then(() => document.title='passed', error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
