import {it,expect,vi} from 'vitest';
import {protocol} from '@sillyrealms/contracts/frame';
import {listenForFrame} from './channel.js';
it('accepts exactly one port from only the right origin, window, nonce and version',()=>{
  const bus=new EventTarget();
  vi.stubGlobal('window',bus);
  try{
    const url=new URL('https://frame.example/frame.html#nonce'),source={} as Window;
    const ctrl=new AbortController(),onConnect=vi.fn(),onNavigate=vi.fn(),mismatch=vi.fn();
    const load=listenForFrame({url,source:()=>source,signal:ctrl.signal,onConnect,onNavigate,mismatch});
    const {port1,port2}=new MessageChannel();
    const data={type:'sr-frame-ready',version:protocol,nonce:'nonce'};
    const emit=(fields:object)=>bus.dispatchEvent(Object.assign(new Event('message'),{data,origin:url.origin,source,ports:[port1],...fields}));
    for(const wrong of [{source:{}},{origin:'https://example.com'},{ports:[]},{ports:[port1,port2]},{data:{...data,version:protocol-1}},{data:{...data,nonce:'old'}}])emit(wrong);
    expect(onConnect).not.toHaveBeenCalled();
    expect(mismatch).toHaveBeenCalledTimes(1);
    emit({});emit({});
    expect(onConnect).toHaveBeenCalledTimes(1);expect(onConnect.mock.calls[0]?.[0]===port1).toBe(true);
    const frame={src:url.href,contentWindow:source} as HTMLIFrameElement;
    load(frame);load(frame);load(frame);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    ctrl.abort();port2.close();
  }finally{vi.unstubAllGlobals();}
});
