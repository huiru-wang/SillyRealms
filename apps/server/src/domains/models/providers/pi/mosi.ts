import { z } from 'zod';
import { checkedMedia, invalidOutput, postJson, readBody } from '../media.js';
import { invalid, size, type ImageEntry } from './definition.js';

const options = z.strictObject({
  outputMimeType: z.literal('image/png').optional(),
  size: size(256, 2048, 16)
    .refine((s) => s.width * s.height <= 2097152)
    .optional(),
  negativePrompt: z.string().max(4000).optional(),
  count: z.literal(1).optional(),
  seed: z.int().nonnegative().optional(),
});
const controls = z.strictObject({
  promptEnhance: z.boolean().optional(),
  steps: z.int().min(1).max(100).optional(),
  guidanceScale: z.number().min(0).max(10).optional(),
  watermark: z.boolean().optional(),
});
export const mosi: ImageEntry = {
  id: 'moss-image-sft-1.0',
  name: 'MOSS-Image SFT',
  supportsTextToImage: true,
  acceptsImages: false,
  buildRequest(input) {
    if (input.references.length) invalid('MOSS 文生图只接受文本');
    const prompt = z.string().trim().min(1).max(4000).parse(input.prompt);
    const opts = options.parse(input.options ?? {}),
      p = controls.parse(input.providerOptions ?? {});
    return async (io) => {
      const raw = await postJson(io, 'https://api.mosi.cn/v1/images/generations', {
        model: mosi.id,
        prompt,
        size: opts.size && opts.size.width + 'x' + opts.size.height,
        n: 1,
        seed: opts.seed,
        negative_prompt: opts.negativePrompt,
        prompt_enhance: p.promptEnhance,
        num_inference_steps: p.steps,
        guidance_scale: p.guidanceScale,
        output_watermark: p.watermark === undefined ? undefined : { enabled: p.watermark },
        response_format: 'url',
      });
      const data = z
        .array(z.object({ url: z.url() }))
        .length(1)
        .parse(JSON.parse(raw.toString()).data);
      const url = new URL(data[0]!.url);
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.port ||
        !/(^|\.)(mosi|moss)\.cn$/.test(url.hostname)
      )
        return invalidOutput();
      const bytes = await readBody(await io.fetch(url, { signal: io.signal, redirect: 'error' }));
      return [checkedMedia(bytes, 'image/png')];
    };
  },
};
