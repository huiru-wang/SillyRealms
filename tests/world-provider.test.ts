import {expect,it,vi} from 'vitest';
import {card,choice,json,conflict} from './fixtures/world.js';
import {accepted,setup,system} from './fixtures/world-provider/index.js';

const raw="<%- providers['sillyrealms/world'].user.name %> {{user.name}}";
function sample(mode:'on_demand'|'on_mention'){
  return {spec_version:'0.9',data:{...card().data,characters:[
    {id:'me',name:'Player',user_selectable:true,load:{mode:'never'},prompt:'hidden'},
    {id:'visitor',name:'Visitor',load:{mode:'on_demand',description:'Visitor hint'},prompt:'Visitor profile'},
    {id:'first',name:'First',prompt:'First body'},
    {id:'early',name:'Early',prompt:'Early body',load:{order:-1}}],
    lorebook:{entries:[
      {id:'off',enabled:false,prompt:'Disabled',load:{mode:'on_demand',description:'Disabled hint'}},
      {id:'normal',title:'Normal',prompt:'always <%- providers["sillyrealms/world"].user.name %>'},
      {id:'school',title:'S<&',prompt:mode==='on_demand'?raw:'school <%- providers["sillyrealms/world"].user.id %> &',
        load:mode==='on_demand'?{mode,description:'A school'}:{mode,keywords:['学校']}},
    ]}}};
}
async function story(){
  const env=await setup();
  const {saves,library,runtime,thread}=env;
  await library.import(json(sample('on_demand')));
  const {sessionId}=saves.create(choice);
  const rt=runtime.getSessionRuntime(sessionId);
  const target={sessionId,threadId:'main'};
  const replace=async()=>{
    const incoming=json(sample('on_mention'));
    const {token}=await conflict(library.import(incoming));
    await library.import(incoming,{action:'replace',token,targetId:'demo'});
  };
  const rows=()=>thread.history(target).reader.page({view:'full'}).items;
  return {...env,rt,replace,rows,target};
}
it.each([
  {providers:[] as string[],tools:[] as never[],calls:[] as string[]},
  {tools:[] as never[],calls:['bind','variables','context']},
  {providers:['sillyrealms/world'],calls:['bind','variables','context','tools']},
  {calls:['bind','variables','context','tools']},
])('only captures selected inputs for $calls',async({calls,...limits})=>{
  const {rt,requests,log,read}=await story();
  const capture=vi.spyOn(read,'capture');
  const errors=vi.spyOn(console,'error').mockImplementation(()=>{});
  await rt.execute({input:'学校',agentId:'narrative',...limits});
  expect(log).toEqual(calls);
  expect(capture).toHaveBeenCalledTimes(calls.length?1:0);
  const q=requests[0]!;
  expect(q.tools.length).toBe(calls.includes('tools')?1:0);
  const instructions=system(q);
  expect(instructions).not.toContain('Disabled');
  expect(instructions).not.toContain('hidden');
  expect(instructions).not.toContain('school me');
  if(calls.includes('variables')){
    expect(instructions).toContain('always Player');
    expect(instructions.indexOf('Early body')).toBeLessThan(instructions.indexOf('First body'));
  }else expect(errors).toHaveBeenCalledWith(expect.objectContaining({code:'TEMPLATE_VARIABLE_MISSING',presetId:'narrative'}));
  errors.mockRestore();
});
it('omits the tool when only characters and disabled Lorebook entries are on demand',async()=>{
  const {rt,replace,requests}=await story();
  await replace();
  await rt.run({input:'学校'},accepted);
  expect(requests[0]!.tools).toEqual([]);
  expect(system(requests[0]!)).not.toContain('Visitor profile');
  expect(requests[0]!.messages.at(-2)?.content).toContain('school me');
});
it('provides literal tool material only, validates ordered partial and repeated results and no missing references',async()=>{
  const {rt,definition,steps,requests,rows,log}=await story();
  definition.providers=[];
  steps.push(['school','normal','school'],['absent','visitor','off']);
  const errors=vi.spyOn(console,'error').mockImplementation(()=>{});
  const result=await rt.run({input:'read'},accepted);
  expect(result.stopReason).toBeNull();
  expect(log).toEqual(['bind','tools']);
  expect(errors).toHaveBeenCalledWith(expect.objectContaining({presetId:'narrative',nodeId:'main'}));
  errors.mockRestore();
  expect(system(requests[0]!)).not.toContain('Player');
  expect(JSON.stringify(requests[0]!.tools)).not.toContain(raw);
  const first=requests[1]!.messages.at(-1)!;
  expect(first.role).toBe('toolResult');
  expect(JSON.stringify(first.content).split(raw)).toHaveLength(3);
  const saved=rows().filter(e=>e.role==='toolResult');
  const ref={source:'sillyrealms/world',ref_id:'lorebook:school'};
  expect(saved[0]?.payload).toMatchObject({references:[ref,ref]});
  expect(saved[1]?.payload).not.toHaveProperty('references');
  expect(saved[1]?.payload).toHaveProperty('message.content',[{type:'text',
    text:['absent','visitor','off'].map(id=>JSON.stringify({id,status:'unavailable'})).join('\n\n')}]);
});
it('deduplicates by effective scope across upgrades, allowing re-entry after compaction',async()=>{
  const {rt,replace,definition,steps,rows,requests,thread,target}=await story();
  steps.push(['school']);
  expect((await rt.run({input:'first'},accepted)).status).toBe('completed');
  await replace();
  await rt.run({input:'学校'},accepted);
  expect(rows().filter(e=>e.type==='context')).toHaveLength(0);
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain(raw);
  definition.instructions=[];
  definition.context.maxContextTokens=230;
  await rt.run({input:'学校'},accepted);
  expect(rows().some(e=>e.type==='compaction')).toBe(true);
  expect(thread.history(target).reader.page({view:'effective'}).items.some(e=>e.role==='toolResult')).toBe(false);
  definition.context.maxContextTokens=4096;
  await rt.run({input:'学校'},accepted);
  const matched=rows().filter(e=>e.type==='context');
  expect(matched).toHaveLength(1);
  expect(matched[0]).toMatchObject({role:'world',ext_data:{source:'sillyrealms/world',type:'lorebook',ref_id:'school'}});
  expect(matched[0]?.payload.message.content).toContain('S&lt;&amp;】\nschool me &amp;');
});
it('keeps admitted material after inference failure, replays without the source and isolates another Thread',async()=>{
  const {rt,replace,rows,params,remove,definition,runtime,requests}=await story();
  await replace();
  params.fail=true;
  expect((await rt.run({input:'学校'},accepted)).status).toBe('stopped');
  expect(rows().map(r=>r.role)).toEqual(['assistant','world','user']);
  params.fail=false;
  runtime.createThread(rt.target.sessionId,'other');
  await rt.execute({input:'学校',agentId:'narrative',threadId:'other'});
  expect(requests.at(-1)?.messages.at(-2)?.content).toContain('school me');
  remove();
  definition.instructions=[];
  await rt.run({input:'next'},accepted);
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain('school me');
  expect(rows().filter(r=>r.type==='context')).toHaveLength(1);
});
it('does not create a successful reference on a malformed tool request',async()=>{
  const {rt,replace,steps,rows}=await story();
  steps.push([]);
  expect((await rt.run({input:'read'},accepted)).status).toBe('stopped');
  const result=rows().find(e=>e.role==='toolResult');
  expect(result?.payload).not.toHaveProperty('references');
  await replace();
  await rt.run({input:'学校'},accepted);
  expect(rows().some(e=>e.type==='context')).toBe(true);
});
