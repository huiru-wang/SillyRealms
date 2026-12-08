import {ApiError} from '../api.ts';
import {hostFetch} from '../transport/android.ts';

/** Audio travels only on the requesting document's port. Pulls limit unread audio to one chunk. */
export async function deliverSpeech(sessionId: string, request: unknown, control: AbortController,
  respond: (result: object, transfer?: Transferable[]) => void) {
  const response = await hostFetch('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/capabilities/tts/synthesize', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request), signal: control.signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ApiError(error.errorCode ?? 'SERVER_UNAVAILABLE', error.errorMessage ?? '', response.status);
  }
  const format = {
    format: response.headers.get('X-SR-Audio-Format'), mimeType: response.headers.get('Content-Type'),
    sampleRateHz: Number(response.headers.get('X-SR-Sample-Rate')) || undefined,
    channels: Number(response.headers.get('X-SR-Channels')) || undefined,
  };
  const sourceMode = response.headers.get('X-SR-Source-Mode');
  if ((request as {option?: {mode?: string}}).option?.mode !== 'stream') {
    const audio = await response.blob();
    control.signal.throwIfAborted();
    respond({mode: 'sync', sourceMode, format, audio});
    return;
  }
  if (!response.body) throw Error('INVALID_RESPONSE');
  const reader = response.body.getReader();
  const {port1, port2} = new MessageChannel();
  let reading = false;
  let stop: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = () => resolve();
      stop = () => { port1.postMessage({error: 'SESSION_CLOSED'}); finish(); };
      control.signal.addEventListener('abort', stop, {once: true});
      if (control.signal.aborted) return resolve();
      port1.onmessageerror = finish;
      port1.onmessage = async ({data}) => {
        if (data !== 'pull' || reading) return finish();
        reading = true;
        try {
          const {done, value} = await reader.read();
          if (control.signal.aborted) return;
          if (done) { port1.postMessage({done: true}); finish(); }
          else {
            const bytes = value.slice();
            port1.postMessage({bytes}, [bytes.buffer]);
          }
        } catch { port1.postMessage({error: 'PROVIDER_ERROR'}); finish(); }
        finally { reading = false; }
      };
      try { respond({mode: 'stream', sourceMode, format, port: port2}, [port2]); }
      catch (error) { reject(error); }
    });
  } finally {
    if (stop) control.signal.removeEventListener('abort', stop);
    port1.close();
    control.abort();
    await reader.cancel().catch(() => {});
  }
}
