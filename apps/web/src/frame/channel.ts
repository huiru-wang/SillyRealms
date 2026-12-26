import {protocol,incoming,type FrameRequest,type FrameReply,type Invoke} from '@sillyrealms/contracts/frame';
function offerFramePort(host: string | null, nonce: string, bind: (port: MessagePort) => void) {
  if (!host || !nonce || window.parent === window) return;
  const {port1, port2} = new MessageChannel();
  bind(port1);
  port1.start();
  window.addEventListener('pagehide', () => {
    port1.postMessage({type: 'frame-leaving'});
    port1.close();
  }, {once: true});
  window.parent.postMessage({type: 'sr-frame-ready', version: protocol, nonce}, host, [port2]);
}

export function connect(receive:(e:FrameReply)=>void){
  const host=new URLSearchParams(location.search).get('host'),nonce=location.hash.slice(1);
  if(!host||host===location.origin||new URL(host).origin!==host||!nonce||window===parent||
    (document.referrer&&new URL(document.referrer).origin!==host))throw Error('INVALID_FRAME');
  let port:MessagePort,closed=false;
  const pending=new Map<string,{finish:(error:Error|null,data?:unknown)=>void;progress?: (event:string,data:unknown)=>void}>();
  const send=(msg:FrameRequest)=>{if(!closed)port.postMessage(msg);};
  const invoke:Invoke<AbortSignal>=(scope,method,input,options)=>new Promise((resolve,reject)=>{
    const id=crypto.randomUUID(),signal=options?.signal;
    if(closed||signal?.aborted)return reject(new DOMException('Cancelled','AbortError'));
    const abort=()=>{send({type:'abort',id});finish(new DOMException('Cancelled','AbortError'));};
    function finish(error:Error|null,data?:unknown){
      pending.delete(id);signal?.removeEventListener('abort',abort);
      if(error)reject(error);else resolve(data as Parameters<typeof resolve>[0]);
    }
    pending.set(id,{finish,...options?.progress&&{progress:options.progress}});
    signal?.addEventListener('abort',abort,{once:true});
    try{send({type:'call',id,scope,method,input});}catch(e){finish(e as Error);}
  });
  offerFramePort(host,nonce,p=>{
    port=p;
    p.onmessage=e=>{
      const result=incoming.safeParse(e.data);
      if(!result.success)return;
      const msg=result.data;
      if(msg.type==='progress')pending.get(msg.id)?.progress?.(msg.event,msg.data);
      else if(msg.type==='failure')pending.get(msg.id)?.finish(Object.assign(Error(msg.message),{code:msg.message,uncertain:msg.uncertain}));
      else if(msg.type==='success')pending.get(msg.id)?.finish(null,msg.data);
      else receive(msg);
    };
    window.addEventListener('pagehide',()=>{
      closed=true;
      for(const item of pending.values())item.finish(new DOMException('Closed','AbortError'));
    },{once:true});
  });
  return {send,invoke};
}
