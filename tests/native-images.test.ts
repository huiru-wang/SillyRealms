import { crc32, deflateSync } from 'node:zlib';
import { test, expect } from 'vitest';
import { service, stream } from './fixtures/server.js';
import {installZip, pack } from './fixtures/plugins/index.js';
import { imageConfig } from './fixtures/model-credentials.js';

function chunk(type: string, bytes: Buffer) {
  const out = Buffer.alloc(bytes.length + 12);
  out.writeUInt32BE(bytes.length);
  out.write(type, 4);
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}
const pixels = Buffer.alloc((512 * 4 + 1) * 512);
pixels.fill(255, 1, 5);
const png = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.from('00000200000002000806000000', 'hex')),
  chunk('IDAT', deflateSync(pixels)),
  chunk('IEND', Buffer.alloc(0)),
]);
const b64_json = png.toString('base64');
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L2 2"/></svg>';
const still = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
const gif = Buffer.concat([still.subarray(0, -1), still.subarray(19)]).toString('base64');
const ids = ['gpt-image-2.6-sunburst', 'gemini-nano-banana-3', 'doubao-seedream-5-5-261028'] as const;

test('configure native image models, authorize inputs, save complete batches and keep layer metadata private', async () => {
  const bodies: Record<string, unknown>[] = [];
  const mock: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const headers = new Headers(init?.headers);
    expect(init?.redirect).toBe('error');
    if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
      expect(String(url)).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/' + ids[1] + ':generateContent',
      );
      expect(headers.get('x-goog-api-key')).toBe(imageConfig.apiKey);
      expect(headers.has('authorization')).toBe(false);
      if (body.contents[0].parts.some((p: { imageMetadata?: unknown }) => p.imageMetadata))
        return Response.json({
          candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: b64_json } }] } }],
        });
      return Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'hidden' },
                { thought: true, inlineData: { mimeType: 'image/png', data: 'bad' } },
                { text: 'visible' },
                { inlineData: { mimeType: 'image/png', data: b64_json } },
                { inlineData: { mimeType: 'image/svg+xml', data: Buffer.from(svg).toString('base64') } },
              ],
            },
          },
        ],
      });
    }
    expect(headers.get('authorization')).toBe('Bearer ' + imageConfig.apiKey);
    if (body.model === ids[0]) {
      expect(String(url)).toBe('https://api.openai.com/v1/images/' + (body.images ? 'edits' : 'generations'));
      if (body.prompt === 'large') {
        const large = Buffer.concat([
          png.subarray(0, 8),
          chunk('IHDR', Buffer.from('00000800000006000806000000', 'hex')),
          chunk('IDAT', deflateSync(Buffer.alloc((2048 * 4 + 1) * 1536), { level: 0 })),
          chunk('IEND', Buffer.alloc(0)),
        ]);
        return Response.json({ data: [{ b64_json: large.toString('base64') }] });
      }
      return Response.json({ data: Array(body.n).fill({ b64_json: body.output_format === 'gif' ? gif : b64_json }) });
    }
    expect(String(url)).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
    if (body.prompt === 'split')
      return Response.json({ data: Array.from({ length: 100 }, (_, z_index) => ({ b64_json, z_index })) });
    if (body.prompt === 'invalid')
      return Response.json({
        data: [
          { b64_json, z_index: 0 },
          { b64_json, z_index: 0 },
        ],
      });
    return Response.json({
      data: [
        { b64_json, z_index: 1, name: 'snow', description: 'front', bounding_box: { absolute: [2, 3, 21, 30] } },
        { b64_json, z_index: 0 },
      ],
    });
  };
  const { setup, call, request } = await service(undefined, true, undefined, mock);
  const { session } = await setup();
  const { items } = await call('/providers/models');
  const configs: string[] = [];
  for (const [i, providerId] of ['openai', 'google', 'volcengine'].entries()) {
    const modelId = ids[i]!;
    const { models } = items.find((item: { providerId: string }) => item.providerId === providerId);
    expect(models).toContainEqual(
      expect.objectContaining({
        modelId,
        api: providerId + '-images',
        taskTags: ['text-to-image', 'image-text-to-image'],
      }),
    );
    expect(models.filter((m: { api: string }) => m.api === providerId + '-images')).toHaveLength([5, 6, 6][i]!);
    if (i < 2) expect(models.some((m: { taskTags: string[] }) => m.taskTags.includes('text-generation'))).toBe(true);
    const { id } = await call('/api-model-configs', 'POST', { ...imageConfig, name: providerId, providerId, modelId });
    expect(await call('/api-model-configs/' + id)).toMatchObject({
      modelId,
      providerId,
      taskTags: ['text-to-image', 'image-text-to-image'],
    });
    configs.push(id);
  }
  await installZip(call,await pack());
  const version = (await call(session + '/ui/prepare', 'POST', {})).ui['demo/test'].version;
  const [item] = await call(session + '/providers/components', 'POST', {
    providerId: 'demo/test',
    version,
    components: [{ id: 'Demo', path: 'components/Scene.tsx' }],
  });
  const headers = { 'X-SR-Binding': item.binding.token };
  const generate = (i: number, fields: object) =>
    call('/capabilities/image', 'POST', { modelConfigId: configs[i], ...fields }, headers);
  const asset = (uri: string) => request(uri.replace('sr-asset://', '/assets/plugins/demo/test/'));
  const { result } = await generate(0, {
    prompt: 'snow',
    options: { count: 10, size: { width: 3840, height: 2160 } },
    providerOptions: { quality: 'max' },
  });
  expect(result.images).toHaveLength(10);
  expect(bodies[0]).toEqual({
    model: ids[0],
    prompt: 'snow',
    n: 10,
    size: '3840x2160',
    quality: 'max',
    output_format: 'png',
  });
  const source = { role: 'source', assetPath: result.images[0] };
  const refs = result.images.slice(1).map((assetPath: string) => ({ role: 'reference', assetPath }));
  const animated = await generate(0, {
    references: [source, ...refs],
    prompt: 'animate',
    options: { outputMimeType: 'image/gif' },
    providerOptions: { frame_count: 2, frame_duration_ms: 100 },
  });
  expect(bodies[1]).toMatchObject({ store: false, frame_count: 2, frame_duration_ms: 100, output_format: 'gif' });
  expect(bodies[1]!.images).toHaveLength(10);
  expect((await asset(animated.result.images[0])).headers.get('content-type')).toBe('image/gif');
  const vector = await generate(1, {
    prompt: 'outline',
    references: [source],
    options: { outputMimeType: 'image/svg+xml', seed: 0 },
    providerOptions: { generationConfig: { responseModalities: ['TEXT', 'IMAGE'], temperature: 0 } },
  });
  expect(bodies[2]).toMatchObject({
    generationConfig: { seed: 0, temperature: 0, imageConfig: { task: 'SVG_LAYERING' } },
  });
  expect(vector.result).toMatchObject({
    text: 'visible',
    details: [
      { imageIndex: 0, kind: 'preview' },
      { imageIndex: 1, kind: 'final' },
    ],
  });
  const file = await asset(vector.result.images[1]);
  expect(file.headers.get('content-type')).toBe('image/svg+xml');
  expect(file.headers.get('content-disposition')).toContain('attachment');
  expect(file.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await file.text()).toBe(svg);
  const events = stream(await request(session + '/events'));
  const layers = await generate(2, {
    references: [source],
    options: { resolution: 'auto' },
    providerOptions: {
      layer_decomposition: true,
      layer_decomposition_options: { max_images: 100 },
      watermark: false,
    },
  });
  expect(bodies[3]).toEqual({
    model: ids[2],
    image: 'data:image/png;base64,' + b64_json,
    size: 'auto',
    response_format: 'b64_json',
    layer_decomposition: true,
    layer_decomposition_options: { max_images: 100 },
    watermark: false,
  });
  expect(layers.result.details).toEqual([
    { imageIndex: 0, kind: 'base', zIndex: 0 },
    {
      imageIndex: 1,
      kind: 'layer',
      zIndex: 1,
      name: 'snow',
      description: 'front',
      bounds: { x: 2, y: 3, width: 19, height: 27 },
    },
  ]);
  for (const phase of ['created', 'persisted', 'completed']) {
    const event = await events.until('session.event');
    expect(event).toMatchObject({ event: 'image.' + phase, data: { invocationId: layers.invocationId } });
    expect(JSON.stringify(event)).not.toContain('details');
  }
  for (const bad of [
    { providerOptions: { model: 'other' } },
    { references: Array(17).fill(source) },
    { options: { count: 11 } },
    { options: { size: { width: 1024, height: 1024 }, resolution: '1K' } },
    { providerOptions: { stream: true } },
  ])
    expect(
      (await request('/capabilities/image', 'POST', { prompt: 'no', modelConfigId: configs[0], ...bad }, headers)).ok,
    ).toBe(false);
  expect(bodies).toHaveLength(4);
  await generate(1, { prompt: 'paint', references: [source, { ...source, role: 'mask' }] });
  expect(bodies[4]).toMatchObject({
    contents: [
      {
        parts: [
          { text: 'paint' },
          { imageMetadata: { referenceType: 'BASE_IMAGE' } },
          { imageMetadata: { referenceType: 'MASK' } },
        ],
      },
    ],
  });
  const split = {
    references: [source],
    providerOptions: { layer_decomposition: true, layer_decomposition_options: { max_images: 100 } },
  };
  const full = await generate(2, { prompt: 'split', ...split });
  expect(full.result.images).toHaveLength(100);
  expect(full.result.details.at(-1)).toEqual({ imageIndex: 99, kind: 'layer', zIndex: 99 });
  expect((await asset(full.result.images[99])).ok).toBe(true);
  await expect(generate(2, { prompt: 'invalid', ...split })).rejects.toThrow('MODEL_OUTPUT_INVALID');
  const large = await generate(0, { prompt: 'large' });
  const fileUrl = large.result.images[0].replace('sr-asset://', '/assets/plugins/demo/test/');
  expect(Number((await request(fileUrl, 'HEAD')).headers.get('content-length'))).toBeGreaterThan(10 * 1024 * 1024);
  await generate(0, { prompt: 'reuse', references: [{ role: 'source', assetPath: large.result.images[0] }] });
  expect(bodies.at(-1)!.images).toHaveLength(1);
});
