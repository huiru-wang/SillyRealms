import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import type { TranscriptContext } from '@earendil-works/pi-ai';
import type { ModelInfo, ModelMessage, ModelOptions } from '../../client.js';
import { PiClient, type PiSdk } from './client.js';

type Models = Omit<PiSdk, 'streamSimple'> & Pick<ReturnType<typeof builtinModels>, 'streamSimple'>;

/** Bind native requests to the same model catalog and options as ordinary model calls. */
export function createPiModels(models: Models = builtinModels()) {
  const client = new PiClient(models);
  function bindRequest(model: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions) {
    const request = client.prepareRequest(model, messages, options);
    return { request, open: (context: TranscriptContext) => models.streamSimple(request.model, context, request.streamOptions) };
  }
  return { client, bindRequest };
}

export type BindPiRequest = ReturnType<typeof createPiModels>['bindRequest'];
