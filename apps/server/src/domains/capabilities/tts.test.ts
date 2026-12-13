import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {AppError} from '../../platform/errors.js';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createServices} from '../../app/services.js';
import {createUsecases} from '../../app/usecases.js';
import {createApp} from '../../app/create-app.js';
import {openDatabase} from '../../infrastructure/database/connection.js';
import {bindTransaction} from '../../infrastructure/database/transaction.js';
import {EventHub,type SessionEvent} from '../../infrastructure/events/event-hub.js';
import {memoryCredentials} from '../../testing/credentials.js';
import {fixtureOfficialId,testPluginDistribution} from '../../testing/plugin-distribution.js';
import {worldPublication,narrativePreset} from '../../testing/fixtures.js';
import {ttsFileLimit} from '@sillyrealms/sdk/tts-contract';

const networkFetch = globalThis.fetch;
const wav = Buffer.from('524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000','hex');
const frame = Buffer.alloc(417);
frame.writeUInt32BE(0xfffb9000);
const mp3 = Buffer.concat([frame,frame]);
const audioResponse = (bytes:Buffer = wav) => Response.json({choices:[{message:{audio:{data:bytes.toString('base64')}}}]});
const world = {kind:'world',worldId:'world',componentId:'Reader'};
const configs = [['xiaomi','mimo-v2.5-tts'],['xiaomi','mimo-v2.5-tts-voiceclone'],['fish-audio','s1'],
  ['minimax-cn','speech-2.8-hd'],['doubao','seed-tts-2.0'],['elevenlabs','eleven_multilingual_v2']] as const;
let root:string, db:ReturnType<typeof openDatabase>, services:ReturnType<typeof createServices>, app:ReturnType<typeof createApp>;
let events:SessionEvent[], hub:EventHub;
const upstream = vi.fn<typeof fetch>();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(),'sr-tts-'));
  db = openDatabase(':memory:');
  services = createServices(db,root,memoryCredentials(),testPluginDistribution());
  await services.plugins.initialize();
  for (const [providerId,id] of configs) {
    const credentialRef = services.credentials.referenceFor(id);
    services.models.create({id,name:id,providerId,modelId:id,credentialRef,taskTags:['text-to-speech']});
    await services.credentials.set(credentialRef,'test');
  }
  services.worlds.create({id:'world',name:'World',specVersion:'0.7',publication:worldPublication(),
    characters:[{id:'p',name:'Player',user_selectable:true}],openings:[{id:'start',name:'Start',content:'Opening'}]});
  services.presets.create({...narrativePreset(),id:'story'});
  services.sessions.create({id:'s',worldId:'world',userCharacterId:'p',runtimeConfig:{apiModelConfigId:null,narrativePresetId:'story'}});
  upstream.mockReset();
  vi.stubGlobal('fetch',upstream);
  hub = new EventHub();
  events = [];
  hub.subscribe('s',event => events.push(event));
  const usecases = createUsecases({services,events:hub,transaction:bindTransaction(db)});
  app = createApp({services,events:hub,usecases});
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await app?.shutdown();
  db.close();
  await rm(root,{recursive:true,force:true});
});

function submit(patch:object = {}, signal?:AbortSignal) {
  return app.request('/api/v1/capabilities/tts',{method:'POST',headers:{'content-type':'application/json'},signal,
    body:JSON.stringify({sessionId:'s',binding:world,modelConfigId:'mimo-v2.5-tts',text:'你好',...patch})});
}
function plugin() {
  return {kind:'plugin',packageId:fixtureOfficialId,componentId:'Panel',instance:services.plugins.requireStagePlugin(fixtureOfficialId).instance};
}

it('delivers audio through the installed providers, publishes ordered events and leaves business rows untouched',async () => {
  const before = db.prepare('SELECT total_changes() AS n').get();
  for (const [provider,modelId] of configs.filter(([,m]) => !m.endsWith('voiceclone'))) {
    upstream.mockImplementationOnce(async () => {
      if (provider === 'xiaomi') return audioResponse();
      if (provider === 'minimax-cn') return Response.json({base_resp:{status_code:0},data:{audio:mp3.toString('hex')}});
      if (provider === 'doubao') return new Response('data: '+JSON.stringify({code:0,data:mp3.toString('base64')})+'\n\ndata: {"code":20000000}\n\n');
      return new Response(mp3);
    });
    events.length = 0;
    const response = await submit({modelConfigId:modelId,voiceId:provider === 'xiaomi' ? 'Mia' : 'voice',binding:plugin(),directory:'台词'});
    const envelope = await response.json();
    expect(envelope, modelId).toMatchObject({success:true,data:{model:{modelConfigId:modelId,providerId:provider,modelId}}});
    const {result,invocationId} = envelope.data;
    const filename = '台词/' + invocationId + '/1.' + (provider === 'xiaomi' ? 'wav' : 'mp3');
    expect(result.audio).toBe('sr-asset://plugins/' + fixtureOfficialId + '/' + filename);
    expect(await readFile(join(root,'plugin-data',fixtureOfficialId,'media',filename))).toEqual(provider === 'xiaomi' ? wav : mp3);
    const url = '/api/v1/assets/' + result.audio.slice('sr-asset://'.length);
    const range = await app.request(url,{headers:{range:'bytes=0-3'}});
    expect(range.status).toBe(206);
    expect(await range.arrayBuffer()).toHaveProperty('byteLength',4);
    expect(events.map(e => e.event)).toEqual(['created','persisted','completed'].map(k => fixtureOfficialId + '.tts.' + k));
    events.forEach(({data},i) => expect(data).toMatchObject({sessionId:'s',invocationId,seq:i+1,componentId:'Panel',ownerId:fixtureOfficialId}));
    expect(events[1]?.data.assets).toEqual([result.audio]);
    expect(events[2]?.data.result).toEqual(result);
  }
  expect(db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
});

it('reports a failed proxy CONNECT through the normal Fish HTTP and stopped event', async () => {
  services.settings.ensure({defaultPresetId:null,defaultApiModelConfigId:null});
  services.models.update('s1',{useProxy:true});
  const refused = createServer();
  const targets: string[] = [];
  refused.on('connect',(req,socket) => {
    targets.push(req.url!);
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
  });
  await new Promise<void>(resolve => refused.listen(0,'127.0.0.1',resolve));
  try {
    upstream.mockImplementation(networkFetch);
    services.settings.update({proxyUrl:'http://127.0.0.1:'+(refused.address() as AddressInfo).port});
    const response = await submit({modelConfigId:'s1',voiceId:'voice'});
    expect(response.status).toBe(502);
    expect((await response.json()).errorCode).toBe('MODEL_PROXY_CONNECTION_FAILED');
    expect(targets).toEqual(['api.fish.audio:443']);
    expect(events.map(e => e.event)).toEqual(['world.tts.created','world.tts.stopped']);
    expect(events[1]?.data).toMatchObject({reason:'provider_error',code:'MODEL_PROXY_CONNECTION_FAILED'});
  } finally { await new Promise<void>(resolve => refused.close(() => resolve())); }
});

it('describes and resolves clone inputs through the same model and platform file APIs',async () => {
  const id = 'mimo-v2.5-tts-voiceclone';
  const describe = await app.request('/api/v1/api-model-configs/' + id + '/parameters?operation=tts');
  expect((await describe.json()).data).toMatchObject({operation:'tts',schemaVersion:'2',requestSchema:{type:'object'}});
  expect((await (await app.request('/api/v1/api-model-configs?task=text-to-speech')).json()).data.items).toHaveLength(configs.length);
  for (const ref of ['https://invalid.test/a','sr-asset://assets/absent.wav',{kind:'worldAsset',uri:'sr-asset://assets/ref.wav'}]) {
    expect((await submit({modelConfigId:id,providerOptions:{referenceAudio:ref}})).ok).toBe(false);
  }
  expect(events).toHaveLength(0);
  expect(upstream).not.toHaveBeenCalled();
  const referenceAudio = await services.assets.write({kind:'plugin',id:fixtureOfficialId},'参考音.wav',wav);
  upstream.mockImplementationOnce(async (_url,init) => {
    expect(JSON.parse(String(init?.body)).audio.voice).toContain(wav.toString('base64'));
    return audioResponse();
  });
  const {data} = await (await submit({modelConfigId:id,providerOptions:{referenceAudio}})).json();
  expect(data.result.audio).toBe('sr-asset://assets/generated/' + data.invocationId + '/1.wav');
  expect(await readFile(join(services.worlds.paths('world').package,'assets','generated',data.invocationId,'1.wav'))).toEqual(wav);
});

it('distinguishes admission rejection, interrupted execution, deadline and invalid model output',async () => {
  expect((await submit({text:'文'.repeat(4001)})).status).toBe(400);
  expect((await submit({directory:'../other'})).status).toBe(400);
  expect((await submit({binding:{kind:'system'}})).status).toBe(400);
  expect(events).toHaveLength(0);
  upstream.mockImplementation(async () => new Promise(() => {}));
  const ac = new AbortController();
  const unsubscribe = hub.subscribe('s',({event}) => {if (event.endsWith('.tts.created')) ac.abort();});
  await submit({},ac.signal);
  unsubscribe();
  expect(events.at(-1)?.data).toMatchObject({seq:2,reason:'cancelled'});
  const timed = await submit({timeoutMs:30});
  expect(timed.status).toBe(504);
  expect(events.at(-1)?.data).toMatchObject({seq:2,reason:'timeout'});
  upstream.mockImplementationOnce(async () => audioResponse(Buffer.from('bad')));
  expect((await submit()).status).toBe(502);
  expect(events.at(-1)?.data).toMatchObject({seq:2,reason:'invalid_output'});
});

it('does not publish into a replacement plugin installation',async () => {
  const binding = plugin();
  upstream.mockImplementationOnce(async () => {
    await services.plugins.initialize();
    return audioResponse();
  });
  expect((await submit({binding})).status).toBe(409);
  expect(events.map(e => e.event.split('.').at(-1))).toEqual(['created','stopped']);
  expect(events.at(-1)?.data.reason).toBe('binding_invalid');
});

it('accepts an exact 10 MiB WAV and rejects a larger output without publishing it',async () => {
  for (const size of [ttsFileLimit,ttsFileLimit+1]) {
    const audio = Buffer.alloc(size);
    wav.copy(audio);
    audio.writeUInt32LE(size-8,4);
    audio.writeUInt32LE(size-44,40);
    upstream.mockImplementationOnce(async () => audioResponse(audio));
    const result = await submit({text:'文'.repeat(4000)});
    expect(result.status).toBe(size === ttsFileLimit ? 200 : 502);
  }
});

it('rejects an interrupted call when the server shuts down',async () => {
  const started = new Promise<void>(resolve => {
    upstream.mockImplementationOnce(async () => { resolve(); return new Promise(() => {}); });
  });
  const pending = submit();
  await started;
  await app.shutdown();
  expect((await pending).status).toBe(503);
  expect(events.map(e => e.event)).toEqual(['world.tts.created','world.tts.stopped']);
  expect(events.at(-1)?.data.reason).toBe('server_shutdown');
});

it('reports a failed write even when bytes exist at the target',async () => {
  upstream.mockResolvedValueOnce(audioResponse());
  const write = services.assets.write;
  vi.spyOn(services.assets,'write').mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new AppError('STORAGE_UNAVAILABLE');
  });
  const response = await submit();
  expect(response.status).toBe(503);
  expect((await response.json()).errorCode).toBe('STORAGE_UNAVAILABLE');
  expect(events.map(e => e.event)).toEqual(['world.tts.created','world.tts.stopped']);
});

it('continues generating when the SSE subscriber leaves',async () => {
  const response = await app.request('/api/v1/sessions/s/events');
  const reader = response.body!.getReader();
  await reader.read();
  let finish!: (response:Response) => void;
  upstream.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve; }));
  const pending = submit();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: world.tts.created');
  await reader.cancel();
  finish(audioResponse());
  expect((await pending).status).toBe(200);
  expect(events.at(-1)?.event).toBe('world.tts.completed');
});

it('rejects generation if the session disappears or the world package changes during synthesis',async () => {
  upstream.mockImplementationOnce(async () => {
    const update = services.cache.acquireWorldUpdate('world');
    services.cache.releaseWorldUpdate(update);
    return audioResponse();
  });
  expect((await submit()).status).toBe(409);
  expect(events.at(-1)?.data).toMatchObject({reason:'binding_invalid',code:'WORLD_REVISION_CONFLICT'});
  upstream.mockImplementationOnce(async () => {
    services.sessions.delete('s');
    return audioResponse();
  });
  expect((await submit()).status).toBe(404);
  expect(events.at(-1)?.data).toMatchObject({reason:'binding_invalid',code:'SESSION_NOT_FOUND'});
  expect(events.filter(e => e.event.endsWith('.persisted'))).toHaveLength(0);
});

it('opens local and cross-world references and checks the reference limit before contacting the provider',async () => {
  const other = services.worlds.create({id:'other',name:'Other',specVersion:'0.7',publication:worldPublication(),
    characters:[{id:'p',name:'Player',user_selectable:true}],openings:[{id:'start',name:'Start',content:'Opening'}]});
  for (const [worldId,ref,size] of [
    ['other','sr-asset://worlds/other/assets/语音/ref.wav',ttsFileLimit],
    ['world','sr-asset://assets/语音/ref.wav',wav.length],
    ['world','sr-asset://assets/语音/ref.wav',ttsFileLimit+1],
  ] as const) {
    const file = Buffer.alloc(size);
    wav.copy(file);
    file.writeUInt32LE(size-8,4);
    file.writeUInt32LE(size-44,40);
    await services.assets.write({kind:'world',id:worldId === 'other' ? other.id : worldId},'语音/ref.wav',file);
    upstream.mockResolvedValue(audioResponse());
    upstream.mockClear();
    const response = await submit({modelConfigId:'mimo-v2.5-tts-voiceclone',providerOptions:{referenceAudio:ref}});
    expect(response.status).toBe(size > ttsFileLimit ? 413 : 200);
    expect(upstream).toHaveBeenCalledTimes(size > ttsFileLimit ? 0 : 1);
  }
});
