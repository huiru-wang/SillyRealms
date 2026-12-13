import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { checkedMedia, decode64, invalidOutput, postJson } from '../media.js';
import { invalid, size, type ImageEntry } from './definition.js';

const models = [
  ['V5 Full', 'nai-diffusion-5-full', 'nai-diffusion-5-full-inpainting'],
  ['V5 Full (Medium Effort)', 'nai-diffusion-5-full-medium', 'nai-diffusion-5-full-medium-inpainting'],
  ['V5 Curated', 'nai-diffusion-5-curated'],
  ['V4.5 Full', 'nai-diffusion-4-5-full', 'nai-diffusion-4-5-full-inpainting'],
  ['V4.5 Curated', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-5-curated-inpainting'],
  ['V4 Full', 'nai-diffusion-4-full', 'nai-diffusion-4-full-inpainting'],
  ['V4 Curated', 'nai-diffusion-4-curated-preview', 'nai-diffusion-4-curated-inpainting'],
  ['Anime V3', 'nai-diffusion-3', 'nai-diffusion-3-inpainting'],
  ['Furry V3', 'nai-diffusion-furry-3', 'nai-diffusion-furry-3-inpainting'],
] as const;
const options = z.strictObject({
  outputMimeType: z.enum(['image/png', 'image/webp']).optional(),
  size: size(64, 2048, 64).optional(),
  negativePrompt: z.string().optional(),
  seed: z.uint32().optional(),
  count: z.int().min(1).max(4).optional(),
});
const controls = z.strictObject({
  steps: z.int().min(1).max(50).optional(),
  scale: z.number().positive().max(30).optional(),
  strength: z.number().min(0).max(1).optional(),
  noise: z.number().min(0).max(1).optional(),
});

function entry(id: string, name: string, inpaint: boolean): ImageEntry {
  return {
    id,
    name: 'NovelAI ' + name,
    supportsTextToImage: !inpaint,
    acceptsImages: true,
    buildRequest(input) {
      const prompt = z.string().trim().min(1).parse(input.prompt);
      const refs = input.references;
      const sources = refs.filter((ref) => ref.role !== 'mask'),
        masks = refs.filter((ref) => ref.role === 'mask');
      if (sources.length > 1 || masks.length !== Number(inpaint) || (inpaint && sources.length !== 1))
        invalid('局部重绘需要一张原图和一张蒙版，图文生图只接受一张原图');
      const opts = options.parse(input.options ?? {}),
        p = controls.parse(input.providerOptions ?? {});
      if (!sources.length && (p.strength !== undefined || p.noise !== undefined)) invalid('strength 和 noise 需要原图');
      const count = opts.count ?? 1,
        negative = opts.negativePrompt ?? '';
      const mime = opts.outputMimeType ?? 'image/png';
      const modern = /^nai-diffusion-[45]/.test(id);
      const caption = (text: string) => ({
        caption: { base_caption: text, char_captions: [] },
        use_coords: false,
        use_order: true,
      });
      const parameters = {
        width: opts.size?.width ?? 832,
        height: opts.size?.height ?? 1216,
        n_samples: count,
        negative_prompt: negative,
        steps: p.steps ?? 28,
        scale: p.scale ?? 5,
        sampler: 'k_euler_ancestral',
        noise_schedule: 'karras',
        image_format: mime.slice(6),
        params_version: modern ? 4 : 3,
        v4_prompt: modern ? caption(prompt) : undefined,
        v4_negative_prompt: modern ? caption(negative) : undefined,
        image: sources[0]?.image.data,
        mask: masks[0]?.image.data,
        strength: sources.length ? (p.strength ?? 0.7) : undefined,
        noise: sources.length ? (p.noise ?? 0) : undefined,
      };
      return async (io) => {
        const raw = await postJson(
          io,
          'https://image.novelai.net/ai/generate-image',
          {
            model: id,
            input: prompt,
            action: inpaint ? 'infill' : sources.length ? 'img2img' : 'generate',
            parameters: { ...parameters, seed: opts.seed ?? randomInt(0x100000000) },
          },
          { authorization: 'Bearer ' + io.apiKey, accept: 'application/json' },
        );
        const images = z
          .array(z.object({ image: z.string(), index: z.int().optional() }))
          .parse(JSON.parse(raw.toString()).images);
        if (images.length !== count) return invalidOutput();
        return images
          .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
          .map((img) => checkedMedia(decode64(img.image), mime));
      };
    },
  };
}
export const novelai = models.flatMap(([name, id, maskId]) =>
  maskId ? [entry(id, name, false), entry(maskId, name + ' Inpainting', true)] : [entry(id, name, false)],
);
