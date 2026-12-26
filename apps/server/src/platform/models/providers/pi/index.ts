import { envApiKeyAuth } from '@earendil-works/pi-ai';
import type { ImageApi, ImageModel, ProviderImages } from '@earendil-works/pi-ai';
import { createProvider } from '@earendil-works/pi-ai/models';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { AppError } from '../../errors.js';
import { piInput } from './definition.js';
import { minimaxImage } from './minimax-cn.js';
import { mosi } from './mosi.js';
import { novelai } from './novelai.js';
import { openai } from './openai.js';
import { gemini } from './gemini.js';
import { volcengine } from './volcengine.js';

export const providers = [
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', entries: openai },
  { id: 'google', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', entries: gemini },
  { id: 'volcengine', name: '火山方舟', url: 'https://ark.cn-beijing.volces.com/api/v3', entries: volcengine },
  { id: 'mosi', name: 'MOSI', url: 'https://api.mosi.cn', entries: [mosi] },
  { id: 'minimax-cn', name: 'MiniMax 国内', url: 'https://api.minimax.cn', entries: [minimaxImage] },
  { id: 'novelai', name: 'NovelAI', url: 'https://image.novelai.net', entries: novelai },
];
export function getProjectImage(providerId: string, modelId: string) {
  return providers.find((p) => p.id === providerId)?.entries.find((entry) => entry.id === modelId);
}

export function projectModels(registry = builtinModels()) {
  for (const p of providers) {
    const original = registry.getProvider(p.id);
    const api = p.id + '-images';
    const additions: ImageModel<ImageApi>[] = p.entries.map((entry) => ({
      type: 'image',
      provider: p.id,
      id: entry.id,
      name: entry.name,
      api,
      baseUrl: p.url,
      output: ['image'],
      input: entry.acceptsImages ? ['text', 'image'] : ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }));
    if (additions.some((m) => registry.getModelOfType('image', p.id, m.id)))
      throw new Error('Duplicate image model in ' + p.id);
    const generateImages: ProviderImages['generateImages'] = async (model, context, options) => {
      const result = { model: model.id, provider: p.id, api, timestamp: Date.now() };
      try {
        const entry = getProjectImage(p.id, model.id);
        if (!entry || !options?.apiKey) throw new AppError('CREDENTIAL_NOT_CONFIGURED');
        const signal = options.signal ?? AbortSignal.timeout(900_000);
        signal.throwIfAborted();
        const drawing = await entry.buildRequest(piInput(context, options.metadata))({
          apiKey: options.apiKey,
          fetch: options.fetch ?? fetch,
          signal,
        });
        const { images, text, details } = Array.isArray(drawing) ? { images: drawing } : drawing;
        return {
          ...result,
          stopReason: 'stop',
          ...(details && { details }),
          output: [
            ...images.map((item) => ({
              type: 'image' as const,
              mimeType: item.mimeType,
              data: Buffer.from(item.bytes).toString('base64'),
            })),
            ...(text ? [{ type: 'text' as const, text }] : []),
          ],
        };
      } catch (error) {
        return {
          ...result,
          stopReason: options?.signal?.aborted ? 'aborted' : 'error',
          output: [],
          errorMessage: error instanceof AppError ? error.code : 'PROVIDER_ERROR',
        };
      }
    };
    if (original) {
      registry.setProvider({
        ...original,
        getAllModels: () => [...(original.getAllModels?.() ?? original.getModels()), ...additions],
        generateImages: (model, context, options) =>
          p.entries.some((entry) => entry.id === model.id) || !original.generateImages
            ? generateImages(model, context, options)
            : original.generateImages(model, context, options),
      });
    } else {
      registry.setProvider(
        createProvider({
          id: p.id,
          name: p.name,
          baseUrl: p.url,
          models: additions,
          images: { [api]: { generateImages } },
          auth: { apiKey: envApiKeyAuth(p.name, []) },
        }),
      );
    }
  }
  return registry;
}
