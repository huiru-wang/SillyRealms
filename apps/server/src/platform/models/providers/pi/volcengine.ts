import { z } from 'zod';
import { invalidOutput } from '../media.js';
import { invalid, size, type ImageEntry, type Drawing } from './definition.js';
import { dataUrl, dimensions, imageData, requestImage } from './native-image.js';

const models = [
  ['5.5', '5-5-261028', ['1K', '1.5K', '2K'], 921600, 8294400],
  ['5.0 Pro', '5-0-pro-260628', ['1K', '1.5K', '2K'], 921600, 4624220],
  ['5.0 Flash', '5-0-flash-260915', ['1K', '1.5K', '2K'], 921600, 4624220],
  ['5.0 Lite', '5-0-lite-260128', ['2K', '3K', '4K'], 3686400, 16777216],
  ['4.5', '4-5-251128', ['2K', '4K'], 3686400, 16777216],
  ['4.0', '4-0-260415', ['1K', '2K', '4K'], 921600, 16777216],
] as const;
const options = z.strictObject({
  size: size(1, 16384).optional(),
  resolution: z.string().optional(),
  count: z.literal(1).optional(),
  outputMimeType: z.enum(['image/png', 'image/jpeg']).optional(),
});
const controls = z.strictObject({
  watermark: z.boolean().optional(),
  background: z.enum(['transparent', 'opaque', 'auto']).optional(),
  safety_identifier: z.string().min(1).max(64).optional(),
  optimize_prompt_options: z.strictObject({ mode: z.enum(['standard', 'fast']) }).optional(),
  tools: z
    .array(z.strictObject({ type: z.literal('web_search') }))
    .max(1)
    .optional(),
  sequential_image_generation: z.enum(['auto', 'disabled']).optional(),
  sequential_image_generation_options: z.strictObject({ max_images: z.int().min(1).max(15) }).optional(),
  layer_decomposition: z.boolean().optional(),
  layer_decomposition_options: z.strictObject({ max_images: z.int().min(2).max(100) }).optional(),
});
const coord = z.int().nonnegative();
const response = z.object({
  data: z
    .array(
      z.object({
        b64_json: z.string(),
        z_index: coord.optional(),
        name: z.string().max(512).nullish(),
        description: z.string().max(4000).nullish(),
        bounding_box: z.object({ absolute: z.tuple([coord, coord, coord, coord]) }).nullish(),
      }),
    )
    .min(1)
    .max(100),
});
function layers(data: z.infer<typeof response>['data'], mime: string | undefined): Drawing {
  if (
    data.length < 2 ||
    data.some((d) => d.z_index === undefined) ||
    new Set(data.map((d) => d.z_index)).size !== data.length
  )
    return invalidOutput();
  data.sort((a, b) => a.z_index! - b.z_index!);
  if (data[0]!.z_index !== 0) return invalidOutput();
  return {
    images: data.map((d, i) => imageData(d.b64_json, i ? 'image/png' : mime)),
    details: data.map(({ z_index, name, description, bounding_box }, imageIndex) => {
      const [x, y, right, bottom] = bounding_box?.absolute ?? [0, 0, 0, 0];
      if (bounding_box && (right <= x || bottom <= y)) return invalidOutput();
      return {
        imageIndex,
        zIndex: z_index!,
        kind: imageIndex ? 'layer' : 'base',
        ...(name && { name }),
        ...(description && { description }),
        ...(bounding_box && { bounds: { x, y, width: right - x, height: bottom - y } }),
      };
    }),
  };
}
export const volcengine: ImageEntry[] = models.map(([version, suffix, tiers, min, max]) => {
  const id = 'doubao-seedream-' + suffix;
  const modern = version === '5.5' || version === '5.0 Pro' || version === '5.0 Flash';
  const maxReferences = modern ? 10 : 14;
  return {
    id,
    name: 'Doubao Seedream ' + version,
    supportsTextToImage: true,
    acceptsImages: true,
    maxReferences,
    buildRequest(input) {
      const opts = options.parse(input.options ?? {}),
        p = controls.parse(input.providerOptions ?? {});
      const split = p.layer_decomposition,
        group = p.sequential_image_generation === 'auto';
      const refs = input.references;
      const prompt = input.prompt.trim();
      if (!split && !prompt) invalid('需要提示词');
      if (refs.length > maxReferences || refs.some((r) => r.role === 'mask')) invalid('参考图数量或角色不支持');
      if (!modern && (p.layer_decomposition !== undefined || p.background || p.safety_identifier))
        invalid('此型号不支持拆层、背景或安全标识');
      if (p.background === 'auto' && version !== '5.5') invalid('仅 5.5 支持自动背景');
      if (p.background === 'transparent' && opts.outputMimeType === 'image/jpeg') invalid('透明背景需要 PNG');
      if (p.tools && version !== '5.0 Lite') invalid('仅 5.0 Lite 支持联网搜索');
      if (p.optimize_prompt_options?.mode === 'fast' && version !== '4.0' && version !== '5.0 Pro')
        invalid('此型号不支持快速优化');
      if (opts.outputMimeType && version.startsWith('4.')) invalid('此型号不支持指定输出格式');
      if (modern && p.sequential_image_generation) invalid('此型号不支持组图');
      if ((!group && p.sequential_image_generation_options) || (group && opts.count))
        invalid('组图需使用 auto 和独立数量上限');
      if (
        split &&
        (refs.length !== 1 || opts.size || opts.count || p.background || refs[0]!.image.mimeType === 'image/webp')
      )
        invalid('拆层需要一张 PNG 或 JPEG，不能指定像素、张数或背景');
      if (p.layer_decomposition_options && (!split || version !== '5.5')) invalid('仅 5.5 拆层支持指定层数');
      for (const r of refs) {
        const { width: w, height: h } = dimensions(r);
        if (
          w < 15 ||
          h < 15 ||
          w > 16 * h ||
          h > 16 * w ||
          w * h > 36000000 ||
          (split && w * h < 262144) ||
          r.image.data.length > 40 * 1024 * 1024
        )
          invalid('参考图尺寸或大小不支持');
      }
      const { size, resolution } = opts;
      if (
        resolution !== undefined &&
        (size || !(tiers.some((t) => t === resolution) || (split && resolution === 'auto')))
      )
        invalid('此型号不支持该分辨率组合');
      if (size) {
        const { width: w, height: h } = size;
        if (w * h < min || w * h > max || w > 16 * h || h > 16 * w) invalid('像素总量或比例超出范围');
      }
      const limit = split
        ? version === '5.5'
          ? (p.layer_decomposition_options?.max_images ?? 4)
          : 17
        : group
          ? (p.sequential_image_generation_options?.max_images ?? Math.min(4, 15 - refs.length))
          : 1;
      if (group && limit + refs.length > 15) invalid('参考图与组图合计最多 15 张');
      const mime = opts.outputMimeType ?? (p.background === 'transparent' ? 'image/png' : undefined);
      return async (io) => {
        const urls = refs.map(dataUrl);
        const body = {
          ...p,
          model: id,
          ...(prompt && { prompt }),
          response_format: 'b64_json',
          ...(urls.length && { image: urls.length === 1 ? urls[0] : urls }),
          size: size ? size.width + 'x' + size.height : resolution,
          ...(mime && { output_format: mime.slice(6) }),
          ...(group && { sequential_image_generation_options: { max_images: limit } }),
          ...(split && version === '5.5' && { layer_decomposition_options: { max_images: limit } }),
        };
        const { data } = await requestImage(
          io,
          'https://ark.cn-beijing.volces.com/api/v3/images/generations',
          body,
          response,
        );
        if (data.length > limit) return invalidOutput();
        return split ? layers(data, mime) : data.map((d) => imageData(d.b64_json, mime));
      };
    },
  };
});
