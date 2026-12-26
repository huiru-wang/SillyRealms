import { z } from 'zod';
import { mediaLimit } from '../media.js';
import { invalid, size, type Reference } from './definition.js';

export const options = z.strictObject({
  outputMimeType: z.enum(['image/png', 'image/webp']).optional(),
  size: size(64, 2048, 64).optional(),
  negativePrompt: z.string().optional(),
  seed: z.uint32().optional(),
  count: z.int().min(1).max(4).optional(),
});

const unit = z.number().min(0).max(1);
const integer = z.int().nonnegative();
const text = z.string();
const name = z.string().trim().min(1);
// V4+ Vibe Transfer accepts the encoded feature blob, not a picture. Encoding
// separately may be billable, so a generation never starts an encoding request.
const encodedVibe = z.base64().min(4)
  .refine(value => !/^(iVBORw0KGgo|\/9j\/|UklGR)/.test(value), '需要预编码 Vibe，不能传原图');
const condition = z.strictObject({
  caption: z.strictObject({
    base_caption: text.optional(),
    char_captions: z.array(z.strictObject({
      char_caption: text,
      centers: z.array(z.strictObject({ x: unit, y: unit })).optional(),
    })).nullish(),
  }),
  use_coords: z.boolean().optional(),
  use_order: z.boolean().optional(),
  legacy_uc: z.boolean().optional(),
});
const img2img = z.strictObject({
  strength: unit.optional(),
  noise: unit.optional(),
  extra_noise_seed: integer.optional(),
  color_correct: z.boolean().optional(),
});

// NovelAI image.RequestParameters. Common options and source/mask have a single
// owner in ImageInput. Other image fields are indices into the authorized assets.
export const controls = z.strictObject({
  steps: z.int().min(1).max(50).optional(),
  scale: z.number().positive().max(30).optional(),
  sampler: name.optional(),
  noise_schedule: name.optional(),
  params_version: integer.optional(),
  prompt: text.optional(),
  cfg_rescale: z.number().optional(),
  dynamic_thresholding: z.boolean().optional(),
  legacy: z.boolean().optional(),
  legacy_v3_extend: z.boolean().optional(),
  qualityToggle: z.boolean().optional(),
  sm: z.boolean().optional(),
  sm_dyn: z.boolean().optional(),
  ucPreset: integer.optional(),
  prefer_brownian: z.boolean().optional(),
  deliberate_euler_ancestral_bug: z.boolean().optional(),
  skip_cfg_above_sigma: z.number().optional(),
  stream: z.enum(['sse', 'msgpack']).optional(),
  upscale: z.strictObject({ declared_blur_sigma: z.number().optional() }).optional(),
  upscaled_enhance: z.boolean().optional(),
  straight_alpha: z.boolean().optional(),
  tag_hint_transparent_background: z.boolean().optional(),
  tag_hint_uc_preset: z.int().optional(),
  tag_hint_qt: z.int().optional(),
  v4_prompt: condition.optional(),
  v4_negative_prompt: condition.optional(),
  ...img2img.shape,
  img2img: img2img.optional(),
  add_original_image: z.boolean().optional(),
  reference_image: integer.optional(),
  reference_information_extracted: unit.optional(),
  reference_strength: z.number().nonnegative().optional(),
  reference_image_multiple: z.array(z.union([integer, encodedVibe])).max(16).nullish(),
  reference_information_extracted_multiple: z.array(unit).nullish(),
  reference_strength_multiple: z.array(z.number().nonnegative()).nullish(),
  controlnet_condition: integer.optional(),
  controlnet_model: name.optional(),
  controlnet_strength: z.number().nullish(),
  director_reference_images: z.array(integer).nullish(),
  director_reference_descriptions: z.array(condition).nullish(),
  director_reference_information_extracted: z.array(unit).nullish(),
  director_reference_strength_values: z.array(z.number().nonnegative()).nullish(),
  director_reference_secondary_strength_values: z.array(unit).nullish(),
});

type Controls = z.infer<typeof controls>;

function aligned(count: number, ...arrays: (unknown[] | null | undefined)[]) {
  if (arrays.some(a => a && a.length !== count)) invalid('参考图和对应的参数数量不一致');
}

export function bindImages(p: Controls, refs: Reference[], inpaint: boolean, modern: boolean) {
  const used = new Set<number>();
  function bind(index: number) {
    const ref = refs[index];
    if (!ref || ref.role !== 'reference' || used.has(index)) invalid('参考图索引无效、角色错误或重复绑定');
    used.add(index);
    return ref.image.data;
  }
  const multiple = p.reference_image_multiple;
  const director = p.director_reference_images;
  let bytes = refs.reduce((sum, ref) => sum + Buffer.byteLength(ref.image.data, 'base64'), 0);
  function bindVibe(value: number | string) {
    if (typeof value === 'number') {
      if (modern) invalid('V4 及以上使用预编码 Vibe');
      return bind(value);
    }
    if (!modern) invalid('V3 使用参考图索引');
    bytes += Buffer.byteLength(value, 'base64');
    if (bytes > mediaLimit) invalid('参考图和 Vibe 总大小超过限制');
    return value;
  }
  aligned(multiple?.length ?? 0, p.reference_information_extracted_multiple, p.reference_strength_multiple);
  aligned(director?.length ?? 0, p.director_reference_descriptions, p.director_reference_information_extracted,
    p.director_reference_strength_values, p.director_reference_secondary_strength_values);
  if (p.reference_image === undefined && (p.reference_information_extracted !== undefined || p.reference_strength !== undefined))
    invalid('缺少 reference_image');
  if (p.controlnet_condition === undefined && (p.controlnet_model !== undefined || p.controlnet_strength != null))
    invalid('缺少 controlnet_condition');
  if (director?.length && (multiple?.length || p.reference_image !== undefined))
    invalid('Precise Reference 与 Vibe Transfer 不能同时使用');
  const bound = {
    reference_image: p.reference_image === undefined ? undefined : bind(p.reference_image),
    reference_image_multiple: multiple == null ? multiple : multiple.map(bindVibe),
    director_reference_images: director == null ? director : director.map(bind),
    controlnet_condition: p.controlnet_condition === undefined ? undefined : bind(p.controlnet_condition),
  };
  // Existing callers use a single unbound reference as the img2img source.
  const sources = refs.filter(r => r.role === 'source' || (!used.size && !multiple?.length && r.role === 'reference'));
  const masks = refs.filter(r => r.role === 'mask');
  if (sources.length + masks.length + used.size !== refs.length) invalid('存在未绑定的参考图');
  if (sources.length > 1 || masks.length !== Number(inpaint) || (inpaint && !sources.length))
    invalid('局部重绘需要一张原图和一张蒙版，图文生图只接受一张原图');
  const image = sources[0]?.image.data;
  if (!image && Object.keys(img2img.shape).some(key => Object.hasOwn(p, key))) invalid('图生图参数需要原图');
  if (p.img2img && !inpaint) invalid('嵌套 img2img 仅用于局部重绘');
  return {
    ...bound, image, mask: masks[0]?.image.data,
    strength: p.strength ?? (image && !p.img2img ? 0.7 : undefined),
    noise: p.noise ?? (image && !p.img2img ? 0 : undefined),
  };
}
