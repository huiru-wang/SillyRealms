import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {componentLoader,componentStores} from '../../src/frame/component-loader';
import {ComponentScopes} from '../../src/stage-host/component-scopes';
import {sessionOperations} from '../../src/stage-host/commands';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import {CommandDirectory} from '../../../../packages/sr-sdk/src/stage/commands';
import {SRAssetProvider} from '../../../../packages/sr-sdk/src/asset-context';
import {loadStageWorld} from '../../src/features/worlds/stage-world';

const wait = () => new Promise(resolve=>setTimeout(resolve,15));
async function run() {
  const life=new AbortController(), commands=new CommandDirectory();
  const scopes=new ComponentScopes('harbor',life.signal);
  const source=(plugin:boolean) => `
    const {useSRAssetUrl,useSRCapabilities,useSRModels,useSRCommand,useSRPlugin}=require('@sillyrealms/sdk');
    exports.default=function Reader({runId}) {
      const capabilities=useSRCapabilities(), models=useSRModels();
      const [path,setPath]=React.useState(null);
      ${plugin ? `const {data}=useSRPlugin();
      React.useEffect(()=>{
        let active=true;
        data.get({scope:'illustration',scopeId:'session',key:runId}).then(row=>{
          if (active && row) setPath(row.value);
        });
        return ()=>{active=false};
      },[runId]);` : ''}
      const src=useSRAssetUrl(path);
      async function draw(caps, models) {
        const references=path ? [{role:'reference',assetPath:path}] : [];
        const page=await models.list({task:path?'image-text-to-image':'text-to-image'});
        const reply=await caps.generateImages({modelConfigId:page.items[0].id,prompt:runId,references});
        const selected=reply.result.images[1];
        ${plugin ? "await data.set({scope:'illustration',scopeId:'session',key:runId,value:selected});" : ''}
        setPath(selected);
      }
      useSRCommand({id:'draw',title:'Draw',execute:call=>draw(call.capabilities,call.models)});
      return React.createElement('section',null,
        React.createElement('button',{onClick:()=>draw(capabilities,models)},runId),
        src && React.createElement('img',{src}));
    };`;
  const world=await loadStageWorld({id:'harbor',contentKey:'v1',version:'1.0.0',specVersion:'0.8',
    info:{id:'harbor',name:'Harbor',characters:[],resources:[]},
    ui:{components:[{id:'Reader',path:'sr-asset://components/Reader.tsx'}],stage_slots:[{id:'reader',component:'Reader',slot:'story.after'}]},
  },life.signal,{origin:'https://app.example',loadComponents:async()=>({code:{Reader:source(false)},errors:{}})});
  const owner='acme/paint', id=owner+'/Panel';
  const modules={...world.modules,code:{...world.modules.code,[id]:source(true)},pluginOwners:{[id]:owner},instances:{[owner]:'instance'}};
  const calls:{data:any; finish:(value:unknown)=>void; signal:AbortSignal}[]=[];
  const saved=new Map<string,{value:string}>();
  const ops=sessionOperations('session','harbor',async (url,options)=>{
    if (url.startsWith('v1/api-model-configs?task=')) return {items:[{id:'drawing'}],hasMore:false,nextCursor:null};
    if(url.startsWith('v1/plugins/'+owner+'/data/')){
      const row=JSON.parse(String(options?.body));
      if(url.includes('/set?')) saved.set(row.key,{value:row.value});
      return {item:saved.get(row.key)??null};
    }
    if (url!=='v1/capabilities/image') throw Error(url);
    return new Promise(resolve=>calls.push({data:JSON.parse(String(options?.body)),finish:resolve,signal:options!.signal!}));
  },scopes);
  const load=componentLoader(modules,(method,input,signal)=>ops.dispatch(method,input,signal??life.signal),
    componentStores(),undefined,scopes.bind(modules),{worldId:'harbor',commands,runtime:new SessionRuntime((method,input,signal)=>ops.dispatch(method,input,signal??life.signal))});
  const WorldReader=load(world.world.ui!.stage_slots![0]!.component), PluginReader=load(id);
  const view=document.createElement('div'), frame=createRoot(view);
  flushSync(()=>frame.render(<SRAssetProvider baseUrl={world.assetBaseUrl}>
    <WorldReader runId="old"/><PluginReader runId="new"/>
  </SRAssetProvider>));
  const buttons=view.querySelectorAll('button');
  for(const button of buttons) button.click();
  await wait();
  if(calls.length!==2) throw Error('missing requests');
  for(const index of [1,0]){
    const {data,finish}=calls[index];
    const expected=index===1?owner:'harbor';
    if ((data.binding.packageId??data.binding.worldId)!==expected || data.modelConfigId!=='drawing') throw Error('wrong binding or model');
    const prefix=index===1?'plugins/'+owner:'assets';
    finish({result:{images:['sr-asset://'+prefix+'/1.png','sr-asset://'+prefix+'/'+data.prompt+'/2.png']}});
    await wait();
    if(!view.querySelectorAll('section')[index].querySelector('img')?.src.endsWith('/'+data.prompt+'/2.png')) throw Error('wrong result');
  }
  const entry=commands.read().find(item=>item.owner.kind==='plugin')!;
  const pending=commands.execute(entry,'').catch(()=>{});
  buttons[0].click();
  await wait();
  for(const {data} of calls.slice(2)){
    if (!data.references[0].assetPath.endsWith('/'+data.prompt+'/2.png')) throw Error('wrong reference in follow-up');
  }
  if(calls.length!==4) throw Error('missing follow-up');
  frame.unmount();
  await pending;
  if(calls.slice(2).some(call=>!call.signal.aborted)) throw Error('request outlived component or command');
  const reopened=createRoot(view);
  flushSync(()=>reopened.render(<SRAssetProvider baseUrl={world.assetBaseUrl}><PluginReader runId="new"/></SRAssetProvider>));
  await wait();
  if(!view.querySelector('img')?.src.endsWith('/new/2.png') || calls.length!==4) throw Error('saved result missing on remount');
  reopened.unmount();
  life.abort();
}
run().then(()=>{document.title='passed';},error=>{
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack??error);
});
