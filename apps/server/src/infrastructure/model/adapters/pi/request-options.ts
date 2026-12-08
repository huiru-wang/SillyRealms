import type { Api, Model } from '@earendil-works/pi-ai';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';
import type { ModelDiagnostic, ModelOptions, ModelReasoningLevel } from '../../client.js';
import { AppError } from '../../../../platform/errors.js';
import { resolveSampling } from './sampling.js';

export function resolveRequestOptions(model: Model<Api>, options: ModelOptions) {
  if (!Number.isSafeInteger(options.maxTokens) || options.maxTokens <= 0 || options.maxTokens > model.maxTokens) {
    throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }

  const requested = options.thinkingLevel;
  const effective = options.thinkingEnabled && model.reasoning
    ? clampThinkingLevel(model, requested ?? 'medium') : 'off';
  let reasoning: ModelReasoningLevel | undefined;
  if (options.thinkingEnabled && model.reasoning) {
    // Keep the original SDK default for routes that apply their own reasoning policy.
    if (requested === undefined) reasoning = 'medium';
    else if (effective !== 'off') reasoning = effective;
  }

  const diagnostics: ModelDiagnostic[] = [];
  if (options.thinkingEnabled && requested !== undefined && requested !== effective) {
    diagnostics.push({ type: 'reasoning', source: 'reasoning_adjusted',
      data: { requested, effective, reason: model.reasoning ? 'unsupported_level' : 'unsupported_model' } });
  }
  const sampling = resolveSampling(model, options, effective !== 'off', options.apiKey);
  if (Object.keys(sampling.omitted).length) {
    diagnostics.push({ type: 'sampling', source: 'sampling_omitted', data: sampling.omitted });
  }
  return { sdkOptions: { maxTokens: options.maxTokens, reasoning, ...sampling.options }, diagnostics };
}
