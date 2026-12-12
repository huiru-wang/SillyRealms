import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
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
  const runtime = new SessionRuntime(async <T,>(method: string) => {
    calls.push(method);
    return {runId:'run'} as T;
  }, async () => ({items:[],hasMore:false,nextCursor:null,activeRunId:null,tipEntryId:null}));
  const {port1, port2} = new MessageChannel();
  port1.start();
  port2.start();
  const root = createRoot(document.querySelector('#root')!);
  runtime.connection(true);
  await act(async () => root.render(<NotificationProvider>
    <PlatformComposer runtime={runtime} channel={port1}/>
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
  if (calls.join(',') !== 'session.send,composer.stop') throw Error('Incorrect send or stop command');
  await act(async () => runtime.accept({event:'run.stopped',data:{runId:'run'}}));
  await waitFor(() => !mic.disabled, 'microphone after stopping');
  check(false);
  if (!send.disabled) throw Error('Empty composer did not reset');
  await act(async () => root.unmount());
  runtime.close();
  port1.close();
  port2.close();
}
run().then(() => document.title='passed', error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
