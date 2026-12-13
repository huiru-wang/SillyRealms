import type { Models } from '@earendil-works/pi-ai';
import { hasInputUsageReport, normalizeUsage } from '../usage.js';
import { providerErrorCode } from '../provider-error.js';
import { AppError } from '../../../platform/errors.js';
import { raceAbort } from '../../../platform/race-abort.js';
import type { CredentialService } from '../../credentials/index.js';
import type { ModelCatalog } from '../catalog.js';
import type { ModelService } from '../service.js';
import { resolveModelProxy, type ReadProxyUrl } from '../transport.js';

export function createTestModel({ models, credentials, catalog, registry, readProxyUrl }: {
  models: Pick<ModelService, 'require'>;
  credentials: Pick<CredentialService, 'get'>;
  catalog: Pick<ModelCatalog, 'requireChat'>;
  registry: Pick<Models, 'completeSimple'>;
  readProxyUrl?: ReadProxyUrl;
}) {
  return async (id: string, signal?: AbortSignal) => {
    const started = performance.now();
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), 30_000);
    timer.unref();
    const active = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
    try {
      active.throwIfAborted();
      const config = models.require(id, 'text-generation');
      const model = catalog.requireChat(config.providerId, config.modelId);
      const apiKey = await raceAbort(credentials.get(config.credentialRef), active);
      active.throwIfAborted();
      if (!apiKey?.trim()) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
      const proxy = resolveModelProxy(config.useProxy, readProxyUrl);
      let reported = false, overflow = false;
      const message = await raceAbort(registry.completeSimple(model, {
        messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }],
      }, {
        ...proxy?.piOptions(model.api), apiKey, signal: active, maxTokens: Math.min(64, model.maxTokens), maxRetries: 0,
        onProviderStreamEvent(raw) {
          reported ||= hasInputUsageReport(raw);
          overflow ||= providerErrorCode(raw) === 'PROVIDER_CONTEXT_WINDOW_EXCEEDED';
        },
      }), active);
      if (message.stopReason === 'error' && proxy?.failure) throw proxy.failure;
      if (message.stopReason === 'error') throw new AppError(overflow ? 'PROVIDER_CONTEXT_WINDOW_EXCEEDED' : providerErrorCode(message));
      if (message.stopReason === 'aborted') throw new AppError('RUN_STOPPED');
      if (message.stopReason === 'toolUse' || message.content.some(block => block.type === 'toolCall')) throw new AppError('MODEL_OUTPUT_INVALID');
      if (message.stopReason !== 'stop') throw new AppError('MODEL_OUTPUT_INCOMPLETE');
      if (!message.content.some(block => block.type === 'text' && block.text.trim())) throw new AppError('MODEL_OUTPUT_INVALID');
      return { providerId: model.provider, modelId: model.id, connected: true as const,
        durationMs: Math.round(performance.now() - started), usage: normalizeUsage(message.usage, reported) };
    } catch (error) {
      if (active.aborted) throw new AppError(signal?.aborted ? 'RUN_STOPPED' : 'PROVIDER_ERROR');
      throw new AppError(providerErrorCode(error));
    } finally {
      clearTimeout(timer);
    }
  };
}
export type TestModel = ReturnType<typeof createTestModel>;
