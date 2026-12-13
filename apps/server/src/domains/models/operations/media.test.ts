import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { ModelCatalog } from '../catalog.js';
import type { ModelConfig } from '../types.js';
import { projectModels } from '../providers/pi/index.js';
import { listTtsModels } from '../providers/tts/index.js';
import { createModelOps } from './media.js';

const registry = projectModels(),
  catalog = new ModelCatalog(registry);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const frame = Buffer.alloc(417);
frame.writeUInt32BE(0xfffb9000); // MPEG-1 Layer III, 128 kbps / 44.1 kHz
const mp3 = Buffer.concat([frame, frame, frame]);
const wav = Buffer.from(
  '524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000',
  'hex',
);
const asset = { kind: 'worldAsset', uri: 'sr-asset://assets/input.png' };
const binary = (bytes: Buffer) => new Response(new Uint8Array(bytes));
const authorization = (headers: HeadersInit | undefined) => new Headers(headers).get('authorization');
function setup(providerId: string, modelId: string, transport = vi.fn<typeof fetch>()) {
  const config: ModelConfig = {
    id: 'saved',
    useProxy: false,
    providerId,
    modelId,
    name: modelId,
    createdAt: 0,
    updatedAt: 0,
    credentialRef: 'private',
    taskTags: catalog.resolveTaskTags(providerId, modelId) ?? [],
  };
  const ops = createModelOps(
    { require: () => config },
    registry,
    { snapshot: async (id) => ({ config: { ...config, id }, apiKey: 'key-' + id }) },
    transport,
  );
  return { ops, transport };
}
afterEach(() => vi.unstubAllGlobals());

it('preserves the native chat provider dispatch and adds exactly the published media task memberships', () => {
  const native = builtinModels();
  const baseline = ['minimax-cn', 'xiaomi'].map((id) => ({
    id,
    models: native.getModels(id).map((m) => m.id),
    dispatch: native.getProvider(id)?.streamSimple,
  }));
  projectModels(native);
  for (const before of baseline) {
    const id = before.id;
    expect(native.getModels(id).map((m) => m.id)).toEqual(before.models);
    expect(native.getProvider(id)?.streamSimple).toBe(before.dispatch);
  }
  const images = ['mosi', 'minimax-cn', 'novelai'].flatMap((id) => registry.getModelsOfType('image', id));
  expect(images).toHaveLength(19);
  const tags = images.map((m) => catalog.resolveTaskTags(m.provider, m.id)!);
  expect(tags.filter((t) => t.includes('text-to-image'))).toHaveLength(11);
  expect(tags.filter((t) => t.includes('image-text-to-image'))).toHaveLength(18);
  const speech = catalog
    .listProviders()
    .flatMap((p) => p.models)
    .filter((m) => m.taskTags?.includes('text-to-speech'));
  expect(speech).toHaveLength(33);
  expect(new Set(speech.map((m) => m.providerId + '/' + m.modelId)).size).toBe(33);
});

describe('image provider dispatch through Pi', () => {
  for (const provider of ['mosi', 'minimax-cn', 'novelai']) {
    for (const model of registry.getModelsOfType('image', provider)) {
      it(provider + '/' + model.id, async () => {
        const { ops, transport } = setup(provider, model.id);
        const mask = model.id.endsWith('inpainting');
        const supportsRefs = provider !== 'mosi';
        const modes = mask ? ['infill'] : supportsRefs ? ['generate', 'img2img'] : ['generate'];
        for (const mode of modes) {
          const roles = mode === 'infill' ? ['source', 'mask'] : mode === 'img2img' ? ['reference'] : [];
          const prepared = await ops.prepare(
            'image',
            { modelConfigId: 'saved', prompt: 'an oak tree', references: roles.map((role) => ({ role, asset })) },
            { resolveRef: async () => ({ mimeType: 'image/png', bytes: png }) },
          );
          transport.mockImplementationOnce(async (url, init) => {
            const body = JSON.parse(String(init?.body));
            expect(authorization(init?.headers)).toBe('Bearer key-saved');
            expect(body.model).toBe(model.id);
            if (provider === 'novelai') {
              expect(body.action).toBe(mode);
              if (mask) expect(body.parameters.mask).toBe(png.toString('base64'));
              return Response.json({ images: [{ index: 0, image: png.toString('base64') }] });
            }
            if (provider === 'minimax-cn') {
              expect(String(url)).toMatch(mode === 'img2img' ? /edits$/ : /generations$/);
              if (roles.length) expect(body.images[0].image_url).toContain(png.toString('base64'));
              return Response.json({ data: [{ b64_json: png.toString('base64') }] });
            }
            return Response.json({ data: [{ url: 'https://api.mosi.cn/assets/tree.png' }] });
          });
          if (provider === 'mosi')
            transport.mockImplementationOnce(async (_url, init) => {
              expect(authorization(init?.headers)).toBeNull();
              return binary(png);
            });
          const result = await ops.generateImages(prepared);
          expect(result.images).toEqual([{ mimeType: 'image/png', bytes: png }]);
        }
      });
    }
  }
});

describe('speech definitions and transports', () => {
  for (const provider of listTtsModels()) {
    for (const model of provider.models) {
      it(provider.id + '/' + model.id, async () => {
        const { ops, transport } = setup(provider.id, model.id);
        const description = ops.describe('saved', 'tts');
        expect(description.modelId).toBe(model.id);
        expect(description.requestSchema).toMatchObject({ $schema: 'https://json-schema.org/draft/2020-12/schema' });
        const design = model.id.endsWith('voicedesign'),
          clone = model.id.endsWith('voiceclone');
        const input = design
          ? { providerOptions: { style: 'warm' } }
          : clone
            ? { providerOptions: { referenceAudio: 'sr-asset://assets/input.wav' } }
            : { voiceId: provider.id === 'xiaomi' ? 'Mia' : 'voice' };
        const prepared = await ops.prepare(
          'tts',
          { modelConfigId: 'saved', text: 'hello', ...input },
          { resolveRef: async () => ({ bytes: wav, mimeType: 'audio/wav' }) },
        );
        expect(transport).not.toHaveBeenCalled();
        const socket = ['eleven_v4_turbo', 'eleven_v3_conversational'].includes(model.id);
        const frames: Record<string, unknown>[] = [];
        if (socket)
          vi.stubGlobal(
            'WebSocket',
            class {
              onopen?: () => void;
              onmessage?: (event: { data: string }) => void;
              constructor(url: URL) {
                expect(url.searchParams.get('model_id')).toBe(model.id);
                queueMicrotask(() => this.onopen?.());
              }
              send(frame: string) {
                frames.push(JSON.parse(frame));
                if (JSON.parse(frame).close_socket)
                  queueMicrotask(() =>
                    this.onmessage?.({ data: JSON.stringify({ audio: mp3.toString('base64'), is_final: true }) }),
                  );
              }
              close() {}
            },
          );
        transport.mockImplementation(async (_url, init) => {
          const body = JSON.parse(String(init?.body)),
            headers = new Headers(init?.headers);
          switch (provider.id) {
            case 'minimax-cn':
              expect(body).toMatchObject({ model: model.id, voice_setting: { voice_id: 'voice' } });
              return Response.json({ base_resp: { status_code: 0 }, data: { audio: mp3.toString('hex') } });
            case 'xiaomi':
              expect(body.model).toBe(model.id);
              expect(body.messages.at(-1)).toEqual({ role: 'assistant', content: 'hello' });
              if (clone) expect(body.audio.voice).toContain(wav.toString('base64'));
              if (design) expect(body.messages[0]).toEqual({ role: 'user', content: 'warm' });
              return Response.json({ choices: [{ message: { audio: { data: wav.toString('base64') } } }] });
            case 'doubao':
              expect(headers.get('x-api-resource-id')).toBe(model.id);
              expect(headers.get('x-api-key')).toBe('key-saved');
              return new Response(
                'data: ' +
                  JSON.stringify({ code: 0, data: mp3.toString('base64') }) +
                  '\n\ndata: {"code":20000000}\n\n',
              );
            case 'fish-audio':
              expect(headers.get('model')).toBe(model.id);
              expect(body.reference_id).toBe('voice');
              return binary(mp3);
            default:
              expect(body.model_id).toBe(model.id);
              expect(headers.get('xi-api-key')).toBe('key-saved');
              return binary(mp3);
          }
        });
        const result = await ops.synthesizeSpeech(prepared);
        expect(result.bytes).toEqual(provider.id === 'xiaomi' ? wav : mp3);
        if (socket)
          expect(frames).toEqual([
            { voices: ['voice'], xi_api_key: 'key-saved' },
            { inputs: [{ text: 'hello', voice_id: 'voice' }] },
            { close_socket: true },
          ]);
      });
    }
  }
});

it('validates exclusive voice options and resource requirements before posting', async () => {
  const { ops, transport } = setup('minimax-cn', 'speech-2.8-hd');
  const input = { modelConfigId: 'saved', text: 'hello' };
  await expect(ops.prepare('tts', input)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  const mixed = { providerOptions: { timbreWeights: [{ voiceId: 'v', weight: 1 }] } };
  await expect(ops.prepare('tts', { ...input, voiceId: 'v', ...mixed })).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await expect(ops.prepare('tts', { ...input, ...mixed })).resolves.toMatchObject({ operation: 'tts' });
  expect(transport).not.toHaveBeenCalled();
  const image = setup('novelai', 'nai-diffusion-3-inpainting');
  await expect(
    image.ops.prepare(
      'image',
      { modelConfigId: 'saved', prompt: 'a', references: [{ role: 'source', asset }] },
      { resolveRef: async () => ({ bytes: png, mimeType: 'image/png' }) },
    ),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(image.transport).not.toHaveBeenCalled();
});

it('keeps credentials scoped to a prepared request and rejects incomplete or cancelled results', async () => {
  const { ops, transport } = setup('fish-audio', 's3-pro');
  const prepared = await Promise.all(
    ['first', 'second'].map((modelConfigId) =>
      ops.prepare('tts', { modelConfigId, voiceId: 'v', text: modelConfigId }),
    ),
  );
  transport.mockImplementation(async (_url, init) => {
    expect(authorization(init?.headers)).toBe('Bearer key-' + JSON.parse(String(init?.body)).text);
    return binary(mp3);
  });
  await Promise.all(prepared.map((p) => ops.synthesizeSpeech(p)));
  transport.mockResolvedValueOnce(binary(mp3.subarray(0, 48)));
  await expect(ops.synthesizeSpeech(prepared[0]!)).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  const signal = AbortSignal.abort();
  await expect(ops.synthesizeSpeech(prepared[1]!, signal)).rejects.toMatchObject({ code: 'RUN_STOPPED' });
  expect(transport).toHaveBeenCalledTimes(3);
});

it('preserves multi-image order, rejects partial results and unsafe asset origins', async () => {
  const { ops, transport } = setup('novelai', 'nai-diffusion-5-full');
  const prepared = await ops.prepare('image', {
    modelConfigId: 'saved',
    prompt: 'trees',
    options: { count: 2, seed: 0 },
  });
  // A second image fixture with a different IDAT chunk.
  const second = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
    'base64',
  );
  transport.mockResolvedValueOnce(
    Response.json({
      images: [
        { index: 1, image: second.toString('base64') },
        { index: 0, image: png.toString('base64') },
      ],
    }),
  );
  expect((await ops.generateImages(prepared)).images.map((i) => i.bytes)).toEqual([png, second]);
  transport.mockResolvedValueOnce(Response.json({ images: [] }));
  await expect(ops.generateImages(prepared)).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  const mosi = setup('mosi', 'moss-image-sft-1.0');
  const draw = await mosi.ops.prepare('image', { modelConfigId: 'saved', prompt: 'x' });
  mosi.transport.mockResolvedValueOnce(Response.json({ data: [{ url: 'https://untrusted.invalid/result.png' }] }));
  await expect(mosi.ops.generateImages(draw)).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  expect(mosi.transport).toHaveBeenCalledTimes(1);
});

it('rejects incomplete speech streams and cancels an in-flight model request', async () => {
  const { ops, transport } = setup('doubao', 'seed-tts-2.0');
  const prepared = await ops.prepare('tts', { modelConfigId: 'saved', voiceId: 'voice', text: 'hello' });
  transport.mockResolvedValueOnce(
    new Response('data: ' + JSON.stringify({ code: 0, data: mp3.toString('base64') }) + '\n\n'),
  );
  await expect(ops.synthesizeSpeech(prepared)).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  const cancel = new AbortController();
  transport.mockImplementationOnce(async (_url, init) => {
    const signal = init!.signal!;
    queueMicrotask(() => cancel.abort());
    return new Promise<Response>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  await expect(ops.synthesizeSpeech(prepared, cancel.signal)).rejects.toMatchObject({ code: 'RUN_STOPPED' });
});
