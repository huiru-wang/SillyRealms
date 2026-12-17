import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentThinkingLevel } from '@sillyrealms/sdk/agent-contract';
type Options = { maxOutputTokens: number; temperature?: number; thinkingLevel?: AgentThinkingLevel };
import { AppError } from '../../platform/errors.js';

const samplingApis = new Set([
  'openai-completions',
  'openai-responses',
  'azure-openai-responses',
  'anthropic-messages',
  'google-generative-ai',
  'google-vertex',
  'bedrock-converse-stream',
  'mistral-conversations',
]);

export function effectiveAgentOptions(
  model: Model<Api>,
  options: Options,
): Options & { thinkingLevel: AgentThinkingLevel } {
  const levels = getSupportedThinkingLevels(model);
  const thinkingLevel = options.thinkingLevel ?? levels[0];
  if (!thinkingLevel || !levels.includes(thinkingLevel)) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  if (options.maxOutputTokens > model.maxTokens)
    throw new AppError('INVALID_REQUEST', 'maxOutputTokens ≤ ' + model.maxTokens);

  const { temperature } = options;
  if (temperature !== undefined) {
    if (!samplingApis.has(model.api)) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    if (
      model.api === 'anthropic-messages' &&
      (thinkingLevel !== 'off' ||
        temperature > 1 ||
        (model as Model<'anthropic-messages'>).compat?.supportsTemperature === false)
    )
      throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }
  return {
    maxOutputTokens: options.maxOutputTokens,
    thinkingLevel,
    ...(temperature === undefined ? {} : { temperature }),
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

/** Some Pi adapters clamp the output floor or omit unsupported sampling knobs during serialization. */
export function checkAgentPayload(
  api: string,
  payload: unknown,
  options: Options & { thinkingLevel: AgentThinkingLevel },
) {
  if (!samplingApis.has(api)) return;
  const body = record(payload);
  const params = record(body?.config) ?? record(body?.inferenceConfig) ?? body;
  const limit =
    params?.maxOutputTokens ??
    params?.maxTokens ??
    params?.max_completion_tokens ??
    params?.max_tokens ??
    params?.max_output_tokens;
  if (
    typeof limit !== 'number' ||
    limit > options.maxOutputTokens ||
    (options.temperature !== undefined && params?.temperature !== options.temperature)
  ) {
    throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  }
}
