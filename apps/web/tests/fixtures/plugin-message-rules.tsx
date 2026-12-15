import React from 'react';
import {EditorView} from '@codemirror/view';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {stageRoot} from '../../src/frame/StageRoot';
import {FrameStartup} from '../../src/frame-startup';
import {loadStagePackage} from '../../src/features/worlds/stage-package';

async function run(){
  const check=(value:unknown,label:string)=>{if(!value)throw Error(label);};
  const rule=(pattern:string,text?:string)=>({id:'shared',roles:['assistant'],pattern,
    replacement:text?{type:'markdown',text}:{type:'component',component:'Mark'}});
  const pkg=(packageId:string,index:number,pattern:string)=>({
    packageId,instance:packageId+index,exports:['Mark','Unused'],extensions:[],
    items:[{id:'Mark',component:SOURCES[index]},{id:'Unused',component:'no default export'}],
    rules:[rule(pattern)],
  });
  const text={packageId:'test/text',instance:'text1',items:[],exports:[],extensions:[],rules:[rule('T','text')]};
  const first=pkg('test/a',0,'W|A'),second=pkg('test/b',1,'A|B');
  const load=(catalog:any[],count=1)=>loadStagePackage(undefined,[],true,catalog,count);
  const initial=await load([second,text,first]);
  check(initial.instances!['test/text']==='text1','missing text-only instance');
  check(Object.keys(initial.code).length===2&&!Object.keys(initial.errors).length,'compile only referenced modules');
  const limited=await load([second,text,first],99);
  check(limited.messageRules?.length===1&&limited.code['test/a/Mark'],'world budget and package order');
  const runtimeConfig={narrativePresetId:'a',apiModelConfigId:null,thinkingLevel:null,fontSize:16,
    narrativePreset:{id:'a',source:'test/a',name:'A',type:'narrative',description:null,revision:1}};
  const world=`const {SR}=require('@sillyrealms/sdk');
    exports.default=function World(){
      return React.createElement(SR.MessageBody,{message:{id:'m',role:'assistant',content:'W A B T \u0060A\u0060'},runId:'r'});
    }`;
  const {port1,port2}=new MessageChannel();
  const stage=stageRoot({main:'World',world:{id:'w',name:'Stage',characters:[],resources:[]},
    modules:{...initial,code:{...initial.code,World:world,Mark:"exports.default=()=>React.createElement('i',null,'world')"}},
    rules:[rule('W')],imports:[],assetBaseUrl:null,debug:false},true,new FrameStartup(),port1,
    async()=>({items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null}),runtimeConfig);
  const root=createRoot(document.getElementById('root')!);
  flushSync(()=>root.render(stage.element));
  const editor=document.querySelector('[role=combobox]')!;
  check(editor,'missing composer');
  const view=EditorView.findFromDOM(editor)!;
  view.dispatch({changes:{from:0,insert:'draft'}});
  async function expectBody(expected:string){
    let actual='';
    for(let i=0;i<60;i++){
      await new Promise(resolve=>setTimeout(resolve,20));
      actual=document.querySelector('.sr-message-markdown')?.textContent?.replace(/\s/g,'')??'';
      if(actual===expected)return;
    }
    throw Error('expected '+expected+', got '+actual);
  }
  async function update(catalog:any[]){
    const modules=await load(catalog);
    stage.receive({type:'plugins',modules,componentScopes:{}});
  }
  await expectBody('worldfirst-Asecond-BtextA');
  const rendered = () => document.querySelector('.sr-message-markdown b')?.getAttribute('data-revision');
  check(rendered()==='1','initial configuration in message component');
  flushSync(()=>stage.receive({type:'session-config',value:{...runtimeConfig,
    narrativePreset:{...runtimeConfig.narrativePreset,revision:2}}}));
  check(rendered()==='2','same preset updated in place');
  flushSync(()=>stage.receive({type:'connection',connected:false}));
  check(rendered()===null,'configuration cleared on disconnect');
  flushSync(()=>stage.receive({type:'connection',connected:true}));
  flushSync(()=>stage.receive({type:'session-config',value:runtimeConfig}));
  check(rendered()==='1','configuration restored after reconnect');
  await update([{...text,instance:'text2',rules:[rule('T','changed')]}]);
  await expectBody('worldABchangedA');
  await update([pkg('test/a',2,'A')]);
  await expectBody('worldreloaded-ABTA');
  await update([]);
  await expectBody('worldABTA');
  check(document.querySelector('[role=combobox]')===editor&&view.state.doc.toString()==='draft','lost draft');
  root.unmount();stage.close();port1.close();port2.close();
}
run().then(()=>document.title='passed',e=>{document.title='failed';document.querySelector('#result')!.textContent=e.stack??String(e);});
