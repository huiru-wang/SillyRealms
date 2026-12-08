import {DrawerDrag, ownsGesture} from '../app/drawer-gesture';

// Static documents can continue a management-page drawer gesture across the frame boundary.
export function bindDocumentTouch(port: MessagePort, signal: AbortSignal) {
  let touch: {id: number; accepted: boolean; drag: DrawerDrag} | undefined;
  function send(phase: 'start'|'move'|'end'|'cancel', time: number, x = 0, y = 0) {
    if (touch) port.postMessage({type:'document-touch',phase,id:touch.id,x,y,time});
  }
  function cancel(event: Event) {send('cancel',event.timeStamp); touch = undefined;}
  port.addEventListener('message',({data}) => {
    if (touch && data?.type === 'document-touch-accepted' && data.id === touch.id) touch.accepted = true;
  },{signal});
  const options = {capture:true,signal};
  document.addEventListener('touchstart',event => {
    cancel(event);
    if (event.touches.length !== 1 || event.defaultPrevented || !(event.target instanceof Element)
        || ownsGesture(event.target,document.documentElement)) return;
    const {identifier,clientX,clientY} = event.touches[0];
    touch = {id:identifier,accepted:false,drag:new DrawerDrag(clientX,clientY,event.timeStamp,0,1,false)};
    send('start',event.timeStamp,clientX,clientY);
  },{...options,passive:true});
  document.addEventListener('touchmove',event => {
    if (!touch) return;
    const p = event.touches[0];
    if (!event.cancelable || event.touches.length !== 1 || p.identifier !== touch.id) return cancel(event);
    const progress = touch.drag.move(p.clientX,p.clientY,event.timeStamp);
    if (progress === 'cancel') return cancel(event);
    send('move',event.timeStamp,p.clientX,p.clientY);
    if (touch.accepted && touch.drag.dragging) event.preventDefault();
  },{...options,passive:false});
  document.addEventListener('touchend',event => {
    if (!touch) return;
    const p = event.changedTouches[0];
    if (!p || p.identifier !== touch.id || event.touches.length) return cancel(event);
    if (event.cancelable && touch.accepted && touch.drag.dragging) event.preventDefault();
    send('end',event.timeStamp,p.clientX,p.clientY);
    touch = undefined;
  },{...options,passive:false});
  document.addEventListener('touchcancel',cancel,options);
}
