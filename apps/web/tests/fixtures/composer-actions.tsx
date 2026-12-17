import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import {ErrorReporterContext} from '../../../../packages/sr-sdk/src/error-notification';
import {StageBridge} from '../../src/stage-frame-protocol';
import {frameCommands} from '../../src/stage-host/frame-commands';
import {notifySessionCommandError} from '../../src/features/sessions/session-error-notices';
import {NotificationProvider} from '../../src/components/ui/Notifications';
import {PlatformComposer} from '../../src/frame/PlatformComposer';
import {VoiceControl} from '../../src/stage-host/VoiceControl';
import styles from '../../src/features/sessions/Sessions.module.css';
import '../../src/styles/tokens.css';
import '../../src/frame.css';
import '../../../../data/initial/interface-themes/neutral-gray/theme.css';

async function run() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  document.documentElement.classList.add('theme-dark');
  const calls: string[] = [];
  const frameNotices: string[] = [], hostNotices: string[] = [];
  const bridge = new StageBridge(200);
  const rpc = new MessageChannel();
  bridge.connect(rpc.port1);
  rpc.port1.onmessage = ({data}) => bridge.receive(data);
  const dispatch = frameCommands(rpc.port2, new AbortController().signal, null, null,
    (method, code) => notifySessionCommandError(method, code, notice => hostNotices.push(notice.error)));
  rpc.port2.onmessage = ({data}) => void dispatch(data);
  let rejectCommands = false;
  let lateReceipt:((id:string)=>void)|undefined;
  let finishRun:(()=>void)|undefined;
  const runtime = new SessionRuntime(async <T,>(method: string, data: object, _:unknown, accepted?:(id:string)=>void) => {
    calls.push(method);
    if (rejectCommands) return bridge.command<T>(method, {...data,timeoutMs:1});
    if(method==='agent.run'&&(data as any).request.input==='Delayed'){
      lateReceipt=accepted;
      await new Promise<void>(resolve=>{finishRun=resolve;});
      return {runId:'slow'} as T;
    }
    accepted?.('run');
    return {runId:'run'} as T;
  }, async () => ({items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null}));
  const {port1, port2} = new MessageChannel();
  port1.start();
  port2.start();
  const root = createRoot(document.querySelector('#root')!);
  runtime.connection(true);
  await act(async () => root.render(<NotificationProvider>
    <ErrorReporterContext.Provider value={message => frameNotices.push(message)}>
      <PlatformComposer runtime={runtime} channel={port1}/>
    </ErrorReporterContext.Provider>
    <div style={{pointerEvents:'none'}}><VoiceControl port={port2} ready/></div>
  </NotificationProvider>));
  port2.postMessage({type:'model-availability',available:true});

  async function waitFor(check: () => boolean, label: string) {
    for (let i=0; i<50; i++) {
      if (check()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    throw Error('Timed out waiting for '+label);
  }
  const button = (name:string) => document.querySelector<HTMLButtonElement>('.'+name);
  await waitFor(() => button(styles.voiceTrigger)?.disabled === false, 'microphone');
  const send = button(styles.send)!;
  const mic = button(styles.voiceTrigger)!;
  const anchor = document.querySelector('.'+styles.modelAnchor)!;
  const layout = () => [anchor,mic,send].map(el=>JSON.stringify(el.getBoundingClientRect())).join('|');
  const before = layout();
  const color = getComputedStyle(send).color;
  function check(active: boolean) {
    if (button(styles.send) !== send || button(styles.voiceTrigger) !== mic || layout() !== before)
      throw Error('Composer toolbar moved or replaced a button');
    const style = getComputedStyle(send);
    if (style.color !== color || style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
        !send.querySelector(active ? '.lucide-square' : '.lucide-arrow-right'))
      throw Error('Unexpected action icon or background');
  }
  check(false);
  if (!send.disabled) throw Error('Empty draft enabled send');
  await act(async () => runtime.edit('写下你的回应'));
  check(false);
  if (send.disabled || mic.disabled) throw Error('Draft actions unavailable');
  await act(async () => send.click());
  await waitFor(() => mic.disabled, 'disabled microphone during generation');
  check(true);
  await act(async () => send.click());
  if (calls.join(',') !== 'agent.run,runs.stop') throw Error('Incorrect send or stop command');
  rejectCommands = true;
  await act(async () => send.click());
  await waitFor(() => hostNotices.length===1 && !send.disabled, 'host rejected stop');
  if (frameNotices.length) throw Error('Composer repeated the host stop notification');
  await act(async () => runtime.accept({event:'run.stopped',data:{threadId:'main',runId:'run'}}));
  await waitFor(() => !mic.disabled, 'microphone after stopping');
  check(false);
  if (!send.disabled) throw Error('Empty composer did not reset');
  await act(async () => runtime.edit('重试这条消息'));
  await act(async () => send.click());
  await waitFor(() => hostNotices.length===2 && !send.disabled, 'host rejected send');
  if (frameNotices.length || runtime.draft!=='重试这条消息') throw Error('Rejected send repeated the notification or lost the draft');
  rejectCommands=false;
  await act(async()=>runtime.edit('Delayed'));
  await act(async()=>send.click());
  if(runtime.draft!=='Delayed' || !send.disabled || !lateReceipt)throw Error('Draft cleared before receipt');
  await act(async()=>runtime.edit('new draft'));
  await act(async()=>lateReceipt!('slow'));
  await waitFor(()=>!!send.querySelector('.lucide-square')&&!send.disabled,'stop while response still streaming');
  if(runtime.draft!=='new draft')throw Error('Late receipt erased the new draft');
  await act(async()=>send.click());
  if(calls.at(-1)!=='runs.stop')throw Error('Cannot stop before the POST completes');
  await act(async()=>runtime.accept({event:'run.stopped',data:{threadId:'main',runId:'slow'}}));
  await act(async()=>finishRun!());
  if(runtime.draft!=='new draft')throw Error('Terminal response erased the new draft');
  rejectCommands=true;
  rpc.port2.onmessage = null;
  await act(async () => send.click());
  await waitFor(() => !send.disabled && frameNotices.length>0, 'local request timeout');
  if (frameNotices.join()!=='stage:bridge.timeout' || hostNotices.length!==2) throw Error('Timeout must report once through the platform');
  await act(async () => root.unmount());
  bridge.disconnect();
  rpc.port2.close();
  runtime.close();
  port1.close();
  port2.close();
}
run().then(() => document.title='passed', error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
