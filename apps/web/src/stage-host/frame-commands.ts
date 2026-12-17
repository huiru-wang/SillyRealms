import type {ComponentScopes} from './component-scopes';
import {ApiError} from '../api';
import {sessionOperations} from './commands';

export function frameCommands(port1:MessagePort, signal:AbortSignal, sessionId:string|null, worldId:string|null,
  onError?:(method:unknown,code:string)=>void, calibrate?:()=>Promise<unknown>, scopes?:ComponentScopes, onBusy?:(busy:boolean)=>void) {
  const pending = new Map<number,AbortController>();
  let busy = false;
  const ops = sessionOperations(sessionId,worldId,undefined,scopes, value=>{
    if(signal.aborted)return;
    busy=value;
    onBusy?.(value);
  });
  signal.addEventListener('abort',()=>{ for(const ac of pending.values()) ac.abort(); pending.clear(); if(busy)onBusy?.(false); },{once:true});
  return async (data:MessageEvent['data']) => {
    if(signal.aborted || !data) return;
    if (data.type === 'cancel') {
      pending.get(data.id)?.abort();
      return;
    }
    if (data.type !== 'request' || !Number.isSafeInteger(data.id) || data.id <= 0 || pending.has(data.id))
      return;
    const ac = new AbortController();
    pending.set(data.id, ac);
    try {
      const maxBytes = 2 * 1024 * 1024;
      if (pending.size > 100 || new TextEncoder().encode(JSON.stringify(data)).byteLength > maxBytes)
        throw Error('REQUEST_LIMIT');
      const result = data.method==='session.calibrate' && calibrate ? await calibrate() : await ops.dispatch(data.method,data.data,ac.signal, runId => {
        if (!ac.signal.aborted) port1.postMessage({type:'accepted',id:data.id,data:runId});
      }, event => {
        if (!ac.signal.aborted) port1.postMessage({type:'progress',id:data.id,data:event});
      });
      if (!ac.signal.aborted) port1.postMessage({ type: 'response', id: data.id, data: result });
    } catch (error) {
      if (ac.signal.aborted) return;
      const code = error instanceof ApiError ? error.errorCode : String(error instanceof Error ? error.message : error);
      port1.postMessage({ type: 'response', id: data.id, error: code, usage: error instanceof ApiError ? (error.data as {usage?:unknown})?.usage : undefined, status: error instanceof ApiError ? error.status : undefined });
      onError?.(data.method,code);
    } finally {
      if (pending.get(data.id) === ac) pending.delete(data.id);
    }
  };
}
