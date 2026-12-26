import { expect, test } from 'vitest';
import type { ImageCall, Reference } from './definition.js';
import { novelai } from './novelai.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const v5 = 'nai-diffusion-5-full';
const v45 = 'nai-diffusion-4-5-full';
const v3 = 'nai-diffusion-3';
const source = ref('source', 'original');
const mask = ref('mask', 'mask');
const first = ref('reference', 'first');
const second = ref('reference', 'second');

function ref(role: Reference['role'], data: string): Reference {
  return { role, image: { type: 'image', mimeType: 'image/png', data } };
}

function prepare(id: string, input: Partial<ImageCall>) {
  return novelai.find(m => m.id === id)!.buildRequest({ prompt: 'page', references: [], ...input });
}

async function capture(id: string, input: Partial<ImageCall>) {
  let payload = '';
  const draw = prepare(id, input);
  await draw({
    signal: new AbortController().signal, apiKey: 'test',
    fetch: async (url, init) => {
      expect(url).toBe('https://image.novelai.net/ai/generate-image');
      payload = String(init?.body);
      return Response.json({ images: [{ image: png, index: 0 }] });
    },
  });
  return JSON.parse(payload);
}

test('all NovelAI entries preserve previous defaults and source/mask behavior', async () => {
  expect(novelai).toHaveLength(17);
  for (const model of novelai) {
    const inpaint = model.id.endsWith('-inpainting');
    const modern = /^nai-diffusion-[45]/.test(model.id);
    const body = await capture(model.id, { references: inpaint ? [mask, source] : [] });
    expect(body).toMatchObject({
      model: model.id, action: inpaint ? 'infill' : 'generate', input: 'page',
      parameters: { width: 832, height: 1216, n_samples: 1, params_version: modern ? 4 : 3,
        sampler: 'k_euler_ancestral', noise_schedule: 'karras', steps: 28, scale: 5, image_format: 'png' },
    });
    if (inpaint) expect(body.parameters).toMatchObject({ image: 'original', mask: 'mask', strength: 0.7, noise: 0 });
    if (modern) expect(body.parameters.v4_prompt.caption).toEqual({ base_caption: 'page', char_captions: [] });
    else expect(body.parameters).not.toHaveProperty('v4_prompt');
  }
  expect(await capture(v5, { references: [first] })).toMatchObject({ action: 'img2img', parameters: { image: 'first' } });
});

test('native switches, presets, sampling, postprocessing and zero values survive serialization', async () => {
  const providerOptions = {
    sampler: 'k_dpmpp_2m', noise_schedule: 'native', steps: 24, scale: 6, cfg_rescale: 0,
    params_version: 4, prompt: 'inner', qualityToggle: false, ucPreset: 0, dynamic_thresholding: false,
    sm: false, sm_dyn: false, legacy: false, legacy_v3_extend: false, prefer_brownian: true,
    deliberate_euler_ancestral_bug: false, skip_cfg_above_sigma: 0, stream: 'sse',
    straight_alpha: true, tag_hint_transparent_background: true, tag_hint_uc_preset: 0, tag_hint_qt: 1,
    upscale: { declared_blur_sigma: 0.35 }, upscaled_enhance: true,
    strength: 0, noise: 0, extra_noise_seed: 0, color_correct: false, add_original_image: false,
  };
  const body = await capture(v5, { references: [source], options: { seed: 0 }, providerOptions });
  expect(body).toMatchObject({ input: 'page', action: 'img2img', parameters: { ...providerOptions, seed: 0, image: 'original' } });
});

test('binds V3 Vibe, ControlNet, V4+ encoded vibes and precise references according to purpose', async () => {
  const single = await capture(v3, { references: [first], providerOptions: {
    reference_image: 0, reference_information_extracted: 0.6, reference_strength: 0.5,
  } });
  expect(single).toMatchObject({ action: 'generate', parameters: {
    reference_image: 'first', reference_information_extracted: 0.6, reference_strength: 0.5,
  } });
  const multiple = await capture(v3, { references: [first, source, second], providerOptions: {
    reference_image_multiple: [2, 0], reference_strength_multiple: [0.4, 0.6],
    reference_information_extracted_multiple: [1, 0],
  } });
  expect(multiple).toMatchObject({ action: 'img2img', parameters: { image: 'original',
    reference_image_multiple: ['second', 'first'], reference_strength_multiple: [0.4, 0.6],
    reference_information_extracted_multiple: [1, 0] } });
  const encoded = Buffer.from('test-vibe').toString('base64');
  expect((await capture(v45, { providerOptions: { reference_image_multiple: [encoded] } })).parameters
    .reference_image_multiple).toEqual([encoded]);
  const control = await capture(v3, { references: [first], providerOptions: {
    controlnet_condition: 0, controlnet_model: 'hed', controlnet_strength: 0,
  } });
  expect(control).toMatchObject({ action: 'generate', parameters: {
    controlnet_condition: 'first', controlnet_model: 'hed', controlnet_strength: 0,
  } });
  const img2img = { strength: 0.2, noise: 0, extra_noise_seed: 0, color_correct: false };
  const infill = await capture(v45 + '-inpainting', { references: [mask, second, source], providerOptions: {
    director_reference_images: [1], director_reference_secondary_strength_values: [0.3], img2img,
  } });
  expect(infill).toMatchObject({ action: 'infill', parameters: { img2img, image: 'original', mask: 'mask',
    director_reference_images: ['second'], director_reference_secondary_strength_values: [0.3] } });
  expect(infill.parameters).not.toHaveProperty('strength');
});

test('invalid parameters, coordinate and reference errors fail before transport', () => {
  for (const providerOptions of [
    { model: 'other' }, { url: 'https://example.org' }, { action: 'generate' }, { image: png }, { mask: png },
    { width: 512 }, { n_samples: 10 }, { seed: 4 }, { samplerr: 'typo' }, { strength: 0.4 },
    { img2img: { noise: 0 } }, { v4_prompt: { caption: { char_captions: [
      { char_caption: 'girl', centers: [{ x: 1.5, y: 0.3 }] },
    ] } } },
    { director_reference_images: [0] }, { reference_image_multiple: [png] },
  ]) expect(() => prepare(v5, { providerOptions })).toThrow();
  for (const providerOptions of [
    { director_reference_images: [0, 0] }, { director_reference_images: [0] },
    { director_reference_images: [0, 1], director_reference_strength_values: [1] },
    { director_reference_images: [0], reference_image: 1 },
    { director_reference_images: [0, 2] }, { director_reference_images: ['https://example.org'] },
  ]) expect(() => prepare(v5, { references: [first, second], providerOptions })).toThrow();
  expect(() => prepare(v3, { providerOptions: { v4_prompt: { caption: {} } } })).toThrow();
  expect(() => prepare(v3, { providerOptions: { reference_image_multiple: ['dGVzdA=='] } })).toThrow();
  expect(() => prepare(v45, { references: [first], providerOptions: { reference_image_multiple: [0] } })).toThrow();
  expect(() => prepare(v5, { providerOptions: { reference_image_multiple: Array(17).fill('dGVzdA==') } })).toThrow();
  expect(() => prepare(v5 + '-inpainting', { references: [source, mask, first],
    providerOptions: { director_reference_images: [2] } })).toThrow();
  expect(() => prepare(v5, { references: [source], providerOptions: { reference_image: 0 } })).toThrow();
  expect(() => prepare(v45 + '-inpainting', { references: [source] })).toThrow();
});
