import {ApiError} from '../api';
import {sessionOperations} from './commands';
import {deliverSpeech} from './tts';

export function frameCommands(port1:MessagePort, signal:AbortSignal, sessionId:string|null, worldId:string|null,
  owners:ReadonlySet<string>, onError?:(method:unknown,code:string)=>void, calibrate?:()=>Promise<unknown>) {
  const pending = new Map<number,AbortController>();
  const ops = sessionOperations(sessionId,worldId,undefined,owners);
  signal.addEventListener('abort',()=>{ for(const ac of pending.values()) ac.abort(); pending.clear(); },{once:true});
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
      const maxBytes = (data.method === 'tts.synthesize' ? 15 : 2) * 1024 * 1024;
      if (pending.size > 100 || new TextEncoder().encode(JSON.stringify(data)).byteLength > maxBytes)
        throw Error('REQUEST_LIMIT');
      if (data.method === 'tts.synthesize') {
        const timeout = setTimeout(() => ac.abort(), 125_000);
        try {
          await deliverSpeech(data.data, ac, (result, transfer = []) => {
            port1.postMessage({type: 'response', id: data.id, data: result}, transfer);
          });
        } finally { clearTimeout(timeout); }
        return;
      }
      const result = data.method==='session.calibrate' && calibrate ? await calibrate() : await ops.dispatch(data.method,data.data,ac.signal);
      if (!ac.signal.aborted) port1.postMessage({ type: 'response', id: data.id, data: result });
    } catch (error) {
      if (ac.signal.aborted) return;
      const code = error instanceof ApiError ? error.errorCode : String(error instanceof Error ? error.message : error);
      port1.postMessage({ type: 'response', id: data.id, error: code, status: error instanceof ApiError ? error.status : undefined });
      onError?.(data.method,code);
    } finally {
      if (pending.get(data.id) === ac) pending.delete(data.id);
    }
  };
}
