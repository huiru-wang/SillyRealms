import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app/create-app.js';
import { openDatabase } from '../../infrastructure/database/connection.js';
import { bindTransaction } from '../../infrastructure/database/transaction.js';
import { EventHub } from '../../infrastructure/events/event-hub.js';
import type { ProviderInfo } from '../../infrastructure/model/client.js';
import { createServices } from '../../app/services.js';
import { narrativePreset } from '../../testing/fixtures.js';
import { memoryCredentials } from '../../testing/credentials.js';
import { createUsecases } from '../../app/usecases.js';

const frame = Buffer.alloc(417);
frame.set([0xff,0xfb,0x90,0xc4]);
const wave = Buffer.alloc(48);
wave.write('RIFF'); wave.writeUInt32LE(40,4); wave.write('WAVE',8);
wave.write('fmt ',12); wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
wave.writeUInt32LE(24000,24); wave.writeUInt32LE(48000,28); wave.writeUInt16LE(2,32); wave.writeUInt16LE(16,34);
wave.write('data',36); wave.writeUInt32LE(4,40);
const pcm = Buffer.from([0,1,2,3]);
const base = '/api/v1/api-model-configs', synth = '/api/v1/capabilities/tts/synthesize';
const post = (body: unknown): RequestInit => ({method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)});
const setup = () => {
  const db = openDatabase(':memory:'), path = mkdtempSync(join(tmpdir(),'sr-tts-'));
  const services = createServices(db, path, memoryCredentials()), events = new EventHub();
  const usecases = createUsecases({services, transaction: bindTransaction(db), events});
  const app = createApp({services, events, usecases});
  return {db, services, usecases, events, app, async close() { await app.shutdown(); db.close(); rmSync(path, {recursive: true, force: true}); }};
};
let env: ReturnType<typeof setup>;
beforeEach(() => { env = setup(); });
afterEach(async () => { await env.close(); vi.unstubAllGlobals(); });

async function save(providerId: string, modelId: string) {
  const saved = await env.app.request(base, post({name: modelId, providerId, modelId, apiKey: 'test-key'}));
  expect(saved.status).toBe(201);
  const {item} = (await saved.json()).data;
  expect(item.taskTags).toEqual(['text-to-speech']);
  expect((await (await env.app.request(base + '/' + item.id)).json()).data.item).toEqual(item);
  return item.id as string;
}
function sse(...values: unknown[]) {
  return values.map(value => 'data: ' + (typeof value === 'string' ? value : JSON.stringify(value)) + '\r\n\r\n').join('');
}
const miniChunk = {data: {status: 1, audio: frame.toString('hex')}};
const miniEnd = {base_resp: {status_code: 0}, data: {status: 2, audio: frame.toString('hex')}};
describe('standalone speech capability', () => {
  it('saves every model, probes it, and serves both modes through real application routes', async () => {
    const providers: ProviderInfo[] = (await (await env.app.request('/api/v1/providers/models')).json()).data.items;
    const models = providers.flatMap(group => group.models.filter(m => m.tts));
    expect(models).toHaveLength(33);
    for (const {providerId, modelId, api, tts} of models) {
      const id = await save(providerId, modelId);
      let calls = 0;
      const voiceId = 'authorized-voice';
      const referenceAudio = 'data:audio/wav;base64,' + wave.toString('base64');
      const probe = tts!.probeInput === 'voiceId' ? {voiceId} : tts!.probeInput === 'referenceAudio' ? {referenceAudio} : {};
      const option = {...tts!.probe, ...(probe.referenceAudio ? {extensions: {'mimo.speech.v1': {referenceAudio}}} : probe)};
      vi.stubGlobal('WebSocket', class {
        onopen?: () => void;
        onmessage?: (event: {data: string}) => void;
        constructor(url: URL) { calls++; expect(url.searchParams.get('model_id')).toBe(modelId); queueMicrotask(() => this.onopen?.()); }
        send(data: string) {
          if (JSON.parse(data).close_socket) queueMicrotask(() => {
            this.onmessage?.({data: JSON.stringify({audio: frame.toString('base64')})});
            this.onmessage?.({data: '{"is_final":true}'});
          });
        }
        close() {}
      });
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls++;
        const body = JSON.parse(String(init.body)), headers = new Headers(init.headers);
        if (api === 'minimax-speech') {
          expect(body.model).toBe(modelId);
          expect(headers.get('Authorization')).toBe('Bearer test-key');
          expect(body.voice_setting.pitch).toBe(0);
          return body.stream ? new Response(sse(miniChunk, miniEnd)) : Response.json(miniEnd);
        }
        if (api === 'mimo-speech') {
          expect(body.model).toBe(modelId);
          expect(body.messages.at(-1).role).toBe('assistant');
          if (modelId.endsWith('voiceclone')) expect(body.audio.voice).toBe(referenceAudio);
          return body.stream ? new Response(sse({choices:[{delta:{audio:{data:pcm.toString('base64')}}}]}, '[DONE]'))
            : Response.json({choices:[{message:{audio:{data:wave.toString('base64')}}}]});
        }
        if (api === 'doubao-tts-sse') {
          expect(headers.get('X-Api-Resource-Id')).toBe(modelId);
          expect(headers.get('X-Api-Key')).toBe('test-key');
          return new Response(sse({code: 0, data: frame.toString('base64')}, {code:20000000}));
        }
        if (api === 'fish-tts') expect(headers.get('model')).toBe(modelId);
        else {
          expect(body.model_id).toBe(modelId);
          expect(url).toContain(api === 'eleven-dialogue' ? '/text-to-dialogue' : '/text-to-speech/');
          expect(headers.get('xi-api-key')).toBe('test-key');
        }
        return new Response(frame);
      });
      const tested = await env.app.request(base + '/' + id + '/test', post(probe));
      expect((await tested.json()).data, modelId).toMatchObject({connected: true, usage: null, modelId});
      for (const mode of ['sync','stream'] as const) {
        const result = await env.app.request(synth, post({modelConfigId: id, input:'你好', option: {...option, mode}}));
        expect(result.status, modelId).toBe(200);
        const source = tts!.outputs[mode] ? mode : mode === 'sync' ? 'stream' : 'sync';
        expect(result.headers.get('X-SR-Source-Mode')).toBe(source);
        expect(Buffer.from(await result.arrayBuffer())).toEqual(api === 'mimo-speech' ? source === 'stream' ? pcm : wave : frame);
      }
      expect(calls, modelId).toBe(3);
    }
  });
  it('delivers a split SSE packet before completion, and cancels upstream when the consumer leaves', async () => {
    const id = await save('minimax-cn', 'speech-2.8-turbo');
    let cancelled = false;
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      signal = init.signal!;
      const packet = Buffer.from(sse(miniChunk));
      return new Response(new ReadableStream({start(c) { c.enqueue(packet.subarray(0,7)); c.enqueue(packet.subarray(7)); },
        cancel() { cancelled = true; }}));
    });
    const result = await env.app.request(synth, post({modelConfigId: id, input:'test', option:{mode:'stream', voiceId:'v'}}));
    const reader = result.body!.getReader();
    expect(Buffer.from((await reader.read()).value!)).toEqual(frame);
    await reader.cancel();
    expect(signal?.aborted).toBe(true);
    expect(cancelled).toBe(true);
  });
  it('resolves separate credentials for two connections to one model and preserves explicit mix controls', async () => {
    const first = await save('minimax-cn','speech-2.8-hd');
    const second = await save('minimax-cn','speech-2.8-hd');
    await env.usecases.modelConfigs.update(second,{apiKey:'second-key'});
    const keys: string[] = [];
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      keys.push(new Headers(init.headers).get('Authorization')!);
      const body = JSON.parse(String(init.body));
      expect(body.voice_setting).toEqual({voice_id:'',pitch:0});
      expect(body.timbre_weights).toEqual([{voice_id:'one',weight:100}]);
      return Response.json(miniEnd);
    });
    for (const id of [first,second]) {
      await env.usecases.capabilities.tts.synthesize(id, '合成', {extensions:{'minimax.speech.v1':{pitch:0,timbreWeights:[{voiceId:'one',weight:100}]}}});
    }
    expect(keys).toEqual(['Bearer test-key','Bearer second-key']);
  });
  it('maps declared SSML input, optional timing and usage events without putting metadata in the audio', async () => {
    const id = await save('doubao','seed-tts-1.0');
    const sentence = {text:'Hello.'};
    const times = vi.fn();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).req_params).toMatchObject({ssml:'<speak>Hello.</speak>',audio_params:{enable_timestamp:true}});
      return new Response(sse({code:0,data:frame.toString('base64')},{code:0,sentence},{code:20000000,usage:{text_words:6}}));
    });
    const result = await env.usecases.capabilities.tts.synthesize(id, {kind:'ssml',value:'<speak>Hello.</speak>'},
      {voiceId:'speaker',extensions:{'doubao.speech.v1':{timestamps:true}},onEvent:times});
    expect(result.audio).toEqual(frame);
    expect(times.mock.calls).toEqual([[{type:'sentence',data:sentence}],[{type:'usage',data:{characters:6}}]]);
  });
  it('aborts while waiting for credentials, before starting an upstream request', async () => {
    const id = await save('fish-audio','s1');
    const upstream = vi.fn();
    vi.stubGlobal('fetch',upstream);
    vi.spyOn(env.services.credentials,'get').mockImplementation(() => new Promise(() => {}));
    const stopped = new AbortController();
    const pending = env.usecases.capabilities.tts.synthesize(id,'speech',{voiceId:'v',signal:stopped.signal});
    stopped.abort();
    await expect(pending).rejects.toMatchObject({code:'RUN_STOPPED'});
    expect(upstream).not.toHaveBeenCalled();
  });
  it('rejects bad options before upstream and handles invalid audio and truncated streams', async () => {
    const id = await save('minimax-cn','speech-2.8-hd');
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    for (const option of [{}, {voiceId:'v', extra: 1}, {voiceId:'v',output:{format:'wav'}},
      {voiceId:'v', extensions:{'minimax.speech.v2':{}}}, {voiceId:'v',extensions:{'minimax.speech.v1':{timbreWeights:[{voiceId:'v',weight:1}]}}}]) {
      expect((await env.app.request(synth, post({modelConfigId:id,input:'text',option}))).status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({base_resp:{status_code:0},data:{audio:'aa'}}));
    expect((await env.app.request(base+'/'+id+'/test',{method:'POST'})).status).toBe(502);
    upstream.mockResolvedValueOnce(new Response(sse(miniChunk)));
    const result = await env.app.request(synth,post({modelConfigId:id,input:'test',option:{mode:'stream',voiceId:'v'}}));
    expect(result.status).toBe(200);
    await expect(result.arrayBuffer()).rejects.toThrow('MODEL_OUTPUT_INCOMPLETE');
    expect(() => env.services.models.require(id, 'text-generation')).toThrow('MODEL_CAPABILITY_UNSUPPORTED');
  });
});

it('enforces the probe deadline and cancels the single speech request', async () => {
  const id = await save('minimax-cn','speech-2.8-turbo');
  const upstream = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_,reject) => {
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason), {once:true});
  }));
  vi.stubGlobal('fetch',upstream);
  vi.useFakeTimers();
  try {
    const test = env.usecases.testModel(id);
    const failure = expect(test).rejects.toMatchObject({code:'PROVIDER_ERROR'});
    await vi.advanceTimersByTimeAsync(30001);
    await failure;
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(upstream.mock.calls[0]![1].signal?.aborted).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('rechecks a previously bound text connection after its provider and model change', async () => {
  const legacy = env.services.models.create({name:'Existing',providerId:'legacy',modelId:'old',credentialRef:'legacy'});
  env.services.settings.ensure({defaultPresetId:null,defaultApiModelConfigId:null});
  const preset = env.services.presets.create({...narrativePreset(),apiModelConfigId:legacy.id});
  await env.usecases.modelConfigs.update(legacy.id,{providerId:'minimax-cn',modelId:'speech-2.8-hd',apiKey:'test-key'});
  const rejected = await env.app.request('/api/v1/app-settings',{...post({defaultApiModelConfigId:legacy.id}),method:'PATCH'});
  expect((await rejected.json()).errorCode).toBe('MODEL_CAPABILITY_UNSUPPORTED');
  expect(() => env.services.models.require(preset.apiModelConfigId!, 'text-generation')).toThrow('MODEL_CAPABILITY_UNSUPPORTED');
  expect(() => env.services.presets.create({...narrativePreset('Another'),apiModelConfigId:legacy.id})).toThrow('MODEL_CAPABILITY_UNSUPPORTED');
});

it('delivers session speech with the granted model and voice, without writing execution or publishing events', async () => {
  const {services, usecases, db, events, app} = env;
  const defaults = await usecases.initialize();
  const worldId = 'sr-world-driving-lesson';
  const text = services.models.create({name:'Story',providerId:'test',modelId:'test',credentialRef:'unused'});
  const {item} = usecases.createSession({worldId, openingId:'harbor', userCharacterId:'brother',
    runtimeConfig:{narrativePresetId:defaults.defaultPresetId!, apiModelConfigId:text.id}});
  const path = '/api/v1/sessions/' + item.id + '/capabilities/tts/synthesize';
  const binding = {providerId:'minimax-cn',modelId:'speech-2.8-hd',
    modelConfigId:await save('minimax-cn','speech-2.8-hd'),voiceId:'sister'};
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body.voice_setting.voice_id).toBe('sister');
    return body.stream ? new Response(sse(miniChunk,miniEnd)) : Response.json(miniEnd);
  });
  vi.stubGlobal('fetch',fetch);
  expect((await app.request(path, post({input:'你好'}))).status).toBe(403);
  services.sessions.update(item.id,{runtimeConfig:{tts:binding}});
  const denied = createApp({services, events, usecases, canAccessSession:()=>false});
  expect((await denied.request(path,post({input:'你好'}))).status).toBe(404);
  expect((await app.request(path,post({input:'你好',modelConfigId:binding.modelConfigId}))).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
  const changes = () => db.prepare('SELECT total_changes() AS n').get()!.n;
  const start = changes(), publish = vi.spyOn(events,'publish');
  for (const mode of ['sync','stream']) {
    const result = await app.request(path, post({input:'你好',option:{mode}}));
    expect(result.status).toBe(200);
    expect(result.headers.get('Content-Type')).toBe('audio/mpeg');
    expect((await result.arrayBuffer()).byteLength).toBeGreaterThanOrEqual(frame.length);
  }
  expect(changes()).toBe(start);
  expect(publish).not.toHaveBeenCalled();
  services.models.update(binding.modelConfigId,{modelId:'speech-2.8-turbo'});
  expect((await app.request(path,post({input:'你好'}))).status).toBe(422);
  services.sessions.update(item.id,{runtimeConfig:{tts:null}});
  expect((await app.request(path,post({input:'你好'}))).status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(2);
});
