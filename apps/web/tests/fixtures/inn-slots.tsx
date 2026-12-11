import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SR } from '@sillyrealms/sdk';
import { RuntimeContext } from '../../../../packages/sr-sdk/src/stage/context';
import { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import { UIContext, UIState } from '../../../../packages/sr-sdk/src/stage/ui-state';
import type { StageSlot } from '../../../../packages/sr-sdk/src/stage-ui';
import { StageFrame } from '../../src/frame/StageFrame';
import card from 'inn-fixture/world.json';
import InnHeader from 'inn-fixture/InnHeader';
import InnLedger from 'inn-fixture/InnLedger';

declare const EXPECT_SHEET: boolean;
const state = new UIState();
const components = { InnHeader, InnLedger };
const entries = card.data.ui.stage_extensions.map(entry => ({
  ...entry, owner: 'world', module: entry.component, slot: entry.slot as StageSlot,
}));
const runtime = new SessionRuntime(async <T,>(method: string): Promise<T> => {
  if (method === 'runs.query') return { items: [{id:'run',status:'running',messages:[
    {id:'a',role:'assistant',status:'streaming',content:'门开',timestamp:1},
  ]}], activeRunId:'run',tipEntryId:'a',hasMore:false,nextCursor:null } as T;
  if (method === 'state.query') return [{ path: '饭馆营业', value: {营业阶段:'营业中'} }] as T;
  throw Error(method);
});
function check(value: unknown, message: string) { if (!value) throw Error(message); }
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
async function run() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await runtime.connection(true);
  const root = createRoot(document.querySelector('#root')!);
  await act(() => root.render(<RuntimeContext.Provider value={runtime}><UIContext.Provider value={state}>
    <StageFrame extensions={entries} instances={{}} store={() => state}
      load={id => components[id as keyof typeof components]} composer={null}><SR.WorldStory /></StageFrame>
  </UIContext.Provider></RuntimeContext.Provider>));
  const story = document.querySelector('.sr-story');
  check(story && button('.inn-trigger'), 'world header and SDK story mount together');
  await act(() => runtime.accept({event:'run.delta',data:{runId:'run',messageId:'a',offset:1,
    status:'complete',messages:[{role:'assistant',delta:{content:'开了'},snapshot:{content:'门开了'}}]}}));
  await act(() => runtime.accept({event:'run.tool',data:{runId:'run',active:true}}));
  check(story?.textContent?.includes('查询世界资料'), 'visible tool status between messages');
  await act(() => runtime.accept({event:'run.tool',data:{runId:'run',active:false}}));
  await act(() => runtime.accept({event:'run.delta',data:{runId:'run',messageId:'b',offset:0,
    status:'streaming',timestamp:1,messages:[{role:'assistant',delta:{content:'有人进来。'}}]}}));
  const lines = Array.from(document.querySelectorAll('.sr-message.assistant'), article => article.textContent?.trim());
  check(lines.join('|') === '门开了|有人进来。', 'two independent replies remain in order on the mounted stage');
  if (EXPECT_SHEET) {
    check(!document.querySelector('.inn-paper'), 'mobile starts closed');
    await act(() => button('.inn-trigger').click());
    check(document.querySelector('dialog:modal .inn-paper'), 'header opens the modal ledger');
  } else {
    const panel = document.querySelector<HTMLElement>('.stage-sidebar')!;
    check(panel?.querySelector('.inn-paper'), 'desktop starts with a ledger column');
    const width = panel.offsetWidth;
    await act(() => panel.querySelector('[role="separator"]')!.dispatchEvent(
      new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true})));
    check(panel.style.width === width + 16 + 'px', 'splitter adjusts desktop width');
  }
  const tabs = document.querySelectorAll<HTMLButtonElement>('.inn-pages button');
  await act(() => tabs[2]!.click());
  await act(() => button(EXPECT_SHEET ? '.stage-sheet-close' : '.inn-trigger').click());
  check(!document.querySelector('.inn-paper'), 'ledger closes');
  await act(() => button('.inn-trigger').click());
  check(document.querySelector('.inn-pages [aria-pressed="true"]')?.textContent === '粮柜', 'selected tab survives closing');
  check(story === document.querySelector('.sr-story'), 'opening the ledger preserves the reader');
  await act(() => root.unmount());
  runtime.close();
}
run().then(() => { document.title = 'passed'; }, error => {
  document.querySelector('#result')!.textContent = String(error.stack ?? error);
  document.title = 'failed';
});
