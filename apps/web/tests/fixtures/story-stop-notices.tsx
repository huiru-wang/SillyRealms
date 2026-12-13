import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {ErrorReporterContext} from '../../../../packages/sr-sdk/src/error-notification';
import type {Run, StopReason} from '../../../../packages/sr-sdk/src/stage-contract';
import {RuntimeContext} from '../../../../packages/sr-sdk/src/stage/context';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import {WorldStory} from '../../../../packages/sr-sdk/src/stage/world-story';
import {sessionStopNotices} from '../../src/features/sessions/session-error-notices';

function stopped(id:string, stopReason:StopReason, text:string):Run {
  return {
    id, status:'stopped', stopReason, createdAt:1, finishedAt:2, hasRunState:false,
    messages:[{id:id+'-reply',role:'assistant',status:'partial',content:text,timestamp:1}],
    usage:{knownUsage:{inputTokens:0,outputTokens:0,totalTokens:0,cacheReadTokens:0,cacheWriteTokens:0},recordedRequestCount:0,unknownUsageRequestCount:0},
  };
}

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  const items:Run[] = [
    {...stopped('budget','context_budget_exceeded','第三段'), budgetFailure:{
      kind:'fixed',estimatedInput:500,inputLimit:400,fixedTokens:500,nodes:[{name:'不应显示的节点',tokens:500}],
    }},
    stopped('limit','output_limit_reached','第二段'),
    stopped('cancel','cancelled','第一段'),
  ];
  const page = {items, hasMore:false, nextCursor:null, activeRunId:null, tipEntryId:null};
  const runtime = new SessionRuntime(async <T,>() => page as T);
  const notices:string[] = [];
  runtime.events.subscribe(['run.stopped'],sessionStopNotices(notice => notices.push(notice.error)));
  runtime.connection(true);
  const root = createRoot(document.querySelector('#root')!);
  const mount = (key:string) => act(async () => root.render(
    <ErrorReporterContext.Provider value={message => notices.push(message)}>
      <RuntimeContext.Provider value={runtime}><WorldStory key={key}/></RuntimeContext.Provider>
    </ErrorReporterContext.Provider>
  ));
  function checkHistory() {
    const text = document.querySelector('.sr-chat-messages')?.textContent;
    if (text?.trim() !== [...items].reverse().map(run => run.messages[0].content).join('\n'))
      throw Error('History should show exactly the saved reply text: '+text);
  }
  await mount('initial');
  checkHistory();
  if (notices.length) throw Error('Opening history replayed a stop notification');
  for (const reason of ['cancelled','output_limit_reached'] as const) {
    const id='live-'+reason;
    items.unshift(stopped(id,reason,'保留的正文'));
    const event={event:'run.stopped',data:{runId:id,stop_reason:reason}};
    await act(async () => {runtime.accept(event);runtime.accept(event);});
    checkHistory();
  }
  await mount('reopened');
  checkHistory();
  if (notices.join()!=='stage:notices.output_limit_reached') throw Error('Unexpected notifications: '+notices);
  await act(async () => root.unmount());
  runtime.close();
}

run().then(() => document.title='passed', error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
