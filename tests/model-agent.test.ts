import {it,expect,vi} from 'vitest';
import {complete,execute,run} from '@sillyrealms/server/testing';
import {modelServer,proxyServer} from './fixtures/model-server.js';
import {fixture,textConfig,standard as preset,group} from './fixtures/model-credentials.js';

const standard={id:preset.id,name:preset.name,context:preset.context,instructions:preset.instructions,providers:[],tools:[]};
it('sends one summary, a streamed tool and a continuation using current credentials',async()=>{
  const {url,requests}=await modelServer('ok','tool','ok','ok','ok');
  const {models,thread,target,presets,vault,catalog}=await fixture(url);
  const c=await models.create(textConfig);
  const model=await models.bindText(c.id);
  catalog.extensions=()=>[group('demo/p',['probe'],false)];
  const saved=presets.create(preset);
  const definition={...standard,id:saved.definition.id,tools:presets.resolve(saved.definition.id).tools};
  expect(vault.reads).toBe(0);
  thread.seed(target,{agentId:definition.id,content:'a'.repeat(3100)});
  const controller=new AbortController();
  const l=thread.acquire(target,'run',controller.signal);
  const delta=vi.fn();
  const result=await run({history:l.history,record:l.record,executionId:l.runId,signal:controller.signal,
    input:'Hello',definition,model,options:{temperature:0.3},providers:[{id:'demo/p',tools:()=>[{
      name:'probe',description:'probe',parameters:{type:'object',properties:{}},async execute(){
        await models.patch(c.id,{apiKey:'second-value'});
        return {text:'data'};
      }}]}]}, {accepted(){},delta});
  l.release();
  expect(result).toMatchObject({status:'completed',usage:{complete:true,totalTokens:36}});
  expect(delta).toHaveBeenCalledWith({kind:'text',content:'Okay',offset:0});
  expect(requests.map(r=>r.auth)).toEqual(['Bearer sensitive-value','Bearer sensitive-value','Bearer second-value']);
  expect(requests.map(r=>r.payload.tools?.map(t=>t.function.name)??[])).toEqual([[],['probe_demo_p'],['probe_demo_p']]);
  expect(requests[2]?.payload.messages.map(m=>m.role)).toEqual(['system','user','assistant','tool']);
  expect(requests[2]?.payload.temperature).toBe(0.3);
  expect(vault.reads).toBe(3);
  const before=thread.tip(target);
  await execute({model,input:'temporary',definition:standard,history:thread.history(target)});
  await complete({model,messages:[{role:'user',content:'<%= literal %>'}]});
  expect(requests.at(-1)?.payload.messages).toMatchObject([{role:'user',content:'<%= literal %>'}]);
  expect(thread.tip(target)).toEqual(before);
  expect(JSON.stringify([result,thread.history(target).reader.page({view:'full'})])).not.toMatch(/sensitive-value|second-value/);
});

it('checks connection without history and rejects unsupported order, thinking, cancellation and proxy errors',async()=>{
  const {url,requests}=await modelServer('ok');
  const {models,thread,target,settings}=await fixture(url);
  const c=await models.create(textConfig);
  const model=await models.bindText(c.id);
  const input={model,messages:[{role:'user' as const,content:'one'}]};
  await expect(complete({...input,messages:[...input.messages,{role:'system',content:'two'}]})).rejects.toThrow('MODEL_CAPABILITY_UNSUPPORTED');
  await expect(complete({...input,options:{thinkingLevel:'high'}})).rejects.toThrow('MODEL_CAPABILITY_UNSUPPORTED');
  await expect(models.bindText(c.id,AbortSignal.abort())).rejects.toThrow();
  expect(requests).toHaveLength(0);
  expect((await models.test(c.id)).connected).toBe(true);
  expect(requests[0]?.payload.max_tokens??requests[0]?.payload.max_completion_tokens).toBe(64);
  settings.patch({proxyUrl:'http://127.0.0.1:1'});
  await models.patch(c.id,{useProxy:true});
  await expect(complete(input)).rejects.toThrow('MODEL_PROXY_CONNECTION_FAILED');
  expect(requests).toHaveLength(1);
  expect(thread.tip(target)).toBeNull();
});
it.each(['failed','partial','empty','missing','delay'] as const)('handles %s once',async mode=>{
  const {url,requests}=await modelServer(mode);
  const {models}=await fixture(url);
  const c=await models.create(textConfig);
  const model=await models.bindText(c.id);
  const controller=new AbortController();
  const promise=complete({model,messages:[{role:'user',content:'test'}],signal:controller.signal});
  if(mode==='missing') expect((await promise).usage.complete).toBe(false);
  else {
    const rejected=expect(promise).rejects.toThrow(/PROVIDER|MODEL_OUTPUT_INVALID|RUN_STOPPED/);
    if(mode==='delay') {
      await vi.waitFor(()=>expect(requests.length).toBe(1));
      controller.abort();
    }
    await rejected;
  }
  expect(requests).toHaveLength(1);
});
it('retains accepted data on credential store failure and permits a fresh independent task',async()=>{
  const {url,requests}=await modelServer('ok');
  const {models,thread,target,vault}=await fixture(url);
  const c=await models.create(textConfig);
  const model=await models.bindText(c.id);
  vault.failure=true;
  const control=new AbortController();
  const l=thread.acquire(target,'r',control.signal);
  const result=await run({definition:{...standard,providers:['demo/p']},model,record:l.record,executionId:'r',history:l.history,
    signal:control.signal,input:'test',providers:[{id:'demo/p',context:()=>[{retention:'history',content:'history'}]}]}, {accepted(){}});
  l.release();
  expect(result.stopReason).toBe('CREDENTIAL_STORE_ERROR');
  expect(requests).toHaveLength(0);
  expect(thread.history(target).reader.page({view:'full'}).items.map(m=>m.role)).toEqual(['demo/p','user']);
  vault.failure=false;
  expect((await execute({model,input:'new',definition:standard})).text).toBe('Okay');
  expect(requests).toHaveLength(1);
});

it('changes both key and proxy while the first request is in flight',async()=>{
  const origin=await modelServer('pause','ok');
  const a=await proxyServer(origin.url),b=await proxyServer(origin.url);
  const {models,settings}=await fixture(origin.url);
  const c=await models.create({...textConfig,useProxy:true});
  settings.patch({proxyUrl:a.url});
  const model=await models.bindText(c.id);
  const pending=execute({input:'go',model,definition:{...standard,tools:[{provider:'demo/p',name:'probe'}]},
    providers:[{id:'demo/p',tools:()=>[{name:'probe',description:'probe',parameters:{type:'object',properties:{}},execute:()=>({text:'ok'})}]}]});
  try {
    await vi.waitFor(()=>expect(origin.requests).toHaveLength(1));
    await models.patch(c.id,{apiKey:'new-key'});
    settings.patch({proxyUrl:b.url});
  } finally {origin.release();}
  expect((await pending).text).toBe('Okay');
  expect(a.seen).toHaveLength(1);
  expect(b.seen).toHaveLength(1);
  expect(origin.requests.map(r=>r.auth)).toEqual(['Bearer sensitive-value','Bearer new-key']);
});

it('closes a stalled connection test on its own deadline',async()=>{
  const origin=await modelServer('delay');
  const {models}=await fixture(origin.url);
  const c=await models.create(textConfig);
  const realTimeout=AbortSignal.timeout.bind(AbortSignal);
  const timeout=vi.spyOn(AbortSignal,'timeout').mockImplementation(ms=>realTimeout(ms===30000?200:ms));
  try {
    await expect(models.test(c.id)).rejects.toThrow('PROVIDER_TIMEOUT');
    expect(timeout).toHaveBeenCalledWith(30000);
    expect(origin.requests).toHaveLength(1);
  } finally {timeout.mockRestore();}
});

it('refuses a different model on an existing binding before reading credentials or sending',async()=>{
  const {url,requests}=await modelServer('ok');
  const {models,vault,deps}=await fixture(url);
  const {id}=await models.create(textConfig);
  const bound=await models.bindText(id);
  const provider=deps.registry.getProvider(textConfig.providerId)!;
  const original=deps.registry.getModel(textConfig.providerId,textConfig.modelId)!;
  const replacement={...original,id:'alternative'};
  deps.registry.setProvider({...provider,getModels:()=>[original,replacement],getAllModels:()=>[original,replacement]});
  await models.patch(id,{modelId:replacement.id});
  await expect(complete({model:bound,messages:[{role:'user',content:'test'}]})).rejects.toThrow('MODEL_CHANGED');
  expect(requests).toHaveLength(0);
  expect(vault.reads).toBe(0);
});

it('round-trips a 64-character tool name through the local chat adapter after filtering peers',async()=>{
  const answer={name:'',args:{}};
  const {url,requests}=await modelServer('ok',answer,'ok');
  const {models}=await fixture(url);
  const model=await models.bindText((await models.create(textConfig)).id);
  const ids=['a_b/c','a/b_c','sr.skills','sr/skills','other/tools'];
  const calls:string[]=[];
  const refs=ids.map((provider,i)=>({provider,name:i===4?'search'.repeat(20):'search'}));
  const providers=refs.map(({provider:id,name})=>({id,tools:()=>[{
    name,description:'search',parameters:{type:'object',properties:{}},
    execute(){calls.push(id);return {text:'exact match'};},
  }]}));
  const definition={...standard,context:{maxContextTokens:8000,maxOutputTokens:128},tools:refs};
  await execute({model,input:'list',providers,definition});
  const names=requests[0]!.payload.tools!.map(t=>t.function.name);
  expect(new Set(names).size).toBe(refs.length);
  for(const name of names)expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  answer.name=names.at(-1)!;
  expect(answer.name).toHaveLength(64);
  await execute({model,input:'call',providers,definition:{...definition,tools:refs.slice(-1)}});
  expect(calls).toEqual(['other/tools']);
  expect(requests[2]!.payload.tools!.map(t=>t.function.name)).toEqual([answer.name]);
  expect(requests[2]!.payload.messages.slice(-2)).toMatchObject([
    {role:'assistant',tool_calls:[{function:{name:answer.name}}]},{role:'tool',content:'exact match'}]);
});
