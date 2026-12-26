import type { ImagesContext, Models } from '@earendil-works/pi-ai';
import { resolveModelProxy, type ReadProxyUrl } from './transport.js';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { raceAbort } from './race-abort.js';
import {
  assetRef,
  checkReference,
  checkedMedia,
  decode64,
  invalidOutput,
  mediaLimit,
  type Media,
  type ResolveRef,
} from './media.js';
import { getProjectImage } from './pi/index.js';
import { imageDetail, piInput, role, type Drawing } from './pi/definition.js';
import type { Resources as TtsResources } from './tts/definition.js';
import { getTtsModel } from './tts/index.js';
import type {Config as ModelConfig} from '../store.js';
type ModelReader={require(id:string):ModelConfig};
type ModelConfigUsecases={snapshot(id:string):Promise<{config:ModelConfig;apiKey:string}>};
type Resources = { signal?: AbortSignal; resolveRef?: ResolveRef };
type ImageResult = Drawing;
type Prepared<K extends 'tts' | 'image', R> = {
  operation: K;
  modelConfigId: string;
  providerId: string;
  modelId: string;
  execute(signal: AbortSignal): Promise<R>;
};
type PreparedTts = Prepared<'tts', Media>;
type PreparedImage = Prepared<'image', ImageResult>;
const imageInput = z.strictObject({
  prompt: z.string().optional(),
  references: z
    .array(z.strictObject({ role, asset: assetRef }))
    .max(16)
    .optional(),
  options: z.record(z.string(), z.json()).optional(),
  providerOptions: z.record(z.string(), z.json()).optional(),
});

function requireTts(config: ModelConfig) {
  if (!config.taskTags.includes('text-to-speech')) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
  const model = getTtsModel(config.providerId, config.modelId);
  if (!model) throw new AppError('MODEL_NOT_FOUND');
  return model;
}
function identity(config: ModelConfig) {
  return { modelConfigId: config.id, providerId: config.providerId, modelId: config.modelId };
}

export function createModelOps(
  models: Pick<ModelReader, 'require'>,
  registry: Models,
  configs: Pick<ModelConfigUsecases, 'snapshot'>,
  transport: typeof fetch = fetch,
  readProxyUrl?: ReadProxyUrl,
) {
  function describe(id: string, operation: 'tts') {
    if (operation !== 'tts') throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
    const config = models.require(id);
    const model = requireTts(config);
    return { ...identity(config), operation, schemaVersion: model.schemaVersion, requestSchema: model.describe() };
  }

  async function prepare(operation: 'tts', input: unknown, resources?: Partial<TtsResources>): Promise<PreparedTts>;
  async function prepare(operation: 'image', input: unknown, resources?: Resources): Promise<PreparedImage>;
  async function prepare(
    ...args: [operation: 'tts', input: unknown, resources?: Partial<TtsResources>|undefined] |
      [operation: 'image', input: unknown, resources?: Resources|undefined]
  ): Promise<PreparedTts | PreparedImage> {
    const [operation, input, resources] = args;
    const signal = resources?.signal ?? new AbortController().signal;
    try {
      signal.throwIfAborted();
      const { modelConfigId, ...fields } = z.looseObject({ modelConfigId: z.string().min(1) }).parse(input);
      const { config, apiKey } = await raceAbort(configs.snapshot(modelConfigId), signal);
      const info = identity(config);
      const proxy = resolveModelProxy(config.useProxy, readProxyUrl);
      if (operation === 'tts') {
        const synthesize = await raceAbort(
          requireTts(config).buildRequest(fields, { signal, ...resources?.resolveRef&&{resolveRef:resources.resolveRef} }),
          signal,
        );
        return {
          ...info, operation,
          async execute(active) {
            try {
              return await synthesize({ apiKey, signal: active, fetch: proxy?.fetch ?? transport, ...proxy&&{openSocket:proxy.openSocket} });
            } catch (error) {
              throw proxy?.failure ?? error;
            }
          },
        };
      }
      const request = imageInput.parse(fields);
      const refs = request.references ?? [];
      const task = refs.length ? 'image-text-to-image' : 'text-to-image';
      if (!config.taskTags.includes(task)) throw new AppError('MODEL_CAPABILITY_UNSUPPORTED');
      const model = registry.getModelOfType('image', config.providerId, config.modelId);
      if (!model) throw new AppError('MODEL_NOT_FOUND');
      const project = getProjectImage(config.providerId, config.modelId);
      if (refs.length > (project?.maxReferences ?? 4)) throw new AppError('INVALID_REQUEST', '参考图过多');
      const network = proxy?.piOptions(model.api) ?? { fetch: transport };
      const context: ImagesContext = { input: [] };
      if (request.prompt?.trim()) context.input.push({ type: 'text', text: request.prompt });
      let size = 0;
      for (const ref of refs) {
        if (!resources?.resolveRef) throw new AppError('INVALID_REQUEST', '需要参考图片读取器');
        const { bytes, mimeType } = await raceAbort(resources?.resolveRef(ref.asset, signal), signal);
        size += bytes.length;
        if (size > mediaLimit) throw new AppError('INVALID_REQUEST', '参考图片无效或过大');
        checkReference({ bytes, mimeType }, ['image/png', 'image/jpeg', 'image/webp']);
        context.input.push({ type: 'image', mimeType, data: Buffer.from(bytes).toString('base64') });
      }
      if (!context.input.length) throw new AppError('INVALID_REQUEST', '需要提示词或参考图片');
      const metadata = {
        roles: refs.map((ref) => ref.role),
        options: request.options,
        providerOptions: request.providerOptions,
      };
      if (project) project.buildRequest(piInput(context, metadata));
      else if (
        Object.keys(request.options ?? {}).length ||
        Object.keys(request.providerOptions ?? {}).length ||
        refs.some((r) => r.role === 'mask')
      )
        throw new AppError('INVALID_REQUEST', '此 Pi 模型未声明这些参数或蒙版');
      return {
        ...info,
        operation,
        async execute(active) {
          const result = await registry.generateImages(model, context, {
            apiKey,
            signal: active,
            maxRetries: 0,
            ...network,
            ...project&&{metadata},
          });
          if (result.stopReason === 'aborted') throw new AppError('RUN_STOPPED');
          if (result.stopReason !== 'stop' && proxy?.failure) throw proxy.failure;
          if (result.stopReason !== 'stop')
            throw new AppError(
              result.errorMessage === 'MODEL_OUTPUT_INVALID' ? 'MODEL_OUTPUT_INVALID' : 'PROVIDER_ERROR',
            );
          const images: Media[] = [],
            text: string[] = [];
          let total = 0;
          for (const block of result.output) {
            if (block.type === 'text') {
              text.push(block.text);
              continue;
            }
            const bytes = decode64(block.data);
            total += bytes.length;
            if (total > mediaLimit) return invalidOutput();
            images.push(checkedMedia(bytes, block.mimeType));
          }
          if (!images.length || (!project && images.length > 4)) return invalidOutput();
          const output: Drawing = { images, ...(text.length && { text: text.join('\n') }) };
          if (project && 'details' in result) {
            const parsed = z.array(imageDetail).length(images.length).safeParse(result.details);
            if (!parsed.success || parsed.data.some((d,i) => d.imageIndex !== i)) return invalidOutput();
            output.details = parsed.data;
          }
          return output;
        },
      };
    } catch (error) {
      if (signal.aborted) throw new AppError('RUN_STOPPED');
      if (error instanceof z.ZodError)
        throw new AppError('INVALID_REQUEST', error.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', '));
      throw error;
    }
  }

  async function execute<R>(prepared: { execute(signal: AbortSignal): Promise<R> }, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(900_000);
    const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      active.throwIfAborted();
      return await raceAbort(prepared.execute(active), active);
    } catch (error) {
      if (signal?.aborted) throw new AppError('RUN_STOPPED');
      if (error instanceof AppError) throw error;
      throw new AppError('PROVIDER_ERROR');
    }
  }
  return {
    describe,
    prepare,
    synthesizeSpeech: (prepared: PreparedTts, signal?: AbortSignal) => execute(prepared, signal),
    generateImages: (prepared: PreparedImage, signal?: AbortSignal) => execute(prepared, signal),
  };
}
