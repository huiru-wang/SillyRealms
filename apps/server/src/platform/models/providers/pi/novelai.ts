import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { checkedMedia, decode64, imageJsonLimit, invalidOutput, postJson } from '../media.js';
import { invalid, type ImageEntry } from './definition.js';
import { bindImages, controls, options } from './novelai-parameters.js';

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

function entry(id: string, name: string, inpaint: boolean): ImageEntry {
  return {
    id,
    name: 'NovelAI ' + name,
    supportsTextToImage: !inpaint,
    acceptsImages: true,
    maxReferences: 16,
    buildRequest(input) {
      const prompt = z.string().trim().min(1).parse(input.prompt);
      const opts = options.parse(input.options ?? {}),
        p = controls.parse(input.providerOptions ?? {});
      const modern = /^nai-diffusion-[45]/.test(id);
      const assets = bindImages(p, input.references, inpaint, modern);
      const count = opts.count ?? 1,
        negative = opts.negativePrompt ?? '';
      const mime = opts.outputMimeType ?? 'image/png';
      if (!modern && (p.v4_prompt || p.v4_negative_prompt)) invalid('结构化提示词需要 V4 或更高版本');
      if (p.director_reference_images?.length && !/^nai-diffusion-(4-5|5)-/.test(id))
        invalid('精确参考图需要 V4.5 或 V5');
      if (inpaint && p.director_reference_images?.length && !id.startsWith('nai-diffusion-4-5-'))
        invalid('仅 V4.5 支持局部重绘与精确参考图组合');
      const caption = (text: string, value: typeof p.v4_prompt) => ({
        use_coords: false, use_order: true, ...value,
        caption: { base_caption: text, char_captions: [], ...value?.caption },
      });
      const parameters = {
        ...p,
        ...assets,
        width: opts.size?.width ?? 832,
        height: opts.size?.height ?? 1216,
        n_samples: count,
        negative_prompt: negative,
        steps: p.steps ?? 28,
        scale: p.scale ?? 5,
        sampler: p.sampler ?? 'k_euler_ancestral',
        noise_schedule: p.noise_schedule ?? 'karras',
        image_format: mime.slice(6),
        params_version: p.params_version ?? (modern ? 4 : 3),
        v4_prompt: modern ? caption(prompt, p.v4_prompt) : undefined,
        v4_negative_prompt: modern ? caption(negative, p.v4_negative_prompt) : undefined,
      };
      return async (io) => {
        const raw = await postJson(
          io,
          'https://image.novelai.net/ai/generate-image',
          {
            model: id,
            input: prompt,
            action: inpaint ? 'infill' : assets.image ? 'img2img' : 'generate',
            parameters: { ...parameters, seed: opts.seed ?? randomInt(0x100000000) },
          },
          { authorization: 'Bearer ' + io.apiKey, accept: 'application/json' },
          imageJsonLimit,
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
