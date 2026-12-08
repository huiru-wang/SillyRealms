import type {Command, Value} from '../stage-contract';

export type SpeechInput = string | {kind: string; value: Value};
export type SpeechOption = {
  expectedModel?: {providerId: string; modelId: string};
  mode?: 'sync' | 'stream'; voiceId?: string; language?: string; speed?: number;
  output?: {format?: string; sampleRateHz?: number; channels?: number; bitrateBps?: number};
  extensions?: Record<string, Value>; signal?: AbortSignal;
};
type Metadata = {sourceMode: 'sync' | 'stream'; format: {format: string; mimeType: string; sampleRateHz?: number; channels?: number}};
export type SpeechResult = Metadata & ({mode: 'sync'; audio: Blob} | {mode: 'stream'; audio: ReadableStream<Uint8Array>});
type Reply = Metadata & ({mode: 'sync'; audio: Blob} | {mode: 'stream'; port: MessagePort});

export function stageSpeech(command: Command) {
  return {async synthesize(modelConfigId: string, input: SpeechInput, {signal, expectedModel, ...option}: SpeechOption = {}): Promise<SpeechResult> {
    const reply = await command<Reply>('tts.synthesize', {modelConfigId, input, option, expectedModel}, signal);
    if (reply.mode === 'sync') return reply;
    const {port, ...metadata} = reply;
    let cleanup: () => void;
    let pulled: (() => void) | undefined;
    const audio = new ReadableStream<Uint8Array>({
      start(controller) {
        const abort = () => {
          port.postMessage('cancel');
          cleanup();
          controller.error(new DOMException('Aborted', 'AbortError'));
        };
        cleanup = () => { signal?.removeEventListener('abort', abort); port.close(); pulled?.(); };
        port.onmessage = ({data}) => {
          if (data.bytes instanceof Uint8Array) { controller.enqueue(data.bytes); pulled?.(); }
          else {
            cleanup();
            if (data.done) controller.close();
            else controller.error(Error(data.error || 'INVALID_RESPONSE'));
          }
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, {once: true});
      },
      pull() { return new Promise<void>(resolve => { pulled = resolve; port.postMessage('pull'); }); },
      cancel() { port.postMessage('cancel'); cleanup(); },
    }, {highWaterMark: 0});
    return {...metadata, audio};
  }};
}
