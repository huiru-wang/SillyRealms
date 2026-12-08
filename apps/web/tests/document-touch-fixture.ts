import {bindDocumentTouch} from '../src/frame/document-touch';

async function verify() {
  const {port1,port2} = new MessageChannel();
  const controller = new AbortController();
  bindDocumentTouch(port1,controller.signal);
  port1.start();
  const phases: string[] = [];
  port2.onmessage = ({data}) => {
    phases.push(data.phase);
    if (data.phase === 'start') port2.postMessage({type:'document-touch-accepted',id:data.id});
  };
  const target = document.getElementById('root')!;
  function touch(type: string, x: number, y: number) {
    const point = new Touch({identifier:1,target,clientX:x,clientY:y});
    const event = new TouchEvent(type,{bubbles:true,cancelable:true,touches:type === 'touchend' ? [] : [point],changedTouches:[point]});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const wait = () => new Promise(resolve => setTimeout(resolve,50));
  touch('touchstart',80,100);
  await wait();
  if (!touch('touchmove',130,110) || !touch('touchend',150,110)) throw Error('horizontal drag was lost');
  touch('touchstart',80,100);
  await wait();
  if (touch('touchmove',82,150)) throw Error('vertical scroll was intercepted');
  await wait();
  if (phases.join(',') !== 'start,move,end,start,cancel') throw Error('gesture phases: '+phases.join(','));
  controller.abort();
  touch('touchstart',80,100);
  await wait();
  if (phases.length !== 5) throw Error('revoked document still forwards input');
  port1.close(); port2.close();
  document.title = 'passed';
}
void verify().catch(reason => {document.getElementById('result')!.textContent = String(reason);});
