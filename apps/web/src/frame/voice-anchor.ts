// The trusted host paints the microphone over this reserved spot. A frame message can only
// position the control; opening a microphone always requires a trusted gesture in the host document.
export function trackVoiceAnchor(element: HTMLElement, port: MessagePort, menu:boolean) {
  let last = '';
  const measure = () => {
    const {x,y,width,height} = element.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    const rect = hit && element.contains(hit) ? {x,y,width,height} : null;
    const key = JSON.stringify(rect);
    if (key !== last) {
      port.postMessage({type:'voice-anchor',rect,menu});
      last = key;
    }
  };
  const locate = ({data}: MessageEvent) => { if (data?.type === 'voice-locate') { last = ''; measure(); } };
  port.addEventListener('message',locate);
  measure();
  const observer = new ResizeObserver(measure);
  const stage = element.closest('.stage-main');
  if (stage) observer.observe(stage);
  observer.observe(element);
  // Dialogs, floating extensions and keyboard resizes can cover or move the reserved spot.
  const interval = window.setInterval(measure, 200);
  return () => {
    port.removeEventListener('message',locate);
    clearInterval(interval);
    observer.disconnect();
    port.postMessage({type:'voice-anchor',rect:null});
  };
}
