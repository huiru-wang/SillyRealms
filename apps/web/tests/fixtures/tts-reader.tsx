import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {componentLoader,componentStores} from '../../src/frame/component-loader';
import {ComponentScopes} from '../../src/stage-host/component-scopes';
import {sessionOperations} from '../../src/stage-host/commands';
import {ResourceOriginContext} from '../../../../packages/sr-sdk/src/asset-context';

async function run() {
  const life = new AbortController();
  const scopes = new ComponentScopes('harbor',life.signal);
  const owner = 'sillyrealms/tts';
  const id = owner + '/Reader';
  const modules = {code:{[id]:`
    const {useSRAssetUrl,useSRCapabilities}=require('@sillyrealms/sdk');
    exports.default=function Reader({text}) {
      const caps=useSRCapabilities(), [path,setPath]=React.useState(null);
      const src=useSRAssetUrl(path);
      return React.createElement('section',null,
        React.createElement('button',{onClick:async () => {
          const reply=await caps.tts({modelConfigId:'voice',text});
          setPath(reply.result.audio);
        }},text),
        src && React.createElement('audio',{controls:true,preload:'none',src}));
    };`},errors:{},pluginOwners:{[id]:owner},instances:{[owner]:'instance'}};
  const calls = new Map<string,{finish:(data:unknown)=>void; signal:AbortSignal}>();
  const ops = sessionOperations('session','harbor',async (url,options) => {
    const data = JSON.parse(String(options?.body));
    if (url !== 'v1/capabilities/tts' || data.binding.packageId !== owner ||
      data.binding.componentId !== 'Reader' || data.sessionId !== 'session') throw Error('wrong binding');
    return new Promise(resolve => calls.set(data.text,{finish:resolve,signal:options!.signal!}));
  },new Set([owner]),scopes);
  const Reader = componentLoader(modules,(method,input,signal)=>ops.dispatch(method,input,signal ?? life.signal),
    componentStores(),undefined,scopes.bind(modules))(id);
  const view = document.createElement('div');
  const root = createRoot(view);
  flushSync(() => root.render(<ResourceOriginContext.Provider value="https://app.example">
    <Reader text="first"/><Reader text="second"/>
  </ResourceOriginContext.Provider>));
  for (const button of view.querySelectorAll('button')) button.click();
  for (const text of ['second','first']) {
    calls.get(text)!.finish({invocationId:text,result:{audio:'sr-asset://plugins/'+owner+'/'+text+'.wav'}});
    await new Promise(resolve => setTimeout(resolve,25));
    const element = view.querySelectorAll('section')[text === 'first' ? 0 : 1]?.querySelector('audio');
    if (!element?.controls || !element.src.endsWith('/'+text+'.wav')) throw Error('wrong audio for '+text);
  }
  view.querySelector('button')!.click();
  root.unmount();
  if (!calls.get('first')?.signal.aborted) throw Error('Reader unmount left a live request');
  life.abort();
}
run().then(() => {document.title='passed';},error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
