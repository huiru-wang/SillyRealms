import {test,expect} from 'vitest';
import {ZipFile} from '@sillyrealms/server/testing';
import {buffer} from 'node:stream/consumers';
import {card,choice} from './fixtures/world.js';
import {service,stream} from './fixtures/server.js';
import {installZip,pack} from './fixtures/plugins/index.js';
import {imageConfig} from './fixtures/model-credentials.js';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
test('bound image capability sends NovelAI character positions and authorized references without switching to img2img',async()=>{
  const calls:unknown[]=[];
  const mock:typeof fetch=async(url,init)=>{
    expect(String(url)).toBe('https://image.novelai.net/ai/generate-image');
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({images:[{image:png.toString('base64'),index:0,seed:0}]},{status:201});
  };
  const {setup,call,request}=await service(undefined,true,undefined,mock);
  const {session}=await setup();
  await installZip(call,await pack());
  const version=(await call(session+'/ui/prepare','POST',{})).ui['demo/test'].version;
  const [item]=await call(session+'/providers/components','POST',{providerId:'demo/test',version,
    components:[{id:'Demo',path:'components/Scene.tsx'}]});
  const headers={'X-SR-Binding':item.binding.token};
  const modelId='nai-diffusion-5-full';
  const {id}=await call('/api-model-configs','POST',{...imageConfig,providerId:'novelai',modelId});
  expect((await request('/assets/plugins/demo/test/assets/hero.png','POST',png,headers)).status).toBe(201);
  const centers=[{x:0.25,y:0.5}];
  const description={caption:{base_caption:'character'}};
  const input={
    modelConfigId:id,prompt:'snow ridge',references:[{role:'reference',assetPath:'sr-asset://assets/hero.png'}],
    options:{size:{width:1024,height:1536},seed:0,count:1,negativePrompt:'blurry',outputMimeType:'image/png'},
    providerOptions:{
      sampler:'k_euler',noise_schedule:'native',
      v4_prompt:{caption:{char_captions:[{char_caption:'hero',centers},
        {char_caption:'leopard',centers:[{x:0.75,y:0.5}]}]},use_coords:true,use_order:false},
      v4_negative_prompt:{caption:{char_captions:[{char_caption:'hat',centers}]},legacy_uc:false},
      director_reference_images:[0],director_reference_descriptions:[description],
      director_reference_information_extracted:[1],director_reference_strength_values:[1.5],
    },
  };
  const result=await call('/capabilities/image','POST',input,headers);
  expect(calls).toEqual([{model:modelId,input:'snow ridge',action:'generate',parameters:{
    width:1024,height:1536,n_samples:1,seed:0,negative_prompt:'blurry',image_format:'png',params_version:4,
    steps:28,scale:5,sampler:'k_euler',noise_schedule:'native',
    v4_prompt:{caption:{base_caption:'snow ridge',char_captions:[{char_caption:'hero',centers},
      {char_caption:'leopard',centers:[{x:0.75,y:0.5}]}]},use_coords:true,use_order:false},
    v4_negative_prompt:{caption:{base_caption:'blurry',char_captions:[{char_caption:'hat',centers}]},
      use_coords:false,use_order:true,legacy_uc:false},
    director_reference_images:[png.toString('base64')],director_reference_descriptions:[description],
    director_reference_information_extracted:[1],director_reference_strength_values:[1.5],
  }}]);
  const file=result.result.images[0].replace('sr-asset://','/assets/plugins/demo/test/');
  expect(Buffer.from(await (await request(file)).arrayBuffer())).toEqual(png);
  for(const bad of [
    {providerOptions:{director_reference_images:[1]}},
    {providerOptions:{n_samples:5}},
    {references:[{role:'reference',assetPath:'sr-asset://assets/missing.png'}]},
  ]) expect((await request('/capabilities/image','POST',{...input,...bad},headers)).ok).toBe(false);
  expect(calls).toHaveLength(1);
});
test('bound media with actual MOSI and MiniMax adapters, asset streaming and cache handling',async()=>{
  const mp3=Buffer.alloc(417);mp3.writeUInt32BE(0xfffb9000);
  const mock:typeof fetch=async url=>{
    if(String(url)==='https://api.mosi.cn/v1/images/generations')return Response.json({data:[{url:'https://cdn.mosi.cn/download'}]});
    if(String(url)==='https://cdn.mosi.cn/download')return new Response(png);
    if(String(url)==='https://api.minimax.cn/v1/t2a_v2')return Response.json({base_resp:{status_code:0},data:{audio:mp3.toString('hex')}});
    throw Error('UNEXPECTED_PROVIDER');
  };
  const {setup,call,request}=await service(undefined,true,undefined,mock);
  const {session}=await setup();
  await installZip(call,await pack());
  const [item]=await call(session+'/providers/components','POST',{providerId:'demo/test',version:(await call(session+'/ui/prepare','POST',{})).ui['demo/test'].version,
    components:[{id:'Demo',path:'components/Scene.tsx'}]});
  const headers={'X-SR-Binding':item.binding.token};
  const image=await call('/api-model-configs','POST',imageConfig);
  const watch=stream(await request(session+'/events'));
  async function phases(source:typeof watch,op:string,provider:string,ownerId:string,invocationId:string){
    for(const [index,name] of ['created','persisted','completed'].entries()){
      const notice=await source.until('session.event');
      expect(notice).toMatchObject({provider,event:op+'.'+name,data:{
        ownerKind:provider==='sillyrealms/world'?'world':'plugin',ownerId,invocationId,seq:index+1,
      }});
    }
  }
  const response=await call('/capabilities/image','POST',{modelConfigId:image.id,prompt:'饭'},headers);
  expect(response.result.images).toHaveLength(1);
  await phases(watch,'image','demo/test','demo/test',response.invocationId);
  expect(watch.events.map(e=>e.event)).toEqual(Array(3).fill('session.event'));
  const path=response.result.images[0].replace('sr-asset://','/assets/plugins/demo/test/');
  const head=await request(path,'HEAD');
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe(String(png.length));
  expect((await head.arrayBuffer()).byteLength).toBe(0);
  const partial=await request(path,'GET',undefined,{Range:'bytes=1-4'});
  expect(partial.status).toBe(206);
  expect(Buffer.from(await partial.arrayBuffer())).toEqual(png.subarray(1,5));
  expect((await request(path,'GET',undefined,{'If-None-Match':head.headers.get('etag')!})).status).toBe(304);
  expect((await request(path,'GET',undefined,{Range:'bytes=999-'})).status).toBe(416);
  expect((await request('/assets/plugins/demo/test/runtime/main.js')).ok).toBe(false);
  const voice=await call('/api-model-configs','POST',{...imageConfig,providerId:'minimax-cn',modelId:'speech-2.8-hd'});
  expect((await call('/api-model-configs/'+voice.id+'/parameters?operation=tts')).requestSchema).toBeTruthy();
  const output=await call('/capabilities/tts','POST',{modelConfigId:voice.id,text:'你好',voiceId:'sample'},headers);
  await phases(watch,'tts','demo/test','demo/test',output.invocationId);
  const file=output.result.audio.replace('sr-asset://','/assets/plugins/demo/test/');
  expect(Buffer.from(await (await request(file)).arrayBuffer())).toEqual(mp3);
  const dest='/assets/plugins/demo/test/assets/name.png';
  expect((await request(dest,'POST',png,headers)).status).toBe(201);
  expect((await request(dest,'POST',Buffer.from('no'),headers)).ok).toBe(false);
  expect(Buffer.from(await (await request(dest)).arrayBuffer())).toEqual(png);
  expect((await request('/assets/worlds/demo/assets/name.png','POST',png,headers)).status).toBe(403);
  expect((await call(session+'/threads/main/runs')).items).toHaveLength(1);
  await watch.cancel();

  const world=card('media-demo'),zip=new ZipFile(),body=buffer(zip.outputStream);
  Object.assign(world.data,{ui:{components:[{id:'Demo',path:'sr-asset://components/Demo.tsx'}],
    slots:[{id:'demo',slot:'header',component:'Demo',name:'Demo'}]}});
  zip.addBuffer(Buffer.from(JSON.stringify(world)),'world.json');
  zip.addBuffer(Buffer.from('export default ()=>null;'),'components/Demo.tsx');
  zip.end();
  await call('/worlds/import','POST',await body);
  const second='/sessions/'+(await call('/world-sessions','POST',{...choice,worldId:world.data.id})).sessionId;
  const view=(await call(second+'/ui/prepare','POST',{})).ui['sillyrealms/world'];
  const [component]=await call(second+'/providers/components','POST',{providerId:'sillyrealms/world',version:view.version,components:view.components});
  const bound={'X-SR-Binding':component.binding.token};
  const events=stream(await request(second+'/events'));
  const art=await call('/capabilities/image','POST',{modelConfigId:image.id,prompt:'world'},bound);
  await phases(events,'image','sillyrealms/world',world.data.id,art.invocationId);
  const speech=await call('/capabilities/tts','POST',{modelConfigId:voice.id,text:'世界',voiceId:'sample'},bound);
  await phases(events,'tts','sillyrealms/world',world.data.id,speech.invocationId);
  await events.cancel();
});
test('style imports are scoped, invalid styles leave previous values and defaults intact',async()=>{
  const {root,call,request,options}=await service();
  const importStyle=(text:string)=>{
    const form=new FormData();
    form.set('file',new Blob([text]),'reader.css');
    return fetch(root+'/markdown-styles/import',{method:'POST',body:form,headers:{origin:options.webOrigin}});
  };
  expect((await importStyle('p {line-height:1.7}')).status).toBe(201);
  const before=await call('/markdown-styles/reader');
  expect(before.css).toContain('.sr-markdown');
  expect((await importStyle('@import "https://example.org/unknown";')).status).toBe(400);
  expect(await call('/markdown-styles/reader')).toEqual(before);
  expect((await request('/themes/neutral-gray','DELETE')).ok).toBe(false);
  expect((await request('/themes/import','POST',Buffer.from('broken'))).ok).toBe(false);
  expect((await call('/themes')).items).toHaveLength(0);
  await call('/markdown-styles/reader','DELETE');
  expect((await call('/markdown-styles')).items).toHaveLength(0);
});
