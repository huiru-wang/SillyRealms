import {TurnActions,type TurnPanel} from './turn-actions.js';
import {TurnDialog} from './copy-dialog.js';
import {useState,useSyncExternalStore} from 'react';
import type {RunView} from '@sillyrealms/contracts/session-events';
import '../ui/styles/tokens.css';
import '../ui/styles/buttons.css';
import '../ui/markdown/default.css';
import {applyLocale} from '../ui/i18n/instance.js';
import {installTooltips} from '../ui/index.js';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {RuntimeContext,OwnerContext,useLive} from '@sillyrealms/sdk/runtime';
import type {Boot,FrameReply,StageUpdate,SidebarLayout} from '@sillyrealms/contracts/frame';
import {controls} from './controls.js';
import {connect} from './channel.js';
import {state,type State} from './state.js';
import {loader} from './loader.js';
import {Layout} from './layout.js';
import {Dynamic} from './extensions.js';
import {Boundary,Bound} from './boundaries.js';

const root=createRoot(document.getElementById('root')!);
const load=loader();
const life=new AbortController();
installTooltips(life.signal);
const channel=connect(receive);
let starting:Promise<void>|undefined;
let storyExpansion:Extract<Boot,{kind:'session'}>['storyExpansion'];
let layouts:SidebarLayout[]=[],storyAfterSelection='',storyRunAsideSelection='';
let app:State|undefined;
window.addEventListener('pagehide',()=>{root.unmount();life.abort();},{once:true});
const owner={providerId:'platform',scope:'platform',ownerId:'',ownerKind:'platform' as const,signal:life.signal};
async function render(stage:StageUpdate,store:State){
  const {runtime}=store;
  runtime.mount=item=><Dynamic {...item}/>;
  runtime.renderActions=run=><Actions run={run} store={store}/>;
  flushSync(()=>{
    store.update(stage);
    root.render(<RuntimeContext.Provider value={runtime}><OwnerContext.Provider value={owner}>
      <Layout storyExpansion={storyExpansion} layouts={layouts} storyAfterSelection={storyAfterSelection} storyRunAsideSelection={storyRunAsideSelection} state={store} stage={stage} send={channel.send}/>
    </OwnerContext.Provider></RuntimeContext.Provider>);
  });
}
async function start(boot:Boot){
  await applyLocale(boot.locale);
  document.documentElement.dataset.surface=boot.kind;
  if(boot.theme){
    const style=document.createElement('style');style.textContent=boot.theme.frame;document.head.append(style);
    document.documentElement.style.colorScheme=boot.theme.mode;
    document.documentElement.dataset.theme=boot.theme.mode;
    document.documentElement.dataset.themeId=boot.theme.id;
    document.documentElement.classList.add('theme-'+boot.theme.mode);
    for(const [k,v] of Object.entries(boot.theme.colors))document.documentElement.style.setProperty('--'+k,v);
    if(boot.theme.reading){const reader=document.createElement('style');reader.textContent=boot.theme.reading;document.head.append(reader);}
  }
  const store=app=state(boot,channel);
  if(boot.kind==='session'){
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&!document.querySelector('dialog[open]'))
        channel.send({type:'stage.escape'});
    },{signal:life.signal});
    storyExpansion=boot.storyExpansion;
    layouts=boot.layouts;
    storyAfterSelection=boot.storyAfterSelection??'';
    storyRunAsideSelection=boot.storyRunAsideSelection??'';
    await render(boot.stage,store);
  }else {
    const content=document.getElementById('root')!;
    const size=new ResizeObserver(()=>channel.send({type:'content.height',height:content.getBoundingClientRect().height}));
    size.observe(content);
    life.signal.addEventListener('abort',()=>size.disconnect(),{once:true});
    const find=await load.batch(boot.files,()=>boot.catalog??boot.files);
    const loaded=find(boot.files[0]!.providerId,boot.entry);
    if(!loaded)throw Error('COMPONENT_NOT_FOUND');
    root.render(<RuntimeContext.Provider value={store.runtime}><Boundary fallback={<p>组件渲染失败</p>}>
      <Bound loaded={loaded}/></Boundary></RuntimeContext.Provider>);
  }
  channel.send({type:'connected'});
}
async function receive(msg:FrameReply){
  if(msg.type==='init'){
    if(!starting)starting=start(msg.data as Boot).catch(e=>{console.error(e);root.render(<p role="alert">无法加载组件</p>);});
    return;
  }
  await starting;
  if(!app||life.signal.aborted)return;
  if(msg.type==='ui.locate'||msg.type==='ui.retry')controls.receive(msg);
  if(msg.type==='notification')app.notify({provider:msg.provider,event:msg.event,data:msg.data});
  if(msg.type==='disconnected'){
    app.disconnect();
    life.abort();
    root.unmount();
  }
  if(msg.type==='stage'&&msg.data.view.sessionId===app.runtime.read().view?.sessionId)
    void render(msg.data,app).catch(app.runtime.report);
}

function Actions({run,store}:{run:RunView;store:State}){
  const {status,latestRunId}=useLive();
  const busy=useSyncExternalStore(store.changes,()=>store.submit.read().busy);
  const latest=latestRunId===run.id;
  const eligible=latest&&run.messages.some(m=>m.role==='user');
  const [panel,open]=useState<TurnPanel|null>(null);
  if(run.finishedAt===null)return null;
  return <><TurnActions run={run} latest={latest} open={open} disabled={busy||status!=='idle'}
    {...eligible&&{regenerate:()=>void store.submit.regenerate(run)}}/>{panel&&<TurnDialog panel={panel} close={()=>open(null)}/>}</>;
}
