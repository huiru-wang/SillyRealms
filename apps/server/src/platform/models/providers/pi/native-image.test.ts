import { expect, test } from 'vitest';
import { ModelProxy } from '../transport.js';
import type { ImageCall, ImageEntry, Reference } from './definition.js';
import { openai } from './openai.js';
import { gemini } from './gemini.js';
import { volcengine } from './volcengine.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const one = { b64_json: png };
const source: Reference = { role: 'source', image: { type: 'image', data: png, mimeType: 'image/png' } };
const ref: Reference = { ...source, role: 'reference' };
const transparent = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4zwAAAgEBADK6K5IAAAAASUVORK5CYII=';
const mask: Reference = { role: 'mask', image: { ...source.image, data: transparent } };

function prepare(entry: ImageEntry, fields: Partial<ImageCall>) {
  return entry.buildRequest({ prompt: 'ink', references: [], ...fields });
}
async function capture(entry: ImageEntry, fields: Partial<ImageCall>, response: unknown = { data: [one] }) {
  let body = '';
  const signal = new AbortController().signal;
  const result = await prepare(
    entry,
    fields,
  )({
    apiKey: 'local',
    signal,
    fetch: async (_, init) => {
      expect(init?.signal).toBe(signal);
      body = String(init?.body);
      return Response.json(response);
    },
  });
  return { body: JSON.parse(body), result };
}

test('all native entries validate the operation and keep connection and proxy boundaries', () => {
  const proxy = new ModelProxy('http://127.0.0.1:8118');
  for (const api of ['openai-images', 'google-images', 'volcengine-images'])
    expect(proxy.piOptions(api).fetch).toBe(proxy.fetch);
  for (const entry of [...openai, ...gemini, ...volcengine]) {
    expect(prepare(entry, {})).toBeTypeOf('function');
    for (const providerOptions of [
      { url: 'x' },
      { apiKey: 'x' },
      { model: 'x' },
      { headers: {} },
      { stream: true },
      { images: [] },
      { contents: [] },
      { image: 'data:' },
      { previous_request_id: 'x' },
      { store: true },
      { text_recognition: true },
    ])
      expect(() => prepare(entry, { providerOptions })).toThrow();
    expect(() => prepare(entry, { references: [mask] })).toThrow();
  }
});
test('reference budgets are independent of result count', async () => {
  for (const count of [4, 5, 14, 16]) {
    const { body } = await capture(openai[0]!, { references: Array(count).fill(ref) });
    expect(body.images).toHaveLength(count);
    expect(body.n).toBe(1);
  }
  expect(() => prepare(openai[0]!, { references: Array(17).fill(ref) })).toThrow();
  expect(prepare(gemini[0]!, { references: Array(14).fill(ref) })).toBeTypeOf('function');
  expect(() => prepare(gemini[0]!, { references: Array(15).fill(ref) })).toThrow();
});

test('OpenAI maps edits, preserves zero compression and separates masks and markup', async () => {
  const model = openai[0]!;
  const providerOptions = {
    quality: 'xhigh',
    complexity: 'low',
    background: 'opaque',
    moderation: 'low',
    safety_identifier: 'x',
    output_compression: 0,
  };
  const jpg = Buffer.from([255, 216, 255, 217]).toString('base64');
  const { body } = await capture(
    model,
    { options: { outputMimeType: 'image/jpeg' }, providerOptions },
    { data: [{ b64_json: jpg }] },
  );
  expect(body).toEqual({ ...providerOptions, n: 1, model: model.id, prompt: 'ink', output_format: 'jpeg' });
  const image = { image_url: 'data:image/png;base64,' + png };
  const overlay = { image_url: 'data:image/png;base64,' + transparent };
  expect((await capture(model, { references: [source, mask] })).body).toMatchObject({ images: [image], mask: overlay });
  expect(
    (await capture(model, { references: [source, { ...mask, role: 'reference' }], providerOptions: { markup: 1 } }))
      .body,
  ).toMatchObject({ images: [image], markup: overlay });
  expect(() => prepare(model, { references: [source, ref], providerOptions: { markup: 1 } })).toThrow();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
  const author = { model: 'author', reasoning_effort: 'medium' };
  expect(
    (
      await capture(
        model,
        { options: { outputMimeType: 'image/svg+xml' }, providerOptions: { svg: author } },
        { data: [{ b64_json: svg }] },
      )
    ).body,
  ).toMatchObject({ svg: author, output_format: 'svg' });
  for (const fields of [
    { references: [source, mask, ref], providerOptions: { markup: 2 } },
    { providerOptions: { markup: 2 } },
    { options: { outputMimeType: 'image/gif' }, references: [source, mask] },
    { providerOptions: { frame_count: 8 } },
    { options: { outputMimeType: 'image/gif' }, providerOptions: { frame_duration_ms: 2001 } },
    { options: { outputMimeType: 'image/svg+xml', count: 2 } },
    { options: { size: { width: 3840, height: 3840 } } },
    { options: { outputMimeType: 'image/jpeg' }, providerOptions: { background: 'transparent' } },
    { providerOptions: { output_compression: 0 } },
  ])
    expect(() => prepare(model, fields)).toThrow();
  expect(() => prepare(openai[4]!, { providerOptions: { quality: 'max' } })).toThrow();
  await expect(capture(model, { options: { count: 2 } })).rejects.toThrow();
});
test('Gemini handles upscaling, native safety and generation options and validates output', async () => {
  const model = gemini[0]!;
  const inlineData = { mimeType: 'image/png', data: png };
  const image = { inlineData };
  const reply = (parts: unknown[]) => ({ candidates: [{ content: { parts } }] });
  const generationConfig = {
    imageConfig: { task: 'UPSCALE' },
    thinkingConfig: { thinkingLevel: 'HIGH', includeThoughts: false },
    topK: 20,
    temperature: 0,
    topP: 0.9,
    mediaResolution: 'MEDIA_RESOLUTION_HIGH',
    maxOutputTokens: 8192,
  };
  const providerOptions = {
    generationConfig,
    systemInstruction: { parts: [{ text: 'keep the snow' }] },
    safetySettings: [{ category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' }],
  };
  const result = await capture(
    model,
    { prompt: '', references: [source, ref], options: { resolution: '8K' }, providerOptions },
    reply([image, image]),
  );
  expect(result.body).toMatchObject({
    ...providerOptions,
    contents: [{ role: 'user', parts: [image, image] }],
    generationConfig: {
      ...generationConfig,
      imageConfig: { task: 'UPSCALE', imageSize: '8K' },
      responseModalities: ['IMAGE'],
    },
  });
  expect(result.result).not.toHaveProperty('details');
  const raster = await capture(
    model,
    {
      options: { aspectRatio: '16:9', resolution: '2K', outputMimeType: 'image/png' },
      providerOptions: { generationConfig: { imageConfig: { background: 'TRANSPARENT' } } },
    },
    reply([image, image, image]),
  );
  expect(raster.body.generationConfig).toMatchObject({
    imageConfig: { aspectRatio: '16:9', imageSize: '2K', background: 'TRANSPARENT' },
    responseFormat: { image: { mimeType: 'IMAGE_PNG', delivery: 'INLINE' } },
  });
  expect(raster.result).toMatchObject({ details: [{ zIndex: 0 }, { zIndex: 1 }, { zIndex: 2 }] });
  for (const fields of [
    { providerOptions },
    { options: { count: 2 } },
    { providerOptions: { generationConfig: { responseModalities: ['TEXT'] } } },
    { providerOptions: { generationConfig: { imageConfig: { imageSize: '1K' } } } },
    { providerOptions: { tools: [{ googleSearch: {} }] } },
  ])
    expect(() => prepare(model, fields)).toThrow();
  expect(() => prepare(gemini[3]!, { options: { resolution: '8K' } })).toThrow();
  for (const parts of [
    [{ text: 'no' }],
    [{ ...image, thought: true }],
    [{ inlineData: { data: '...', mimeType: 'image/png' } }],
  ])
    await expect(capture(model, {}, reply(parts))).rejects.toThrow();
});
test('Seedream enforces grouped output budgets and version-specific controls', async () => {
  const lite = volcengine[3]!;
  const providerOptions = {
    watermark: false,
    tools: [{ type: 'web_search' }],
    sequential_image_generation: 'auto',
    sequential_image_generation_options: { max_images: 15 },
  };
  const { body, result } = await capture(
    lite,
    { options: { resolution: '3K' }, providerOptions },
    { data: Array(12).fill(one) },
  );
  expect(body).toEqual({ ...providerOptions, model: lite.id, prompt: 'ink', response_format: 'b64_json', size: '3K' });
  expect(result).toHaveLength(12);
  const controls = { optimize_prompt_options: { mode: 'fast' }, safety_identifier: 'anon', background: 'transparent' };
  expect(
    (await capture(volcengine[1]!, { options: { size: { width: 2048, height: 1024 } }, providerOptions: controls }))
      .body,
  ).toMatchObject({ ...controls, size: '2048x1024', output_format: 'png' });
  for (const fields of [
    { providerOptions },
    { providerOptions: { layer_decomposition: true } },
    { providerOptions: { layer_decomposition_options: { max_images: 4 } } },
    { options: { resolution: '4K' } },
    { providerOptions: controls },
    { providerOptions: { background: 'transparent' }, options: { outputMimeType: 'image/jpeg' } },
  ])
    expect(() => prepare(volcengine[0]!, fields)).toThrow();
  expect(() => prepare(lite, { options: { count: 1 }, providerOptions })).toThrow();
  await expect(capture(lite, { providerOptions }, { data: [one, { error: {} }] })).rejects.toThrow();
  await expect(capture(lite, {}, { data: [one, one] })).rejects.toThrow();
});
