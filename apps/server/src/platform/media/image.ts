import {z} from 'zod';
import {imageCountLimit, imageReferenceLimit, imageDefaultTimeoutMs, imageMaxTimeoutMs, imagePromptLimit} from '@sillyrealms/contracts/media';
const id=z.string().min(1);

export const imageSubmission = z.strictObject({
  modelConfigId: id,
  timeoutMs: z.int().positive().max(imageMaxTimeoutMs).default(imageDefaultTimeoutMs),
  directory: z.string().optional(),
  prompt: z.string().refine(text => Array.from(text).length <= imagePromptLimit).optional(),
  references: z.array(z.strictObject({
    role: z.enum(['source','reference','mask']), assetPath: z.string().startsWith('sr-asset://'),
  })).max(imageReferenceLimit).optional(),
  options: z.strictObject({
    size: z.strictObject({width:z.int().positive(), height:z.int().positive()}).optional(),
    aspectRatio: z.string().optional(), count: z.int().positive().max(imageCountLimit).optional(),
    seed: z.int().optional(), negativePrompt: z.string().optional(),
    resolution:z.string().trim().min(1).max(16).optional(),
    outputMimeType: z.enum(['image/png','image/jpeg','image/webp','image/gif','image/svg+xml']).optional(),
  }).optional(),
  providerOptions: z.record(z.string(), z.json()).optional(),
}).refine(input => Boolean(input.prompt?.trim() || input.references?.length), '需要提示词或参考图片')
  .refine(input => !(input.options?.size && input.options.resolution), 'size 与 resolution 互斥');
export type ImageSubmission = z.infer<typeof imageSubmission>;
