import { z } from 'zod';
import { checkedMedia, decode64, imageJsonLimit, invalidOutput, postJson } from '../media.js';
import { invalid, size, type ImageEntry } from './definition.js';

const options = z.strictObject({
  size: size(1, 20000000)
    .refine(
      ({ width, height }) =>
        width * height >= 655360 && width * height <= 20000000 && width <= 3 * height && height <= 3 * width,
    )
    .optional(),
  aspectRatio: z
    .string()
    .regex(/^[1-9]\d{0,2}:[1-9]\d{0,2}$/)
    .refine((value) => {
      const [x, y] = value.split(':').map(Number) as [number, number];
      return x <= 300 && y <= 300 && x <= 3 * y && y <= 3 * x;
    })
    .optional(),
  count: z.int().min(1).max(10).optional(),
  outputMimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']).optional(),
});
const controls = z.strictObject({ area: z.enum(['1K', '2K', '4K']).optional() });
export const minimaxImage: ImageEntry = {
  id: 'MiniMax-H3-Image',
  name: 'MiniMax H3 Image',
  supportsTextToImage: true,
  acceptsImages: true,
  maxReferences: 16,
  buildRequest(input) {
    const prompt = z.string().trim().min(1).parse(input.prompt);
    const opts = options.parse(input.options ?? {});
    const p = controls.parse(input.providerOptions ?? {});
    if (opts.size && (opts.aspectRatio || p.area)) invalid('size 与 aspectRatio、area 互斥');
    if (input.references.length > 16 || input.references.some((ref) => ref.role === 'mask'))
      invalid('H3 Image 支持最多 16 张参考图');
    const images = input.references.map(({ image }) => ({
      image_url: 'data:' + image.mimeType + ';base64,' + image.data,
    }));
    const count = opts.count ?? 1;
    const mime = opts.outputMimeType ?? 'image/png';
    const pixels = opts.size
      ? opts.size.width * opts.size.height
      : { '1K': 1024, '2K': 2048, '4K': 4096 }[p.area ?? '4K'] ** 2;
    if (count * pixels > (mime === 'image/png' ? 20_000_000 : 80_000_000))
      invalid('图片数量与尺寸超过 Base64 输出面积上限');
    return async (io) => {
      const path = images.length ? 'edits' : 'generations';
      const raw = await postJson(io, 'https://api.minimax.cn/v1/images/' + path, {
        model: minimaxImage.id,
        prompt,
        n: count,
        images: images.length ? images : undefined,
        size: opts.size && opts.size.width + 'x' + opts.size.height,
        aspect_ratio: opts.aspectRatio,
        area: p.area,
        response_format: 'b64_json',
        output_format: mime.slice(6),
      }, undefined, imageJsonLimit);
      const data = JSON.parse(raw.toString()).data;
      if (!Array.isArray(data) || data.length !== count) return invalidOutput();
      return data.map((item) => checkedMedia(decode64(item?.b64_json), mime));
    };
  },
};
