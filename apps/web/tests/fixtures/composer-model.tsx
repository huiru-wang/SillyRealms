import {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ManagementProvider} from '../../src/app/ManagementData';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import type {Session} from '../../src/features/sessions/types';
import type {SessionPatch} from '../../src/features/sessions/client';
import {ComposerModelSelect} from '../../src/stage-host/ComposerModelSelect';

function session(model: string | null): Session {
  return {id:'s', worldId:'w', worldName:'World', cover:null, title:null, updatedAt:0,
    userCharacterId:'user', tipEntryId:null,
    runtimeConfig:{apiModelConfigId:model, narrativePresetId:'preset', replyAssistGoal:'', fontSize:16}};
}

function Picker({initial, port}:{initial:string|null; port:MessagePort}) {
  const [item, setItem] = useState(() => session(initial));
  return <ComposerModelSelect session={item} ready port={port} disabled={false} onSaved={setItem}/>;
}

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  const root = createRoot(document.querySelector('#root')!);
  const {port1, port2} = new MessageChannel();
  port2.onmessage = ({data}) => {
    if (data.type === 'model-locate') port2.postMessage({type:'model-anchor', rect:{x:0,y:0,width:160,height:32}});
  };
  port1.start();
  const patches: SessionPatch[] = [];
  let list = ['latest', 'saved', 'default'];
  let defaultId: string | null = 'default';
  let resolveLastPage: () => void;
  let lastPage: Promise<void>;
  let mount = 0;

  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    let data;
    if (url.pathname.endsWith('/app-settings')) {
      data = {item:{defaultApiModelConfigId:defaultId, locale:'zh-CN', defaultPresetId:null, coverMosaicDensity:24}};
    } else if (url.pathname.endsWith('/options/text')) {
      const second = url.searchParams.has('cursor');
      if (second) await lastPage;
      const ids = second ? list.slice(1) : list.slice(0,1);
      data = {items:ids.map(id => ({id,name:id})), hasMore:!second, nextCursor:second ? null : 'next'};
    } else if (init?.method === 'PATCH') {
      const patch: SessionPatch = JSON.parse(String(init.body));
      patches.push(patch);
      data = {item:session(patch.runtimeConfig!.apiModelConfigId!)};
    } else {
      throw Error('Unexpected URL '+url.pathname);
    }
    return Response.json({success:true, errorCode:null, errorMessage:'', data});
  };

  const select = () => document.querySelector<HTMLSelectElement>('select')!;
  async function waitFor(check: () => boolean, description: string) {
    for (let i=0; i<50; i++) {
      if (check()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    throw Error('Timed out waiting for '+description);
  }
  async function enter(initial: string | null) {
    patches.length = 0;
    lastPage = new Promise(resolve => { resolveLastPage = resolve; });
    await act(async () => root.render(<NotificationProvider><ManagementProvider key={++mount}>
      <Picker initial={initial} port={port1}/>
    </ManagementProvider></NotificationProvider>));
    await waitFor(() => !!select(), 'the anchored picker');
    if (patches.length || !select().disabled) throw Error('Used incomplete model options');
    await act(async () => resolveLastPage());
    await waitFor(() => list.length ? !select().disabled : select().selectedOptions[0]?.textContent === '暂无文本模型', 'the loaded picker');
  }
  function checkSelected(id: string, writes: number) {
    if (select().value !== id || patches.length !== writes) throw Error('Expected '+id+' and '+writes+' writes, got '+select().value+' and '+JSON.stringify(patches));
  }

  await enter('saved');
  checkSelected('saved', 0);
  if (document.querySelector('[role=combobox]')?.textContent !== 'saved' ||
    select().options[3]?.textContent !== 'default') throw Error('Expected plain model names in the picker');
  await act(async () => {
    select().value = 'latest';
    select().dispatchEvent(new Event('change', {bubbles:true}));
  });
  await waitFor(() => !select().disabled && select().value === 'latest', 'the saved manual choice');
  checkSelected('latest', 1);
  if (patches[0].onlyIfModelUnset) throw Error('Manual selection was conditional');
  await enter('latest');
  checkSelected('latest', 0);
  await enter(null);
  checkSelected('default', 1);
  if (document.querySelector('[role=combobox]')?.textContent !== 'default') throw Error('Expected the default model name in the composer');
  if (!patches[0].onlyIfModelUnset) throw Error('Automatic selection must preserve concurrent changes');
  defaultId = null;
  await enter(null);
  checkSelected('latest', 1);
  await enter('missing');
  checkSelected('', 0);
  list = [];
  await enter(null);
  checkSelected('', 0);
  if (!select().disabled) throw Error('Empty picker must be disabled');
  await act(async () => root.unmount());
  port1.close();
  port2.close();
}

run().then(() => document.title='passed', error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
