import { z } from 'zod';
import { invalidOutput } from '../media.js';
import { invalid, size, type ImageEntry } from './definition.js';
import { dataUrl, imageData, overlay, requestImage } from './native-image.js';

const options = z.strictObject({
  size: size(16, 3840, 16)
    .refine(({ width: w, height: h }) => w * h >= 655360 && w * h <= 8294400 && w <= 3 * h && h <= 3 * w)
    .optional(),
  count: z.int().min(1).max(10).default(1),
  outputMimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']).default('image/png'),
});
const controls = z.strictObject({
  quality: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'auto']).optional(),
  complexity: z.enum(['low', 'medium', 'high']).optional(),
  background: z.enum(['transparent', 'opaque', 'auto']).optional(),
  moderation: z.enum(['low', 'auto']).optional(),
  output_compression: z.int().min(0).max(100).optional(),
  safety_identifier: z.string().min(1).max(128).optional(),
  markup: z.int().min(1).max(15).optional(),
  frame_count: z.int().min(2).max(16).optional(),
  frame_duration_ms: z.int().min(20).max(2000).optional(),
  svg: z
    .strictObject({
      model: z.string().min(1).max(128),
      reasoning_effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
    })
    .optional(),
});
const response = z.object({
  data: z
    .array(z.object({ b64_json: z.string() }))
    .min(1)
    .max(10),
});
export const openai: ImageEntry[] = ['2.6-flare', '2.6-sunburst', '2.5-flare', '2.5-sunburst', '2'].map((version) => ({
  id: 'gpt-image-' + version,
  name: 'GPT Image ' + version.replace('-', ' '),
  supportsTextToImage: true,
  acceptsImages: true,
  maxReferences: 16,
  buildRequest(input) {
    const prompt = z.string().trim().min(1).parse(input.prompt);
    const { size, count: n, outputMimeType: mime } = options.parse(input.options ?? {});
    const { markup, ...p } = controls.parse(input.providerOptions ?? {});
    const refs = input.references;
    if (
      refs.length > 16 ||
      refs.some((r, i) => (i > 0 && r.role === 'source') || r.image.data.length >= (50 * 1024 * 1024 * 4) / 3)
    )
      invalid('最多 16 张图片，每张小于 50 MB，source 必须排首位');
    const mask = refs.find((r) => r.role === 'mask');
    if (refs.filter((r) => r.role === 'mask').length > 1 || (mask && markup !== undefined))
      invalid('最多一个 mask 或 markup');
    if (version === '2' && (markup !== undefined || p.quality === 'max' || p.quality === 'xhigh'))
      invalid('此选项需要 2.5 或更高版本');
    const mark = markup === undefined ? undefined : refs[markup];
    if (markup !== undefined && mark?.role !== 'reference') invalid('markup 必须指向 reference');
    if (mask && mask.image.data.length >= (4 * 1024 * 1024 * 4) / 3) invalid('蒙版必须小于 4 MB');
    if (mask || mark) overlay(refs[0], (mask ?? mark)!, true);
    if (p.background === 'transparent' && mime !== 'image/png' && mime !== 'image/webp')
      invalid('透明背景需要 PNG 或 WebP');
    if (p.output_compression !== undefined && mime !== 'image/jpeg' && mime !== 'image/webp')
      invalid('仅 JPEG 和 WebP 支持压缩参数');
    if (mime === 'image/gif') {
      if (mask || (size && size.width * size.height * (p.frame_count ?? 9) > 64 * 1024 * 1024))
        invalid('GIF 不支持蒙版或超出像素预算');
    } else if (p.frame_count !== undefined || p.frame_duration_ms !== undefined) invalid('帧设置需要 GIF 输出');
    if (mime === 'image/svg+xml' ? n !== 1 : p.svg !== undefined) invalid('SVG 配置需要单张 SVG 输出');
    const images = refs.filter((r) => r !== mask && r !== mark);
    const endpoint = images.length ? 'edits' : 'generations';
    const object = (ref: (typeof refs)[number]) => ({ image_url: dataUrl(ref) });
    return async (io) => {
      const body = {
        ...p,
        model: 'gpt-image-' + version,
        prompt,
        n,
        output_format: mime === 'image/svg+xml' ? 'svg' : mime.slice(6),
        ...(size && { size: size.width + 'x' + size.height }),
        ...(images.length && { images: images.map(object) }),
        ...(images.length && version === '2.6-sunburst' && { store: false }),
        ...(mask && { mask: object(mask) }),
        ...(mark && { markup: object(mark) }),
      };
      const { data } = await requestImage(io, 'https://api.openai.com/v1/images/' + endpoint, body, response);
      if (data.length !== n) return invalidOutput();
      return data.map((item) => imageData(item.b64_json, mime));
    };
  },
}));
