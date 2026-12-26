import { z } from 'zod';
import { invalidOutput } from '../media.js';
import { invalid, type ImageEntry, type Drawing } from './definition.js';
import { dimensions, imageData, overlay, requestImage } from './native-image.js';

const models = [
  ['gemini-nano-banana-3', 'Gemini Nano Banana 3', ['1K', '2K', '4K', '8K']],
  ['gemini-nano-banana-2.1', 'Gemini Nano Banana 2.1', ['512', '1K', '2K', '4K']],
  ['gemini-3.1-flash-lite-image', 'Gemini 3.1 Flash Lite Image', ['512', '1K', '2K', '4K']],
  ['gemini-3.1-flash-image', 'Gemini 3.1 Flash Image', ['512', '1K', '2K', '4K']],
  ['gemini-3-pro-image', 'Gemini 3 Pro Image', ['1K', '2K', '4K']],
  ['gemini-2.5-flash-image', 'Gemini 2.5 Flash Image', []],
] as const;
const ratios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const;
const options = z.strictObject({
  aspectRatio: z.enum([...ratios, '1:4', '4:1', '1:8', '8:1']).optional(),
  resolution: z.enum(['512', '1K', '2K', '4K', '8K']).optional(),
  count: z.literal(1).optional(),
  seed: z.int32().optional(),
  outputMimeType: z.enum(['image/png', 'image/jpeg', 'image/svg+xml']).optional(),
});
const generation = z.strictObject({
  responseModalities: z
    .array(z.enum(['IMAGE', 'TEXT']))
    .min(1)
    .max(2)
    .refine((m) => m.includes('IMAGE') && new Set(m).size === m.length)
    .optional(),
  imageConfig: z
    .strictObject({
      background: z.enum(['AUTO', 'OPAQUE', 'TRANSPARENT']).optional(),
      task: z.enum(['UPSCALE', 'SVG_LAYERING']).optional(),
    })
    .optional(),
  thinkingConfig: z
    .strictObject({
      thinkingLevel: z.enum(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']).optional(),
      includeThoughts: z.boolean().optional(),
      thinkingBudget: z.int().min(-1).max(32768).optional(),
    })
    .refine((t) => !(t.thinkingLevel && t.thinkingBudget !== undefined))
    .optional(),
  mediaResolution: z.enum(['MEDIA_RESOLUTION_LOW', 'MEDIA_RESOLUTION_MEDIUM', 'MEDIA_RESOLUTION_HIGH']).optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  topK: z.int().positive().optional(),
  maxOutputTokens: z.int().positive().optional(),
  stopSequences: z.array(z.string().min(1)).max(5).optional(),
  presencePenalty: z.number().min(-2).max(2).optional(),
  frequencyPenalty: z.number().min(-2).max(2).optional(),
});
const controls = z.strictObject({
  generationConfig: generation.optional(),
  systemInstruction: z
    .strictObject({
      parts: z
        .array(z.strictObject({ text: z.string().min(1).max(8000) }))
        .min(1)
        .max(16),
    })
    .optional(),
  safetySettings: z
    .array(
      z.strictObject({
        category: z.enum([
          'HARM_CATEGORY_HARASSMENT',
          'HARM_CATEGORY_HATE_SPEECH',
          'HARM_CATEGORY_SEXUALLY_EXPLICIT',
          'HARM_CATEGORY_DANGEROUS_CONTENT',
          'HARM_CATEGORY_CIVIC_INTEGRITY',
        ]),
        threshold: z.enum(['BLOCK_LOW_AND_ABOVE', 'BLOCK_MEDIUM_AND_ABOVE', 'BLOCK_ONLY_HIGH', 'BLOCK_NONE', 'OFF']),
      }),
    )
    .max(5)
    .refine((list) => new Set(list.map((s) => s.category)).size === list.length)
    .optional(),
});
const response = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.literal('STOP').optional(),
        content: z.object({
          parts: z.array(
            z.object({
              thought: z.boolean().optional(),
              text: z.string().optional(),
              inlineData: z.object({ mimeType: z.string(), data: z.string() }).optional(),
            }),
          ),
        }),
      }),
    )
    .length(1),
});

export const gemini: ImageEntry[] = models.map(([id, name, tiers]) => {
  const banana3 = id === 'gemini-nano-banana-3';
  const classic = id === 'gemini-2.5-flash-image';
  const maxReferences = classic ? 3 : 14;
  return {
    id,
    name,
    supportsTextToImage: true,
    acceptsImages: true,
    maxReferences,
    buildRequest(input) {
      const { resolution, aspectRatio, seed, outputMimeType: mime } = options.parse(input.options ?? {});
      const { generationConfig, ...params } = controls.parse(input.providerOptions ?? {});
      const { responseModalities = ['IMAGE'], imageConfig, ...rest } = generationConfig ?? {};
      const background = imageConfig?.background;
      const task = imageConfig?.task ?? (mime === 'image/svg+xml' ? 'SVG_LAYERING' : undefined);
      const svg = task === 'SVG_LAYERING',
        upscale = task === 'UPSCALE';
      const refs = input.references;
      const mask = refs.find((r) => r.role === 'mask');
      if (!input.prompt.trim() && !upscale && !svg) invalid('需要提示词');
      if (refs.length > maxReferences || refs.filter((r) => r.role === 'mask').length > 1)
        invalid('参考图或蒙版数量过多');
      if ((task || background || mask) && !banana3) invalid('此功能需要 Nano Banana 3');
      if (resolution && !tiers.some((t) => t === resolution)) invalid('该型号不支持此分辨率');
      if ((classic || id === 'gemini-3-pro-image') && aspectRatio && !ratios.some((r) => r === aspectRatio))
        invalid('此型号不支持该比例');
      if (classic && rest.thinkingConfig) invalid('此型号不支持思考配置');
      if (svg && ((mime && mime !== 'image/svg+xml') || background)) invalid('SVG 任务与背景或位图格式冲突');
      if (background === 'TRANSPARENT' && mime === 'image/jpeg') invalid('透明背景需要 PNG');
      if (upscale && (!refs.length || aspectRatio || !resolution || resolution === '1K' || mime === 'image/svg+xml'))
        invalid('放大需原图和 2K、4K 或 8K，不能改变比例');
      if (mask) {
        if (task || refs.filter((r) => r.role === 'source').length !== 1)
          invalid('蒙版编辑需要唯一底图且不能指定其他任务');
        overlay(refs[0], mask, false);
        const { width: w, height: h } = dimensions(mask);
        if (w * h < 512 * 512 || w * h > 2048 * 2048 || w > 8 * h || h > 8 * w) invalid('蒙版尺寸超限');
      }
      const config = {
        ...rest,
        seed,
        ...(mime && !svg
          ? {
              responseFormat: {
                image: { mimeType: mime === 'image/png' ? 'IMAGE_PNG' : 'IMAGE_JPEG', delivery: 'INLINE' },
                ...(responseModalities.includes('TEXT') && { text: {} }),
              },
            }
          : { responseModalities }),
        ...(aspectRatio || resolution || task || background
          ? { imageConfig: { aspectRatio, imageSize: resolution, task, background } }
          : {}),
      };
      return async (io): Promise<Drawing> => {
        const parts = [
          ...(input.prompt.trim() ? [{ text: input.prompt }] : []),
          ...refs.map(({ role, image: { data, mimeType } }) => ({
            inlineData: { data, mimeType },
            ...(mask &&
              role !== 'reference' && { imageMetadata: { referenceType: role === 'mask' ? 'MASK' : 'BASE_IMAGE' } }),
          })),
        ];
        const { candidates } = await requestImage(
          io,
          'https://generativelanguage.googleapis.com/v1beta/models/' + id + ':generateContent',
          { ...params, contents: [{ role: 'user', parts }], generationConfig: config },
          response,
          { 'x-goog-api-key': io.apiKey },
        );
        const visible = candidates[0]!.content.parts.filter((p) => !p.thought);
        const text = visible.flatMap((p) => (p.text ? [p.text] : [])).join('\n');
        const output = visible.flatMap((p) => (p.inlineData ? [p.inlineData] : []));
        if (!output.length || (upscale ? output.length !== refs.length : output.length > (banana3 ? 6 : 1)))
          return invalidOutput();
        if (svg && !output.some((item) => item.mimeType === 'image/svg+xml')) return invalidOutput();
        const images = output.map(({ data, mimeType }) => {
          if (
            svg
              ? !['image/png', 'image/svg+xml'].includes(mimeType)
              : !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) || (mime && mimeType !== mime)
          )
            return invalidOutput();
          return imageData(data, mimeType);
        });
        const result: Drawing = { images, ...(text && { text }) };
        if (svg)
          result.details = images.map(({ mimeType }, imageIndex) => ({
            imageIndex,
            kind: mimeType === 'image/svg+xml' ? 'final' : 'preview',
          }));
        else if (!upscale && images.length > 1)
          result.details = images.map((_, imageIndex) => ({ imageIndex, kind: 'layer', zIndex: imageIndex }));
        return result;
      };
    },
  };
});
