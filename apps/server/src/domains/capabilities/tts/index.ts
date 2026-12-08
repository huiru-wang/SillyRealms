import { AppError } from '../../../platform/errors.js';
import { selectOutput, speechInput, speechOption, type SpeechModel, type SpeechInput, type SpeechOption,
  type SpeechControl, type SpeechResult } from '../../../infrastructure/model/speech.js';
import type { CredentialService } from '../../credentials/index.js';
import type { ModelService } from '../../models/index.js';
import { checkedAudio } from '../../../infrastructure/model/speech-audio.js';

type Dependencies = {models: Pick<ModelService, 'require'>; credentials: Pick<CredentialService, 'get'>;
  resolve: (providerId: string, modelId: string) => SpeechModel | undefined};
export function createTts({models, credentials, resolve}: Dependencies) {
  return {
    async synthesize(modelConfigId: string, input: SpeechInput, options: SpeechOption & SpeechControl & {expectedModel?: {providerId:string; modelId:string}} = {}): Promise<SpeechResult> {
      const {signal, onEvent, expectedModel, ...params} = options;
      const option = speechOption.parse(params);
      const config = models.require(modelConfigId);
      if (expectedModel && (config.providerId !== expectedModel.providerId || config.modelId !== expectedModel.modelId))
        throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
      const model = resolve(config.providerId, config.modelId);
      if (!model) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
      const generate = model.configure(speechInput.parse(input), option);
      const {mode: sourceMode, format} = selectOutput(model.spec, option);
      const mode = option.mode ?? 'sync';
      const controller = new AbortController();
      const execution = AbortSignal.any([controller.signal, AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
      const check = () => {
        if (execution.aborted) throw new AppError(signal?.aborted ? 'RUN_STOPPED' : 'PROVIDER_ERROR');
      };
      check();
      // OS credential stores need not implement cancellation.
      let stop!: () => void;
      const interrupted = new Promise<null>(resolve => { stop = () => resolve(null); });
      execution.addEventListener('abort', stop, {once: true});
      let key: string | null;
      try { key = await Promise.race([credentials.get(config.credentialRef), interrupted]); }
      finally { execution.removeEventListener('abort', stop); }
      check();
      if (!key?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      async function* run() {
        try {
          check();
          const upstream = generate({format, mode: sourceMode, key: key!, signal: execution, onEvent});
          yield* checkedAudio(upstream, format.format, execution);
        } catch (error) {
          check();
          if (error instanceof AppError) throw error;
          throw new AppError('PROVIDER_ERROR');
        } finally { controller.abort(); }
      }
      if (mode === 'stream' && sourceMode === 'stream') return {mode, sourceMode, format, audio: run()};
      const parts: Uint8Array[] = [];
      for await (const part of run()) parts.push(part);
      const audio = Buffer.concat(parts);
      if (mode === 'stream') {
        async function* completed() {
          if (signal?.aborted) throw new AppError('RUN_STOPPED');
          yield audio;
        }
        return {mode, sourceMode, format, audio: completed()};
      }
      return {mode, sourceMode, format, audio};
    },
  };
}
