import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/instance';
import type { Command, Run } from '../../../../packages/sr-sdk/src/stage-contract';
import { RuntimeContext } from '../../../../packages/sr-sdk/src/stage/context';
import { SessionRuntime } from '../../../../packages/sr-sdk/src/stage/runtime';
import { WorldStory } from '../../../../packages/sr-sdk/src/stage/world-story';

async function check() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  const usage = {inputTokens:0, outputTokens:0, totalTokens:0, cacheReadTokens:0, cacheWriteTokens:0,complete:true};
  const user = {id:'u', role:'user', status:'complete', content:'玩家输入', timestamp:1} as const;
  const reply = {id:'a', role:'assistant', status:'complete', content:'**第一段**', timestamp:2} as const;
  const historical: Run = {id:'old', status:'completed', stopReason:null, finishedAt:3, createdAt:1,
    usage, tools: [], messages:[user, reply, {...reply, id:'b', content:'第二段'}]};
  const items: Run[] = [
    {...historical, id:'live', status:'running', finishedAt:null, messages:[{...user, id:'u2'}]},
    {...historical, id:'plain', messages:[{...reply, id:'intro'}]},
    historical,
  ];
  const reads:string[] = [];
  async function command(method:string, data:{cursor?:string}) {
    if (method === 'runs.query') {
      const page = data.cursor ? [{...historical, id:'earlier', messages:[{...reply, id:'earlier-a'}]}] : items;
      return {items:page, hasMore:!data.cursor, nextCursor:data.cursor ? null : 'earlier-page', activeRunId:null, tipEntryId:null};
    }
    reads.push(method);
    throw Error(method);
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
  const [copy] = buttons(old);
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')!;
  const click = (button: HTMLElement) => act(async () => { button.click(); });
  const close = () => click(dialog().querySelector('header button')!);
  assert(buttons(old).length === 1 && buttons(live).length === 0, 'incorrect stateful or streaming actions');
  assert(buttons(document.querySelector('[data-run="plain"]')!).length === 1 && !reads.length, 'queried state eagerly');
  const scroll = document.querySelector<HTMLElement>('.sr-reading-scroll')!;
  scroll.style.height = '120px';
  await act(async () => { scroll.scrollTop = 0; scroll.dispatchEvent(new Event('scroll', {bubbles:true})); });
  const anchor = old.querySelector('[data-message]')!;
  const top = anchor.getBoundingClientRect().top;
  await click(document.querySelector('.sr-chat-messages > button')!);
  assert(document.querySelector('[data-run="earlier"]') && Math.abs(anchor.getBoundingClientRect().top - top) < 2,
    'prepending earlier turns moved the reading anchor');
  items[0] = {...historical, id:'live', status:'stopped', stopReason:'cancelled', messages:[{...user,id:'u2'}]};
  await act(async () => runtime.accept({event:'run.stopped',data:{threadId:'main',runId:'live'}}));
  assert(live === document.querySelector('[data-run="live"]') && buttons(live)[0].disabled, 'terminal turn remounted or empty reply copy enabled');
  assert(buttons(live).length === 1 && !reads.length, 'unexpected state action or request');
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
