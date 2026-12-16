import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/instance';
import type { Command, Field, Run, Target } from '../../../../packages/sr-sdk/src/stage-contract';
import { RuntimeContext } from '../../../../packages/sr-sdk/src/stage/context';
import { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import { WorldStory } from '../../../../packages/sr-sdk/src/stage/world-story';

async function check() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  const usage = {knownUsage:{inputTokens:0, outputTokens:0, totalTokens:0, cacheReadTokens:0, cacheWriteTokens:0},
    recordedRequestCount:0, unknownUsageRequestCount:0};
  const user = {id:'u', role:'user', status:'complete', content:'玩家输入', timestamp:1} as const;
  const reply = {id:'a', role:'assistant', status:'complete', content:'**第一段**', timestamp:2} as const;
  const historical: Run = {id:'old', status:'completed', stopReason:null, finishedAt:3, createdAt:1, hasRunState:true,
    usage, tools: [], messages:[user, reply, {...reply, id:'b', content:'第二段'}]};
  const items: Run[] = [
    {...historical, id:'live', status:'running', finishedAt:null, messages:[{...user, id:'u2'}]},
    {...historical, id:'plain', hasRunState:false, messages:[{...reply, id:'intro'}]},
    historical,
  ];
  let coins = 10, fail = false;
  const reads: string[] = [];
  let delay = false, finishLate: ((rows: Field[]) => void) | undefined, lateSignal: AbortSignal | undefined;
  async function command(method: string, data: {target?:Target; cursor?:string}, signal?: AbortSignal) {
    if (method === 'runs.query') {
      const page = data.cursor ? [{...historical, id:'earlier', messages:[{...reply, id:'earlier-a'}]}] : items;
      return {items:page, hasMore:!data.cursor, nextCursor:data.cursor ? null : 'earlier-page', activeRunId:null, tipEntryId:null};
    }
    if (method !== 'state.query' || data.target?.scope !== 'run' || !data.target.runId) throw Error(method);
    reads.push(data.target.runId);
    if (delay) {
      lateSignal = signal;
      return new Promise<Field[]>(resolve => { finishLate = resolve; });
    }
    if (fail) throw Error('read failed');
    return [
      {path:'盘缠', value:{银币:coins, 空值:null, 列表:[], 布尔:false}},
      {path:'进度', value:0}, {path:'背包', value:[]}, {path:'手记', value:'一行文字\n'.repeat(100)},
    ];
  }
  const runtime = new SessionRuntime(command as Command);
  runtime.connection(true);
  const root = createRoot(document.querySelector('#root')!);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><RuntimeContext.Provider value={runtime}>
    <WorldStory/>
  </RuntimeContext.Provider></I18nextProvider>));
  function assert(value: unknown, message: string) { if (!value) throw Error(message); }
  const old = document.querySelector<HTMLElement>('[data-run="old"]')!;
  const live = document.querySelector<HTMLElement>('[data-run="live"]')!;
  const buttons = (el: Element) => el.querySelectorAll<HTMLButtonElement>('.sr-turn-actions button');
  const [copy, state] = buttons(old);
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')!;
  const click = (button: HTMLElement) => act(async () => { button.click(); });
  const close = () => click(dialog().querySelector('header button')!);
  assert(buttons(old).length === 2 && buttons(live).length === 0, 'incorrect stateful or streaming actions');
  assert(buttons(document.querySelector('[data-run="plain"]')!).length === 1 && !reads.length, 'queried state eagerly');
  const scroll = document.querySelector<HTMLElement>('.sr-reading-scroll')!;
  scroll.style.height = '120px';
  await act(async () => { scroll.scrollTop = 0; scroll.dispatchEvent(new Event('scroll', {bubbles:true})); });
  const anchor = old.querySelector('[data-message]')!;
  const top = anchor.getBoundingClientRect().top;
  await click(document.querySelector('.sr-chat-messages > button')!);
  assert(document.querySelector('[data-run="earlier"]') && Math.abs(anchor.getBoundingClientRect().top - top) < 2,
    'prepending earlier turns moved the reading anchor');
  const updates = (id: string) => act(async () => {
    runtime.accept({event:'state.changed',data:{scope:'run',runId:id,path:'盘缠.银币',value:coins}});
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  await click(state);
  const groups = () => [...dialog().querySelectorAll<HTMLDetailsElement>('.sr-turn-dialog-body > details')];
  const toggle = (index: number) => act(async () => {
    groups()[index].querySelector('summary')!.click();
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  assert(groups().length === 4 && groups().every(group => !group.open) && reads.join() === 'old',
    'expected four initially collapsed state roots');
  const bounds = dialog().getBoundingClientRect();
  const narrow = document.querySelector('.sr-story')!.getBoundingClientRect().width <= 500;
  assert(narrow ? Math.abs(bounds.bottom - innerHeight) < 2 && Math.abs(bounds.width - innerWidth) < 2
    : Math.abs(bounds.width - Math.min(680, innerWidth - 48)) < 2, 'state dialog width and placement');
  assert(bounds.height > 245 && bounds.height < 320, 'four collapsed roots should fit at natural reading height');
  assert(groups()[0].querySelector('.sr-state-preview')?.textContent?.includes('银币') &&
    !groups()[1].querySelector('.sr-state-value'), 'collapsed roots should preview field names only');
  await toggle(1);
  assert(groups()[1].textContent?.includes('进度0'), 'scalar root value not revealed');
  await toggle(2);
  assert(groups()[2].textContent?.includes('空列表'), 'empty collection value not revealed');
  await toggle(3);
  const body = dialog().querySelector<HTMLElement>('.sr-turn-dialog-body')!;
  assert(Math.abs(dialog().getBoundingClientRect().height - Math.min(640, innerHeight * .74)) < 2 && body.scrollHeight > body.clientHeight,
    'expanded long value should scroll inside the capped dialog');
  await toggle(3);
  await toggle(0);
  assert(groups()[0].textContent?.includes('银币10'), 'historical snapshot was not revealed');
  coins = 7;
  await updates('live');
  assert(reads.length === 1, 'another run triggered a read');
  await updates('old');
  assert(dialog().textContent?.includes('银币7') && reads.join() === 'old,old', 'late state update missed');
  fail = true;
  await updates('old');
  assert(dialog().querySelector('[role="alert"]'), 'missing read error');
  fail = false;
  await click(dialog().querySelector('[role="alert"] button')!);
  assert(!dialog().querySelector('[role="alert"]'), 'read retry failed');
  delay = true;
  await updates('old');
  await close();
  assert(lateSignal?.aborted, 'pending read survived close');
  assert(document.activeElement === state, 'focus after close: ' + document.activeElement?.tagName);

  items[0] = {...historical, id:'live', status:'stopped', stopReason:'cancelled', messages:[{...user,id:'u2'}]};
  await act(async () => runtime.accept({event:'run.stopped',data:{runId:'live'}}));
  assert(live === document.querySelector('[data-run="live"]') && buttons(live)[0].disabled, 'terminal turn remounted or empty reply copy enabled');
  delay = false;
  await click(buttons(live)[1]);
  assert(groups().length === 4 && groups().every(group => !group.open), 'reopened dialog should reset all roots');
  await act(async () => finishLate?.([{path:'stale', value:true}]));
  assert(reads.at(-1) === 'live' && !dialog().textContent?.includes('stale'), 'stale response leaked');
  await close();

  let copied = '';
  Object.defineProperty(document, 'execCommand', {value: () => false});
  Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async (s:string) => { copied = s; }}});
  await click(copy);
  assert(copied === '**第一段**\n\n第二段' && old.textContent?.includes('已复制'), 'wrong clipboard text or feedback');
  Object.defineProperty(navigator, 'clipboard', {value:undefined});
  await click(copy);
  const textarea = dialog().querySelector('textarea')!;
  assert(textarea.value === copied && textarea.selectionStart === 0 && textarea.selectionEnd === copied.length, 'manual copy fallback');
  await close();
  await act(async () => root.unmount());
  runtime.close();
}
check().then(() => { document.title = 'passed'; }, error => {
  document.title = 'failed';
  document.querySelector('#result')!.textContent = String(error.stack ?? error);
});
