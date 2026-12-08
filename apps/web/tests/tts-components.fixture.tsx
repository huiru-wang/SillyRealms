import React from 'react';
import '../src/frame/inline-root.css';
import '../src/styles/tokens.css';
import '../src/styles/components.css';
import '../../../data/initial/interface-themes/neutral-gray/theme.css';
import '../../../data/initial/interface-themes/warm-white/theme.css';
import {CapabilitiesContext,useSRCapabilities} from '../../../packages/sr-sdk/src/stage/context';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createModuleLoader} from '../../../packages/sr-ui-compiler/src/loader';
import {createCapabilities} from '../../../packages/sr-sdk/src/stage/capabilities';
import {pluginView,stateAPI} from '../../../packages/sr-sdk/src/stage/component-api';

const bindings = {global:{captain:null,mate:null},session:{captain:null,mate:null}};
const profiles = new Map();
let calls=0, lists=0, scope='global', actor='captain', locked=false;
document.documentElement.lang='en';
document.documentElement.classList.add(TTS_THEME);
const voice = {id:'voice',name:'Studio',providerId:'test',modelId:'one',tts:{probe:{voiceId:'warm'},outputs:{sync:[{format:'wav'}]},
  parameters:{properties:{voiceId:{enum:['warm','bright']}}}}};
async function command(method,data) {
  if (method==='plugin.kv.list') return {items:[...profiles].map(([key,value])=>({key,value}))};
  if (method==='plugin.kv.get') return {value:profiles.get(data.key)};
  if (method==='plugin.kv.set') {profiles.set(data.key,data.value);return;}
  if (method==='models.list') {
    lists++;
    return data.cursor ? {items:[voice],nextCursor:null} : {items:[],nextCursor:'next'};
  }
  if (method==='state.update') {
    if (locked) return [{success:false,error:'STATE_WRITE_LOCKED'}];
    const {path,value}=data.updates[0];bindings[data.target.scope][path]=value;
    return [{success:true}];
  }
  if (method==='tts.synthesize') {
    if (data.modelConfigId!=='voice' || data.option.voiceId!=='warm') throw Error('wrong voice');
    calls++;
    return {mode:'sync',audio:new Blob([Uint8Array.from(atob('UklGRigAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQQAAAAAAAAA'), c=>c.charCodeAt(0))],{type:'audio/wav'})};
  }
  throw Error(method);
}
const capabilities=createCapabilities(command,command), plugin=pluginView(command,'sillyrealms/tts'), state=stateAPI(command);
const sdk={useSRCapabilities, useSRPlugin:()=>plugin, SR:{ErrorNotification:({message})=><span>{message}</span>}};
const load=createModuleLoader(TTS_COMPILED,{}, {react:React,'@sillyrealms/sdk':sdk},
  (source,module,require)=>new Function('module','exports','require',source)(module,module.exports,require));
const Settings=load('Setting'), Profiles=load('VoiceProfiles'), Player=load('SpeechPlayer');
const root=createRoot(document.getElementById('root'));
let plays=0;
// Deterministic media transport; exercise the plugin's real HTML media event handlers.
HTMLMediaElement.prototype.play=async function(){
  plays++; Object.defineProperty(this,'paused',{configurable:true,value:false});
  this.dispatchEvent(new Event('playing'));
};
HTMLMediaElement.prototype.pause=function(){
  Object.defineProperty(this,'paused',{configurable:true,value:true});
  this.dispatchEvent(new Event('pause'));
};
const render = node => flushSync(()=>root.render(node && <CapabilitiesContext.Provider value={capabilities}>{node}</CapabilitiesContext.Provider>));
const tick=()=>new Promise(resolve=>setTimeout(resolve,30));
function check(ok,message){if(!ok)throw Error(message);}
function button(label){return [...document.querySelectorAll('button')].find(el=>el.textContent===label);}
async function input(el,value) {
  const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set;
  setter.call(el,value);
  el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
  await tick();
}
(async()=>{
  render(<Settings/>); await tick();
  check(lists===2,'model pagination');
  const layout=document.querySelector('.voice-layout');
  check(layout.scrollWidth<=layout.clientWidth+1,'horizontal overflow');
  const editor=document.querySelector('.voice-editor'), saved=document.querySelector('.voice-saved');
  check(window.parent!==window,'expected sandboxed frame');
  check(saved.getBoundingClientRect().top >= editor.getBoundingClientRect().bottom,'saved list below editor');
  check(saved.textContent.includes('No saved profiles yet'),'initial empty list');
  const columns=getComputedStyle(document.querySelector('.voice-params')).gridTemplateColumns.split(' ').length;
  check(columns===(TTS_THEME==='theme-dark'?1:2),'responsive layout');
  check(!!getComputedStyle(layout).getPropertyValue('--text').trim(),'theme colors');
  await input(document.querySelector('form input'),'Captain');
  await input(document.querySelector('form select'),'voice');
  button('Save profile').click();await tick();
  check(profiles.size===1,'profile saved');
  button('Audition').click();await tick();
  button('Replay').click();await tick();button('Replay').click();await tick();
  check(calls===1 && plays===3,`replay must reuse audio (calls=${calls}, plays=${plays})`);
  render(null);render(<Settings/>);await tick();
  const row=document.querySelector('.voice-list button');
  check(row?.querySelector('strong').textContent==='Captain' && button('Replay').disabled,'reopening restores profiles only');
  row.click(); await tick();
  const name=document.querySelector('form input');
  check(name.value==='Captain' && document.querySelector('form select').value==='voice','select restores saved fields');
  await input(name,'Captain Two');
  button('Save profile').click(); await tick();
  check(profiles.size===1 && document.querySelector('.voice-list strong').textContent==='Captain Two','edit updates one saved profile');
  button('New profile').click(); await tick();
  check(name.value==='' && profiles.size===1,'new draft preserves saved list');
  let control;
  function Author({hidden}) {
    const [id,setId]=React.useState(null);
    return <>
      <Profiles value={id} onChange={async value=>{
        const [receipt]=await state.update({scope},[{path:actor,value}]);
        if(receipt.success)setId(value);
      }}/>
      <Player profileId={id} text="hello" controls={hidden?'hidden':undefined} onReady={handle=>{control=handle;}}>
        {({play})=><button onClick={()=>play()}>Read line</button>}
      </Player>
    </>;
  }
  for(const selected of ['global','session']){
    scope=selected;const hidden=scope==='session';actor=hidden?'mate':'captain';
    render(<Author key={scope} hidden={hidden}/>);await tick();
    const id=[...profiles.keys()][0].slice('profile.'.length);
    locked=true;await input(document.querySelector('select'),id);
    check(bindings[scope][actor]===null,'rejected state receipt');
    locked=false;await input(document.querySelector('select'),id);
    check(bindings[scope][actor]===id,'scope binding '+scope);
    if(hidden){check(!button('Read line'),'hidden controls');await control.play();}
    else button('Read line').click();
    await tick();check(control.getSnapshot().hasAudio,'author playback '+scope);
    document.documentElement.toggleAttribute('data-preview-inactive',true);await tick();
    check(!control.getSnapshot().hasAudio,'release hidden audio');
    document.documentElement.removeAttribute('data-preview-inactive');
  }
  render(null);check(control===null,'release controller');
  parent.postMessage({title:'passed'},'*');
})().catch(error=>parent.postMessage({title:'failed',error:error.stack},'*'));
