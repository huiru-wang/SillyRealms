import {expect,it,vi} from 'vitest';
import {completedPack,mounted,pack,quest,peer} from './fixtures/plugins/index.js';
import {observer} from './fixtures/session-sources.js';
import {standard} from './fixtures/model-credentials.js';

async function setup(){
  const env=await mounted();
  env.services.resolve=env.presets.resolve;
  const original=env.catalog.extensions;
  let reads=0;
  env.catalog.extensions=()=>{reads++;return original();};
  const create=(plugins:Record<string,{variables?:false;context?:false;enabled?:false;disabledTools?:string[]}>={})=>
    env.presets.create({...standard,plugins,context:env.definition.context}).definition.id;
  return {...env,create,reads:()=>reads};
}
const notify="await ctx.events.emit({event:'done',data:{}})";
const tool=(id:string,value:string)=>pack({id,name:id,specVersion:"0.1",version:'1.0.0',
  runtime:{entry:'quickjs',path:'runtime/main.js',provider:{tools:[{name:'search',title:'Search',description:'Search'}]}}},
  '({provider:{tools:{search(){return {text:'+JSON.stringify(value)+'}}}}})');

it('uses new hooks in both existing presets, projects each page once and never saves on execution',async()=>{
  const {plugins,presets,create,open,notices,requests,reads,runtime}=await setup();
  const a=create(),b=create();
  const rt=open();
  const run=async(agentId:string,callbacks:number)=>{
    const start=reads(),calls=requests.length,events=notices.length;
    const threadId='sample'+calls;
    runtime.createThread('s',threadId);
    const result=await rt.run({agentId,input:'probe',threadId},observer);
    expect(result.status).toBe('completed');
    if(callbacks)await expect.poll(()=>notices.length-events).toBe(callbacks);
    expect(reads()-start).toBe(1);
    expect(requests.length-calls).toBe(1);
    const {messages,tools}=requests[calls]!;
    console.info('preset sample',{catalogReads:reads()-start,callbacks: notices.length-events,requests:requests.length-calls,
      toolBytes:Buffer.byteLength(JSON.stringify(tools)),inputBytes:Buffer.byteLength(JSON.stringify({messages,tools})),revision:presets.details(agentId).revision});
  };
  await run(a,0);
  for(const id of [quest,peer])await plugins.install(await completedPack(id,notify));
  await run(a,2);
  await run(b,2);
  expect(plugins.extensions().map(p=>p.id)).toEqual([peer,quest]);
  await plugins.install(await tool('alice/memory','found'));
  await run(b,2);
  const start=reads(),list=presets.options().items;
  expect(reads()-start).toBe(1);
  for(const id of [a,b]){
    const detail=presets.details(id);
    expect(detail.definition.plugins).toEqual({});
    expect(detail.revision).toBe(1);
    expect(detail.requiredProviders).toEqual(['alice/memory',peer,quest]);
    expect(list.find(p=>p.id===id)?.requiredProviders).toEqual(detail.requiredProviders);
  }
});

it('separates RunData and template inputs from context and hook participation',async()=>{
  const {create,plugins,presets,open,thread,target,requests,notices}=await setup();
  const rt=open();
  await plugins.install(await completedPack(quest,notify,{
    variables:'async variables(_,ctx){await ctx.runData.set({key:"v",value:true});return {name:"exported"}}',
    context:'async context(_,ctx){await ctx.runData.set({key:"c",value:true});return [{retention:"temporary",content:"injected"}]}',
  }));
  let callbacks=0;
  for(const variables of [true,false])for(const context of [true,false]){
    const agentId=create({[quest]:{...!variables&&{variables:false},...!context&&{context:false}}});
    presets.update(agentId,{...presets.details(agentId).definition,instructions:[{id:'intro',content:'start <%- providers["demo/quest"]?.name %>'}]},{expectedRevision:1});
    const run=await rt.run({input:'probe',agentId,tools:[]},observer);
    expect(run.status).toBe('completed');
    const data=thread.runData(target,run.runId,'plugin/'+quest);
    expect(!!data.get('v')).toBe(variables);
    expect(!!data.get('c')).toBe(context);
    const messages=JSON.stringify(requests.at(-1)!.messages);
    expect(messages.includes('exported')).toBe(variables);
    expect(messages.includes('injected')).toBe(context);
    await expect.poll(()=>notices.length).toBe(++callbacks);
  }
  for(const req of [{agentId:create({[quest]:{enabled:false}})},{agentId:create(),providers:[]}]){
    const result=await rt.run({...req,input:'off'},observer);
    expect(result.status).toBe('completed');
    const data=thread.runData(target,result.runId,'plugin/'+quest);
    expect(data.get('v')).toBeNull();
    expect(data.get('c')).toBeNull();
  }
  await plugins.close();
  expect(notices).toHaveLength(4);
});

it('routes two same-name tools by exact model key and carries the original names across a global change',async()=>{
  const {plugins,services,create,open,requests,thread,target,script}=await setup();
  const owners=['alice/memory','bob/wiki'];
  for(const id of [...owners].reverse())await plugins.install(await tool(id,'from '+id));
  const names=['search_alice_memory','search_bob_wiki'];
  const bind=services.bindText;
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(query){
      const response=await model.request(query);
      if(requests.length!==1)return response;
      return {...response,message:{role:'assistant',stopReason:'toolUse',timestamp:Date.now(),
        content:names.map((name,i)=>({type:'toolCall',id:'pair'+i,name,arguments:{}}))}};
    }};
  };
  const agentId=create(),rt=open();
  const run=()=>rt.run({input:'call',agentId},observer);
  expect((await run()).status).toBe('completed');
  expect(requests[0]!.tools.map(t=>t.name)).toEqual(names);
  const expected=names.map((toolName,i)=>({toolName,toolCallId:'pair'+i,content:[{text:'from '+owners[i]}]}));
  expect(requests[1]!.messages.slice(-2)).toMatchObject(expected);
  const results=()=>thread.history(target).reader.page({view:'full'}).items.filter(e=>e.type==='message'&&e.role==='toolResult');
  expect(thread.runs(target).items[0]!.tools).toMatchObject(owners.map(provider=>({toolRef:{name:'search',provider}})));
  await plugins.enabled(owners[0]!,false);
  expect((await run()).status).toBe('completed');
  expect(requests[2]!.tools.map(t=>t.name)).toEqual(names.slice(1));
  expect(requests[2]!.messages.filter(m=>m.role==='toolResult')).toMatchObject(expected);
  script.push('search');
  expect((await run()).status).toBe('stopped');
  expect(results()).toHaveLength(2);
});

it('pins preset, tool and all hook phases before submit, then refreshes the same session on its next call',async()=>{
  const {plugins,create,runtime,presets,services,open,requests,notices,script}=await setup();
  const a=create(),b=create({[quest]:{enabled:false}});
  const bundle=(label:string)=>pack({id:quest,name:quest,specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['UserPromptSubmit','Stop','run.completed'],
      provider:{tools:[{name:'search',title:'Search',description:label}]}}},
    '({provider:{tools:{search(){return {text:"'+label+'"}}}},hooks:{'+
      ['UserPromptSubmit','Stop','run.completed'].map((key,i)=>'async "'+key+'"(input,ctx){await ctx.events.emit({event:"'+label+'.phase'+i+'",data:{}})}').join(',')+'}})');
  const first=await plugins.install(await bundle('original'));
  runtime.patch('s',{agentId:a,expectedAgentId:'story'});
  const rt=open();
  const bind=services.bindText;
  let release!:()=>void;
  const gate=new Promise<void>(done=>{release=done;});
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(q){
      const response=await model.request(q);
      await gate;
      return response;
    }};
  };
  script.push('search_demo_quest');
  const running=rt.run({input:'first'},observer);
  try{
    await expect.poll(()=>notices.map(n=>n.event)).toEqual(['original.phase0']);
    await expect.poll(()=>requests.length).toBe(1);
    runtime.patch('s',{agentId:b,expectedAgentId:a});
    presets.update(a,{...presets.details(a).definition,plugins:{[quest]:{disabledTools:['search']}}},{expectedRevision:1});
    await plugins.enabled(quest,false);
    await plugins.install(await bundle('updated'));
    expect((await plugins.enabled(quest,true)).instanceId).not.toBe(first.instanceId);
  }finally{release();}
  const result=await running;
  expect(result.status).toBe('completed');
  expect(requests[1]!.messages.at(-1)).toMatchObject({role:'toolResult',content:[{text:'original'}]});
  await expect.poll(()=>notices.map(n=>n.event).sort()).toEqual(['original.phase0','original.phase1','original.phase2']);
  expect((await rt.run({input:'next'},observer)).status).toBe('completed');
  expect(requests[2]!.tools).toEqual([]);
  expect((await rt.run({input:'explicit',agentId:a},observer)).status).toBe('completed');
  expect(requests[3]!.tools).toEqual([]);
  await expect.poll(()=>notices.slice(3).map(n=>n.event).sort()).toEqual(['updated.phase0','updated.phase1','updated.phase2']);
  expect(notices).toHaveLength(6);
});

it('reads task metadata once and retains it through a tool continuation and completion',async()=>{
  const {create,plugins,services,script,runtime,notices,requests}=await setup();
  const agentId=create();
  await plugins.install(await tool('alice/memory','found'));
  await plugins.install(await completedPack(quest,notify));
  const session=vi.spyOn(services.sessions,'get'),preset=vi.spyOn(services,'resolve');
  try{
    const tasks=runtime.sessionTasks('s');
    script.push('search_alice_memory');
    const result=await tasks.run({agentId,input:'search'},observer);
    expect(result.status).toBe('completed');
    await expect.poll(()=>notices.length).toBe(1);
    expect(requests.map(q=>q.phase)).toEqual(['initial','continuation']);
    expect(session).toHaveBeenCalledTimes(1);
    expect(preset).toHaveBeenCalledTimes(1);
    await tasks.execute({agentId,input:'another',providers:[]});
    expect(session).toHaveBeenCalledTimes(2);
    expect(preset).toHaveBeenCalledTimes(2);
    expect(notices).toHaveLength(1);
  }finally{session.mockRestore();preset.mockRestore();}
});
