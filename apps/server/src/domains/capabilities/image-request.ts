import {z} from 'zod';
import {imageCountLimit, imageDefaultTimeoutMs, imageMaxTimeoutMs, imagePromptLimit} from '@sillyrealms/sdk/image-contract';
import {id, stageBinding} from '../../shared/stage-binding.js';

export const imageSubmission = z.strictObject({
  sessionId: id, binding: stageBinding, modelConfigId: id,
  timeoutMs: z.int().positive().max(imageMaxTimeoutMs).default(imageDefaultTimeoutMs),
  directory: z.string().optional(),
  prompt: z.string().refine(text => Array.from(text).length <= imagePromptLimit).optional(),
  references: z.array(z.strictObject({
    role: z.enum(['source','reference','mask']), assetPath: z.string().startsWith('sr-asset://'),
  })).max(imageCountLimit).optional(),
  options: z.strictObject({
    size: z.strictObject({width:z.int().positive(), height:z.int().positive()}).optional(),
    aspectRatio: z.string().optional(), count: z.int().positive().max(imageCountLimit).optional(),
    seed: z.int().optional(), negativePrompt: z.string().optional(),
    outputMimeType: z.enum(['image/png','image/jpeg','image/webp']).optional(),
  }).optional(),
  providerOptions: z.record(z.string(), z.json()).optional(),
}).refine(input => Boolean(input.prompt?.trim() || input.references?.length), '需要提示词或参考图片');
export type ImageSubmission = z.infer<typeof imageSubmission>;
