import {createHash} from 'node:crypto';
import {mkdtemp, readdir, rm, symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createServices} from '../../app/services.js';
import {createUsecases} from '../../app/usecases.js';
import {createApp} from '../../app/create-app.js';
import {openDatabase} from '../../infrastructure/database/connection.js';
import {bindTransaction} from '../../infrastructure/database/transaction.js';
import {EventHub,type SessionEvent} from '../../infrastructure/events/event-hub.js';
import {memoryCredentials} from '../../testing/credentials.js';
import {fixtureOfficialId,testPluginDistribution} from '../../testing/plugin-distribution.js';
import {narrativeAgent} from '../../testing/fixtures.js';
import {worldCardFixture, unzipBytes, zipBytes} from '../../testing/world-archive.js';
import {createWorldUpdates} from '../worlds/index.js';
import {imageBatchLimit, imageFileLimit} from '@sillyrealms/sdk/image-contract';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const card = worldCardFixture();
const worldId = card.data.id;
const world = {kind:'world',worldId,componentId:'Reader'};
const modelId = 'MiniMax-H3-Image';
const ui = {components:[{id:'Reader',path:'sr-asset://components/Reader.tsx'}],stage_slots:[{id:'reader',component:'Reader',slot:'story.after'}]};
async function artifact(version:string) {
  const publication = {...card.data.publication, release:{...card.data.publication.release,version},update_url:'https://world.example/index.json'};
  const bytes = await zipBytes([
    {name:'world.json',data:JSON.stringify({...card,data:{...card.data,ui,publication}})},
    {name:'components/Reader.tsx',data:'export default function Reader(){return null}'},
  ]);
  return {format:'zip' as const,bytes};
}
let root:string, db:ReturnType<typeof openDatabase>, services:ReturnType<typeof createServices>;
let app:ReturnType<typeof createApp>, usecases:ReturnType<typeof createUsecases>, hub:EventHub, events:SessionEvent[];
const fetchModel = vi.fn<typeof fetch>();
function boot() {
  db = openDatabase(join(root,'db.sqlite'));
  services = createServices(db,root,memoryCredentials(),testPluginDistribution());
  hub = new EventHub();
  events = [];
  hub.subscribe('s',event => events.push(event));
  usecases = createUsecases({services,events:hub,transaction:bindTransaction(db)});
  app = createApp({services,events:hub,usecases});
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(),'sr-image-'));
  vi.stubGlobal('fetch',fetchModel.mockReset());
  boot();
  await services.plugins.initialize();
  services.settings.ensure({defaultApiModelConfigId:null});
  await usecases.importWorld(await artifact('1.0.0'));
  services.agents.register({...narrativeAgent(),id:'story'});
  services.sessions.create({id:'s',worldId,userCharacterId:'traveler',runtimeConfig:{apiModelConfigId:null,agentId:'story'}});
  const credentialRef = services.credentials.referenceFor(modelId);
  services.models.create({id:modelId,name:modelId,providerId:'minimax-cn',modelId,credentialRef,taskTags:['text-to-image','image-text-to-image']});
  await services.credentials.set(credentialRef,'test');
  fetchModel.mockImplementation(async (_url,init) => {
    const {n} = JSON.parse(String(init?.body));
    return Response.json({data:Array.from({length:n},() => ({b64_json:png}))});
  });
});
afterEach(async () => {
  await app.shutdown();
  db.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await rm(root,{recursive:true,force:true});
});

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return {promise, resolve};
}
function submit(patch:object = {}, signal?:AbortSignal) {
  return app.request('/api/v1/capabilities/image',{method:'POST',headers:{'content-type':'application/json'},signal,
    body:JSON.stringify({sessionId:'s',binding:world,modelConfigId:modelId,prompt:'画一幅港口',...patch})});
}
function plugin() {
  return {kind:'plugin',packageId:fixtureOfficialId,componentId:'Panel',instance:services.plugins.requireStagePlugin(fixtureOfficialId).instance};
}
function url(path:string) {
  const key = path.slice('sr-asset://'.length);
  return '/api/v1/assets/' + (key.startsWith('assets/') ? 'worlds/'+worldId+'/' : '') + key;
}
const source = (assetPath:string) => ({role:'source',assetPath});

it('publishes ordered batches for both owners, reuses paths and keeps them readable after restart',async () => {
  const history = services.threads.getHistory({sessionId:'s',threadId:'main'});
  const paths:string[] = [];
  for (const binding of [world,plugin()]) {
    const response = await submit({binding, directory:'portraits',options:{count:2,size:{width:1024,height:1024}},
      references:paths.slice(-1).map(source)});
    const envelope = await response.json();
    expect(envelope).toMatchObject({success:true,data:{model:{modelId}}});
    const {invocationId,result} = envelope.data;
    const prefix = binding.kind === 'world' ? 'assets' : 'plugins/'+fixtureOfficialId;
    expect(result.images).toEqual([1,2].map(i=>'sr-asset://'+prefix+'/portraits/'+invocationId+'/'+i+'.png'));
    const sequence = events.filter(e=>e.data.invocationId===invocationId);
    expect(sequence.map(e=>e.event)).toEqual(['created','persisted','completed'].map(k=>(binding.kind==='world'?'world':fixtureOfficialId)+'.image.'+k));
    expect(sequence.map(e=>e.data.seq)).toEqual([1,2,3]);
    expect(sequence[1]?.data.assets).toEqual(result.images);
    expect(sequence[2]?.data.result).toEqual(result);
    paths.push(...result.images);
  }
  expect((await submit({references:[source(paths.at(-1)!)]})).ok).toBe(true);
  expect(services.threads.getHistory({sessionId:'s',threadId:'main'})).toEqual(history);
  const archive = await usecases.exportWorld(worldId);
  const files = await unzipBytes(new Uint8Array(await new Response(archive.body).arrayBuffer()));
  expect(files[paths[0]!.slice('sr-asset://'.length)]?.toString('base64')).toBe(png);
  await app.shutdown();
  db.close();
  boot();
  for (const path of paths) expect(Buffer.from(await (await app.request(url(path))).arrayBuffer()).toString('base64')).toBe(png);
});

it('rejects invalid requests, bindings and oversized streamed references before acceptance',async () => {
  for (const patch of [{options:{count:5}},{options:{count:'2'}},{options:{cout:1}},{prompt:'  '},{modelConfigId:'unknown'},
    {prompt:'猫'.repeat(8001)},{references:Array(5).fill(source('sr-asset://assets/a.png'))},{directory:'../wrong'},
    {references:[source('https://example.org/image.png')]},{owner:'other'},{binding:{...plugin(),instance:'old'}},
    {providerOptions:{unknown:true}},{options:{size:{width:1024,height:1024},aspectRatio:'1:1'}},
    {timeoutMs:180001},{prompt:'',references:[source('sr-asset://assets/missing.png')]}]) {
    expect((await submit(patch)).ok,JSON.stringify(patch)).toBe(false);
  }
  const cancel = vi.fn();
  vi.spyOn(services.assets,'openReference').mockResolvedValueOnce({size:1,mimeType:'image/png',
    body:new ReadableStream({start(c){c.enqueue(new Uint8Array(imageFileLimit+1));},cancel})});
  expect((await submit({references:[source('sr-asset://assets/large.png')]})).status).toBe(413);
  expect(cancel).toHaveBeenCalledOnce();
  expect(events).toEqual([]);
  expect(fetchModel).not.toHaveBeenCalled();
  expect((await submit({prompt:'猫'.repeat(8000), timeoutMs:180000})).ok).toBe(true);
});

it.each(['ui','manual','online','plugin'] as const)('invalidates an accepted call during %s replacement',async kind => {
  const binding = kind==='plugin' ? plugin() : world;
  const next = await artifact('2.0.0');
  fetchModel.mockImplementationOnce(async () => {
    if (kind==='plugin') await services.plugins.initialize();
    if (kind==='ui') services.worlds.update(worldId,{ui:services.worlds.require(worldId).ui});
    if (kind==='manual') {
      const error = await usecases.importWorld(next).catch(e=>e);
      await usecases.importWorld(next,{action:'replace',targetId:worldId,token:error.conflict.token});
    }
    if (kind==='online') {
      const sha256=createHash('sha256').update(next.bytes).digest('hex');
      const release={...card.data.publication.release,version:'2.0.0',spec_version:'0.8',
        artifact:{format:'zip',url:'https://world.example/2.zip',sha256,size_bytes:next.bytes.length}};
      const updates=createWorldUpdates({...services,events:hub,downloads:{
        getIndex:async()=>JSON.stringify({schema_version:1,id:worldId,versions:[release]}),getArtifact:async()=>next,
      }});
      try {
        await updates.refresh(worldId);
        await updates.applyVersion(worldId,{version:'2.0.0',expectedSha256:sha256,expectedRevision:services.worlds.require(worldId).revision});
      } finally {await updates.shutdown();}
    }
    return Response.json({data:[{b64_json:png}]});
  });
  const response=await submit({binding});
  expect(await response.json()).toMatchObject({success:false});
  const phases=events.filter(e=>e.event.includes('.image.'));
  expect(phases.map(e=>e.event.split('.').at(-1))).toEqual(['created','stopped']);
  expect(phases[1]?.data.reason).toBe('binding_invalid');
  const prefix=kind==='plugin'?'plugins/'+fixtureOfficialId:'assets';
  const oldPath='sr-asset://'+prefix+'/generated/'+phases[0]!.data.invocationId+'/1.png';
  expect((await app.request(url(oldPath))).status).toBe(404);
  expect((await submit({binding:kind==='plugin'?plugin():world})).ok).toBe(true);
});

it('rejects malformed and excessive output as a whole and preserves mixed text',async () => {
  const block = {type:'image' as const,data:png,mimeType:'image/png'};
  const text = (value:string) => ({type:'text' as const,text:value});
  const registry=vi.spyOn(services.registry,'generateImages');
  const base={api:'minimax-cn-images',model:modelId,provider:'minimax-cn',timestamp:0,stopReason:'stop' as const};
  for (const output of [[],Array(5).fill(block),[{...block,data:'AAAA'}],
    [{...block,mimeType:'audio/wav',data:'UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA=='}]]) {
    registry.mockResolvedValueOnce({...base,output});
    const response=await submit();
    expect((await response.json()).errorCode).toBe('MODEL_OUTPUT_INVALID');
    expect(events.at(-1)?.data.reason).toBe('invalid_output');
  }
  registry.mockResolvedValueOnce({...base,output:[text('first'),block,text('second'),block]});
  const {data}=await (await submit()).json();
  expect(data.result.text).toBe('first\nsecond');
  expect(data.result.images).toHaveLength(2);
});

it('enforces file and batch byte limits on the decoded model result',async () => {
  const webp=(size:number) => {
    const b=Buffer.alloc(size); b.write('RIFF'); b.writeUInt32LE(size-8,4); b.write('WEBP',8);
    return {type:'image' as const,data:b.toString('base64'),mimeType:'image/webp'};
  };
  const base={api:'minimax-cn-images',model:modelId,provider:'minimax-cn',timestamp:0,stopReason:'stop' as const};
  const registry=vi.spyOn(services.registry,'generateImages');
  for(const sizes of [[imageFileLimit+1],Array(4).fill(imageBatchLimit/4+1),Array(4).fill(imageBatchLimit/4)]) {
    registry.mockResolvedValueOnce({...base,output:sizes.map(webp)});
    const response=await submit();
    expect(response.status).toBe(sizes[0]===imageBatchLimit/4?200:502);
  }
});

it('keeps SSE and HTTP independent across cancellation, timeout, shutdown and lost acknowledgements',async () => {
  const reader=(await app.request('/api/v1/sessions/s/events')).body!.getReader();
  await reader.read();
  const stop = new AbortController();
  const started=latch();
  fetchModel.mockImplementationOnce(async () => {started.resolve(); return new Promise(()=>{});});
  const pending=submit({},stop.signal);
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('world.image.created');
  await reader.cancel();
  await started.promise;
  stop.abort();
  expect((await (await pending).json()).errorCode).toBe('RUN_STOPPED');
  fetchModel.mockImplementationOnce(async () => new Promise(()=>{}));
  expect((await (await submit({timeoutMs:30})).json()).errorCode).toBe('IMAGE_TIMEOUT');
  const ack = new AbortController();
  const unsubscribe=hub.subscribe('s',e=>{if(e.event.endsWith('.persisted'))ack.abort();});
  const result=await (await submit({},ack.signal)).json();
  unsubscribe();
  expect((await app.request(url(result.data.result.images[0]))).ok).toBe(true);
  const reconnect=(await app.request('/api/v1/sessions/s/events')).body!.getReader();
  await reconnect.read();
  await reconnect.cancel();
  const began=latch();
  fetchModel.mockImplementationOnce(async()=>{began.resolve();return new Promise(()=>{});});
  const closing=submit();
  await began.promise;
  await app.shutdown();
  expect((await closing).status).toBe(503);
  expect(fetchModel).toHaveBeenCalledTimes(4);
});

it('counts all referenced bytes and accepts a qualified image from a different world',async () => {
  const other=services.worlds.create({id:'other',specVersion:card.spec_version,name:'Other',publication:card.data.publication,
    characters:card.data.characters,openings:card.data.openings});
  const owner={kind:'world' as const,id:other.id};
  await services.assets.write(owner,'reference.png',Buffer.from(png,'base64'));
  const path='sr-asset://worlds/other/assets/reference.png';
  const response=await submit({references:[source(path)]});
  const result=(await response.json()).data.result;
  expect(result.images[0]).toMatch(/^sr-asset:\/\/assets\/generated\//);
  expect(JSON.parse(String(fetchModel.mock.calls[0]?.[1]?.body)).images[0].image_url).toContain(png);

  const bytes=Buffer.alloc(imageBatchLimit/4+1);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length-8,4); bytes.write('WEBP',8);
  await services.assets.write(owner,'large.webp',bytes);
  fetchModel.mockClear();
  events.length=0;
  expect((await submit({references:Array(4).fill(source('sr-asset://worlds/other/assets/large.webp'))})).status).toBe(413);
  expect(fetchModel).not.toHaveBeenCalled();
  expect(events).toHaveLength(0);
});

it('isolates concurrent requests from SSE loss and reversed completion',async () => {
  const gates=[latch(),latch()], started=[latch(),latch()];
  fetchModel.mockImplementation(async (_url,init)=>{
    const i=Number(JSON.parse(String(init?.body)).prompt);
    started[i]!.resolve();
    await gates[i]!.promise;
    return Response.json({data:[{b64_json:png}]});
  });
  const reader=(await app.request('/api/v1/sessions/s/events')).body!.getReader();
  await reader.read();
  const first=submit({prompt:'0'});
  await started[0]!.promise;
  const second=submit({prompt:'1'});
  await started[1]!.promise;
  const ids=events.map(e=>e.data.invocationId);
  await reader.cancel();
  gates[1]!.resolve();
  const b=(await (await second).json()).data;
  gates[0]!.resolve();
  const a=(await (await first).json()).data;
  expect([a.invocationId,b.invocationId]).toEqual(ids);
  expect(a.result.images[0]).not.toBe(b.result.images[0]);
  expect(events.filter(e=>e.event.endsWith('.completed')).map(e=>e.data.invocationId)).toEqual(ids.reverse());
});

it.each(['world','plugin'] as const)('protects %s batch destinations from links and collisions',async kind => {
  const binding=kind==='world' ? world : plugin();
  const owner={kind,id:kind==='world'?worldId:fixtureOfficialId};
  const published=(await (await submit({binding})).json()).data;
  const original=published.result.images[0];
  const directory='generated/'+published.invocationId;
  await expect(services.assets.writeBatch(owner,directory,[{name:'1.png',bytes:Buffer.from('replacement')}],
    new AbortController().signal,()=>{})).rejects.toMatchObject({code:'RESOURCE_CONFLICT'});
  const stored=await app.request(url(original));
  expect(Buffer.from(await stored.arrayBuffer()).toString('base64')).toBe(png);
  const base=kind==='world' ? join(services.worlds.paths(worldId).package,'assets') : join(root,'plugin-data',fixtureOfficialId,'media');
  await symlink(root,join(base,'redirect'));
  expect((await submit({binding,directory:'redirect'})).ok).toBe(false);
  expect(events.at(-1)?.data.reason).toBe('storage_error');
  expect(await readdir(root)).not.toContain(events.at(-1)?.data.invocationId);
});
