import type { Credential, ModelInfo, Thinking } from '@sr/protocol'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import type { Model } from '@earendil-works/pi-ai'
import type { Binding } from '../agent/runtime.js'
import type { ModelConfig } from '../agent/types.js'
import { check } from '../agent/validate.js'
import { zero } from '../agent/usage.js'
import { localBinding, localConfig, localModel } from './local.js'

export function catalog(env: NodeJS.ProcessEnv, delay = 0) {
  const models: ModelInfo[] = [],
    credentials: Credential[] = []
  const refs = new Map<string, () => Binding>()
  function register(
    model: Model<string>,
    id: string,
    configured: boolean,
    levels: Thinking[],
    resolve: () => Binding,
  ) {
    const { provider: providerId, contextWindow, maxTokens, name } = model
    models.push({ providerId, modelId: model.id, contextWindow, maxTokens, name, levels })
    credentials.push({ id, name: id, providerId, configured })
    refs.set(id, resolve)
  }
  register(
    localModel,
    localConfig.credentialRef,
    true,
    ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    () => localBinding(delay),
  )
  const apiKey = env.SR_V2_API_KEY,
    modelId = env.SR_V2_MODEL
  if (modelId) {
    const baseUrl = env.SR_V2_BASE_URL || 'https://api.openai.com/v1'
    const url = new URL(baseUrl)
    check(
      url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)),
      'invalid_provider_url',
    )
    const reasoning = env.SR_V2_REASONING === '1'
    const model: Model<'openai-completions'> = {
      id: modelId,
      provider: 'openai',
      name: modelId,
      api: 'openai-completions',
      baseUrl,
      input: ['text'],
      reasoning,
      cost: zero().cost,
      contextWindow: Number(env.SR_V2_WINDOW ?? 8192),
      maxTokens: Number(env.SR_V2_OUTPUT ?? 2048),
    }
    check(
      Number.isSafeInteger(model.contextWindow) &&
        Number.isSafeInteger(model.maxTokens) &&
        model.maxTokens > 0 &&
        model.contextWindow > model.maxTokens,
      'invalid_provider_limits',
    )
    register(
      model,
      'server-openai',
      !!apiKey,
      reasoning ? ['off', 'low', 'medium', 'high'] : ['off'],
      () => ({
        model,
        apiKey,
        missingPrice: true,
        stream: (_, ctx, opts) => streamSimple(model, ctx, { ...opts, apiKey, maxRetries: 0, env: {} }),
      }),
    )
  }
  function validate(m: ModelConfig) {
    const row = models.find((r) => r.providerId === m.providerId && r.modelId === m.modelId)
    check(row, 'unknown_model')
    check(
      credentials.some((c) => c.id === m.credentialRef && c.providerId === m.providerId && c.configured),
      'credential_unavailable',
    )
    check(row.levels.includes(m.config.thinkingLevel ?? 'off'), 'thinkingLevel')
    check(m.config.maxOutputTokens <= row.maxTokens, 'maxOutputTokens')
  }
  return {
    models,
    credentials,
    validate,
    async resolve(m: ModelConfig) {
      validate(m)
      return refs.get(m.credentialRef)!()
    },
  }
}
