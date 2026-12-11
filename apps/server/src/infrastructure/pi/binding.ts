import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import type { TranscriptContext } from '@earendil-works/pi-ai';
import type { ModelInfo, ModelMessage, ModelOptions } from '../model/client.js';
import { providerErrorCode } from './request.js';
import { PiClient, sdkContext, type PiSdk } from './client.js';
import { resolveRequestOptions } from './request-options.js';
import { emitModelDiagnostic } from '../model/diagnostics.js';
import { hasInputUsageReport, normalizeUsage } from './usage.js';

type Models = Omit<PiSdk, 'streamSimple'> & Pick<ReturnType<typeof builtinModels>, 'streamSimple'>;

/** A registry supplies both the selectable catalog and the native stream used by Pi Agent. */
export function createPiModels(models: Models = builtinModels()) {
  const client = new PiClient(models);
  function bindRequest(info: ModelInfo, messages: readonly ModelMessage[], options: ModelOptions) {
    const model = client.sdkModel(info.providerId, info.modelId);
    client.assertMessageOrder(info, messages);
    const { sdkOptions, diagnostics } = resolveRequestOptions(model, options);
    diagnostics.forEach(event => emitModelDiagnostic(options, event));
    let reported = false, exceeded = false;
    return {
      model, messages: sdkContext(model, messages).messages, reasoning: sdkOptions.reasoning,
      open(context: TranscriptContext) {
        reported = false; exceeded = false;
        return models.streamSimple(model, context, {
          ...sdkOptions, apiKey: options.apiKey, signal: options.signal, maxRetries: 0,
          onPayload(payload) {
            if (!options.signal.aborted) emitModelDiagnostic(options, { type: 'request', source: 'provider_payload', data: payload });
          },
          onProviderStreamEvent(raw) { reported ||= hasInputUsageReport(raw); exceeded ||= providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED'; },
        });
      },
      errorCode: (error: unknown) => exceeded ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' as const : providerErrorCode(error),
      usage: (raw: unknown) => normalizeUsage(raw, reported),
    };
  }
  return { client, bindRequest };
}
export type BindPiRequest = ReturnType<typeof createPiModels>['bindRequest'];
