import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createModuleLoader } from '../../../../packages/sr-ui-compiler/src/loader';
import * as SDK from '@sillyrealms/sdk';
import { StageFrame } from '../../src/frame/StageFrame';
import { UIState } from '../../../../packages/sr-sdk/src/stage/ui-state';
declare const ACTION_MANIFEST:{ui:{stage_extensions:Array<{id:string;slot:string;component:string}>}};
const manifest = ACTION_MANIFEST;
import type { StageSlot } from '@sillyrealms/sdk/stage-ui';
import { RuntimeContext } from '../../../../packages/sr-sdk/src/stage/context';
import { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';

declare const ACTION_MODULE: string;
const pluginId = 'sillyrealms/action-suggestions';
const moduleId = pluginId + '/ActionList';
const root = createRoot(document.querySelector('#root')!);
const requests: Array<{runId: string; signal?: AbortSignal; resolve(data: unknown): void; reject(reason: Error): void}> = [];
let serverTip = 'r';
const runtime = new SessionRuntime(async <T,>(method: string, input: object, signal?: AbortSignal): Promise<T> => {
  if (method === 'runs.query') return {items:[{id:serverTip,status:'completed',messages:[]}],activeRunId:null} as T;
  if (method !== 'plugin.runData.getRecord' || !('runId' in input)) throw Error('Unexpected command ' + method);
  return new Promise((resolve, reject) => requests.push({runId:String(input.runId),signal,resolve:data=>resolve(data as T),reject}));
});
const load = createModuleLoader({[moduleId]:ACTION_MODULE}, {}, {react:React,'@sillyrealms/sdk':SDK},
  (source,module,require) => new Function('module','exports','require',source)(module,module.exports,require),
  {owners:{[moduleId]:pluginId},sdkForPlugin:id=>{
    const view = runtime.pluginView(id);
    return {...SDK,useSRPlugin:()=>view};
  }});
const state = new UIState();
const extensions = manifest.ui.stage_extensions.map(item => ({
  ...item, slot: item.slot as StageSlot, owner: pluginId, module: pluginId + '/' + item.component,
}));
const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.sr-action-suggestion'));
const check = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
const paint = () => act(() => root.render(<RuntimeContext.Provider value={runtime}><StageFrame instances={{[pluginId]:'fixture'}} extensions={extensions} load={load} store={()=>state} composer={null}><SDK.SR.WorldStory /></StageFrame></RuntimeContext.Provider>));
const create = (runId: string) => runtime.accept({event:'run.created',data:{runId,assistantEntryId:'a',messages:[{id:'u',role:'user',content:'继续'}]}});
const finish = (runId: string, event = 'run.completed') => runtime.accept({event,data:{runId,assistantEntryId:'a'}});
const record = (runId: string, items: string[]) => ({runId,dataVersion:1,data:{items}});
async function read(runId: string, data: unknown) {
  const request = requests.shift();
  check(request?.runId === runId, 'Expected a read for ' + runId);
  await act(async () => request!.resolve(data));
}

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  await paint();
  check(!requests.length && !buttons().length, 'Unknown state must stay empty');
  await act(async () => runtime.connection(true));
  await read('r',record('r',['尝一口','慢慢吃']));
  check(buttons().map(b=>b.textContent).join('/') === '尝一口/慢慢吃','Saved order');
  const story = document.querySelector('.sr-reading-flow .sr-story');
  check(story?.nextElementSibling?.matches('.sr-action-suggestions'), 'Manifest places actions after the story in its scroll container');
  await act(async () => buttons()[1]!.click());
  check(runtime.draft === '慢慢吃','Click restores the draft');

  await act(() => root.render(null));
  await paint();
  await read('r',record('r',['尝一口','慢慢吃']));
  check(buttons().length === 2,'Re-entry without event replay');

  await act(() => create('r'));
  await act(() => root.render(null));
  await paint();
  runtime.accept({event:'plugin:'+pluginId,data:{name:'actions.ready',runId:'r',payload:{items:['临时']}}});
  check(!buttons().length && !requests.length,'Generating hides even emitted actions');
  await act(() => finish('r'));
  const stale = requests.shift()!;
  await act(() => create('r'));
  check(!stale.signal,'Run record reads use only the Run identity');
  await act(() => finish('r','run.stopped'));
  await read('r',null);
  await act(async () => stale.resolve(record('r',['过期'])));
  check(!buttons().length,'Stopped or superseded data must stay hidden');

  await act(() => runtime.connection(false));
  serverTip = 'offline-run';
  await act(async () => runtime.connection(true));
  await act(async () => requests.shift()!.reject(Error('读取失败')));
  check(buttons()[0]?.textContent === '重新读取行动建议','Error offers retry on an otherwise empty list');
  await act(async () => buttons()[0]!.click());
  await read(serverTip,record(serverTip,['新建议']));
  check(buttons()[0]?.textContent === '新建议','Retry restores the committed list');

  await act(() => { create(serverTip); finish(serverTip); });
  const rereadInBatch = requests.length > 0;
  check(rereadInBatch, 'Batched same-Run regeneration refreshes committed suggestions');
  await read(serverTip, record(serverTip, ['重做后']));
  document.querySelector('#result')!.textContent = rereadInBatch ? 'batch: refreshed' : 'batch: retained';
  await act(() => root.render(null));
  await paint();
  await read(serverTip,record(serverTip,['重做后']));
  check(buttons()[0]?.textContent === '重做后','Re-entry restores the latest commit after batched regeneration');

  await act(() => create('last'));
  await act(() => finish('last'));
  await read('last',null);
  check(!buttons().length,'Latest empty Run must not show earlier suggestions');
  await act(() => runtime.accept({event:'plugin.runData.committed',data:{pluginId,runId:'last',assistantEntryId:'a'}}));
  await read('last',record('last',['迟到的建议']));
  check(buttons()[0]?.textContent === '迟到的建议','Post-settlement data refreshes the active Run');
  await act(() => root.unmount());
  runtime.close();
}
run().then(()=>document.title='passed', error=>{
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
