import type { ImageContent, ImagesContext } from '@earendil-works/pi-ai';
import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { checkedMedia, decode64, type Media, type Transport } from '../media.js';

export const role = z.enum(['reference', 'source', 'mask']);
export const size = (min: number, max: number, step = 1) => {
  const side = z.int().min(min).max(max).multipleOf(step);
  return z.strictObject({ width: side, height: side });
};
export type Reference = { role: z.infer<typeof role>; image: ImageContent };
export type ImageCall = { prompt: string; references: Reference[]; options?: unknown; providerOptions?: unknown };
export type Draw = (io: Transport) => Promise<Media[]>;
export type ImageEntry = {
  id: string;
  name: string;
  supportsTextToImage: boolean;
  acceptsImages: boolean;
  buildRequest(input: ImageCall): Draw;
};
export function invalid(message: string): never {
  throw new AppError('INVALID_REQUEST', message);
}
export function piInput(context: ImagesContext, metadata: Record<string, unknown> = {}): ImageCall {
  const fields = z
    .strictObject({
      roles: z.array(role).optional(),
      options: z.unknown().optional(),
      providerOptions: z.unknown().optional(),
    })
    .parse(metadata);
  const images = context.input.filter((block) => block.type === 'image');
  if (fields.roles && images.length !== fields.roles.length) invalid('参考图片角色数量不匹配');
  const prompt = context.input
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  const references = images.map((image, index) => {
    checkedMedia(decode64(image.data), image.mimeType);
    return { role: fields.roles?.[index] ?? ('reference' as const), image };
  });
  return { prompt, references, options: fields.options, providerOptions: fields.providerOptions };
}
