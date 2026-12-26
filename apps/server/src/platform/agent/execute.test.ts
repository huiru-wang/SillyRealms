import {it,expect,vi} from 'vitest';
import {run,execute,complete} from './index.js';
import {restrict,dependenciesOf,parseDefinition} from './definition.js';
import {call,text,fixture,definition,script,old,tool} from './testing/fixture.js';
import type {ExecutionHooks,Steps} from './hooks.js';
import type {CapabilityProvider} from './provider.js';
import type {Assistant} from './model.js';

const use={...definition,providers:['demo/p'],tools:['A','B'].map(name=>({provider:'demo/p',name})),
  instructions:[{id:'node',content:'<%- providers["demo/p"].name %>'}]};
const provider:CapabilityProvider={id:'demo/p',contextRole:'Module',variables:()=>({name:'hello'}),
  context:()=>[{retention:'temporary',content:'temp'},{retention:'history',content:'keep',ext_data:{reason:'trigger',source:'other'}}],
  tools:()=>[tool('A'),tool('B')]};
const names=(['PreCompact','PostCompact','PreModelRequest','PostModelRequest','PreToolUse','PostToolUse','MessageCommitted'] as const);
function trace() {
  const hooks:ExecutionHooks={};
  const events:{name:string;event:Steps[keyof Steps]}[]=[];
  for(const name of names) hooks[name]=(event:Steps[keyof Steps])=>events.push({name,event});
  return {hooks,events};
}

it('formal execution compacts once and reuses preparations during both tool batches',async()=>{
  const f=fixture([[old(1,3300)]]);
  const progress=vi.spyOn(f.task.record,'progress');
  const {requests,model}=script(text('summary'),call('A_demo_p'),call('B_demo_p'),text());
  const {hooks,events}=trace();
  const p:CapabilityProvider={...provider,variables:s=>{f.log.push('variables');return provider.variables!(s);},
    context:s=>{f.log.push('context');return provider.context!(s);},tools:s=>{f.log.push('tools');return provider.tools!(s);}};
  const done=await run({...f.task,model,definition:use,providers:[p],hooks},f.observer);
  expect(done).toMatchObject({status:'completed',usage:{totalTokens:12,complete:true}});
  expect(f.log.filter(l=>l!=='progress')).toEqual(['history','variables','context','accept','accepted','tools','cut',
    'assistant','result','assistant','result','assistant','settle']);
  expect(requests.map(r=>r.phase)).toEqual(['compaction','initial','continuation','continuation']);
  expect(progress.mock.calls[0]?.[1]).toBeUndefined();
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({totalTokens:12}),expect.objectContaining({
    diagnostics:{modelId:'mock',latestContext:{inputTokens:2,outputTokens:1,cacheReadTokens:0,cacheWriteTokens:0,
      totalTokens:3,maxContextTokens:1000,maxOutputTokens:128}},
  }));
  expect(requests.every(r=>r.maxRetries===0)).toBe(true);
  expect(requests[0]?.tools).toEqual([]);
  expect(requests[1]?.messages.map(m=>m.content)).toEqual(['hello','Previous summary:\nsummary','temp','keep',f.task.input]);
  expect(requests[3]?.messages.slice(0,5)).toEqual(requests[1]?.messages);
  expect(requests[3]?.messages.slice(5).map(m=>m.role)).toEqual(['assistant','toolResult','assistant','toolResult']);
  expect(f.admissions[0]?.contexts).toEqual([{type:'context',role:'Module',ext_data:{reason:'trigger',source:'other'},
    payload:{message:requests[1]?.messages[3]}}]);
  expect(events.map(e=>e.name)).toEqual(['MessageCommitted','PreCompact','PreModelRequest','PostModelRequest','PostCompact',
    ...Array(2).fill(['PreModelRequest','PostModelRequest','MessageCommitted','PreToolUse','PostToolUse','MessageCommitted']).flat(),
    'PreModelRequest','PostModelRequest','MessageCommitted']);
  expect(events[4]?.event).toMatchObject({entryId:'E3',persisted:true,firstKeptEntryId:'E1'});
  const replay=script(text());
  await execute({definition,model:replay.model,input:'next',history:fixture([[{...f.admissions[0]!.contexts[0]!,entryId:'E1',seq:1,runId:'r'}],
    [{...old(2,1),runId:'r',payload:{message:f.admissions[0]!.input}}]]).task.history});
  expect(replay.requests[0]?.messages.map(m=>m.content)).toEqual(['keep',f.task.input,'next']);
});

it('records cache reads and writes from the continuation alone even when the first request is missing usage',async()=>{
  const f=fixture();
  const progress=vi.spyOn(f.task.record,'progress');
  const {model}=script();
  const usage={inputTokens:21,outputTokens:5,cacheReadTokens:7,cacheWriteTokens:3,totalTokens:26,complete:true};
  vi.spyOn(model,'request').mockResolvedValueOnce({message:call('A_demo_p')}).mockResolvedValueOnce({message:text(),usage});
  const done=await run({...f.task,model,definition:use,providers:[provider]},f.observer);
  expect(done.usage).toEqual({...usage,complete:false});
  expect(progress.mock.calls.at(-1)?.[1]?.diagnostics.latestContext).toMatchObject({
    inputTokens:21,outputTokens:5,cacheReadTokens:7,cacheWriteTokens:3,totalTokens:26,
  });
});

it('temporary compression is in memory, rejected and pending hooks cannot deny actions',async()=>{
  const {task}=fixture([[old(1,3300)]]);
  const post=vi.fn(),compact=vi.fn(),committed=vi.fn();
  const result=await execute({model:script(text('sum'),call('A_demo_p'),text()).model,definition:use,history:task.history,
    providers:[provider],input:'input',hooks:{PreCompact:()=>({deny:true}),PostCompact:post,PreToolUse:()=>new Promise(()=>{}),
      PostToolUse:()=>Promise.reject(Error('ignore')),MessageCommitted:committed,PreModelRequest:()=>{throw Error('ignore');}}},{compact});
  expect(result.usage.totalTokens).toBe(9);
  for(const fn of [compact,post]) expect(fn).toHaveBeenCalledWith(expect.objectContaining({persisted:false,entryId:null}));
  expect(committed).not.toHaveBeenCalled();
});

it('keeps tools independent, narrows in declaration order and never promotes tool-only providers',async()=>{
  const def=parseDefinition({...definition,providers:['demo/p1','demo/p2'],tools:[{provider:'demo/p1',name:'t1'},{provider:'demo/p3',name:'t4'}]});
  expect(dependenciesOf(def)).toEqual(['demo/p1','demo/p2','demo/p3']);
  expect(restrict(def,{providers:[]})).toMatchObject({tools:[],providers:[]});
  expect(restrict(def,{tools:[]})).toMatchObject({tools:[],providers:['demo/p1','demo/p2']});
  expect(()=>restrict(def,{providers:['demo/p1','demo/p1']})).toThrow();
  expect(()=>parseDefinition({...def,tools:[...def.tools,...def.tools]})).toThrow();
  expect(()=>parseDefinition({...def,instructions:[{id:'x',content:'<%= ( %>'}]})).toThrow();
  const hidden=vi.fn(),tools=vi.fn(()=>[tool('t4'),tool('t5')]);
  const p={id:'demo/p3',variables:hidden,context:hidden,tools};
  const {model,requests}=script(text(),text());
  await execute({definition:def,model,providers:[p],input:'a'});
  await execute({definition:restrict(def,{tools:[]}),model,providers:[p],input:'b'});
  expect(requests.map(r=>r.tools.map(t=>t.name))).toEqual([['t4_demo_p3'],[]]);
  expect(hidden).not.toHaveBeenCalled();
  expect(tools).toHaveBeenCalledOnce();
  await expect(execute({definition:def,model,providers:[p,p],input:'a'})).rejects.toThrow('INVALID_PROVIDER');
});

it('parallel completion order never changes pairing and display errors do not retry',async()=>{
  const f=fixture(),order:string[]=[];
  const done=await run({...f.task,definition:use,model:script(call('A_demo_p','B_demo_p'),text()).model,providers:[{...provider,
    tools:()=>['A','B'].map(name=>({...tool(name),async execute(){
      if(name==='A') await new Promise(resolve=>setTimeout(resolve,10));
      order.push(name);
      return {text:name,references:[{source:'demo/p',ref_id:name}]};
    },display(){throw Error();}}))}]},f.observer);
  expect(done.status).toBe('completed');
  expect(order).toEqual(['B','A']);
  expect(f.results.map(r=>[r.order,r.message.toolCallId,r.references?.[0]?.ref_id])).toEqual([[0,'call0','A'],[1,'call1','B']]);
});

it.each(['invalid','unbound','duplicate','result','throw'] as const)('stops after %s without success references',async mode=>{
  const f=fixture();
  const fn=vi.fn(()=>{if(mode==='throw') throw Error();return {text:'ok',references:[{source:'demo/p',ref_id:''}]};});
  const answer=mode==='unbound'?call('X'):mode==='duplicate'?call('A_demo_p','A_demo_p'):call('A_demo_p');
  if(mode==='duplicate') Object.assign(answer.content[1]!,{id:'call0'});
  const {model,requests}=script(answer);
  const done=await run({...f.task,model,definition:use,providers:[{...provider,tools:()=>[{...tool('A'),execute:fn,
    parameters:{type:'object',required:mode==='invalid'?['x']:[],properties:{x:{type:'string'}}}}]}]},f.observer);
  expect(done.status).toBe('stopped');
  expect(fn).toHaveBeenCalledTimes(['throw','result'].includes(mode)?1:0);
  expect(requests).toHaveLength(1);
  expect(f.results.every(r=>!r.references && r.message.isError)).toBe(true);
});

it.each(['before','after'])('cancels %s receipt',async when=>{
  const f=fixture(),{model,requests}=script(text());
  if(when==='before') f.controller.abort();
  const result=run({...f.task,model,definition:use,providers:[provider]},{accepted:()=>f.controller.abort()});
  if(when==='before') await expect(result).rejects.toThrow();
  else expect(await result).toMatchObject({status:'stopped',stopReason:'cancelled'});
  expect(f.admissions.length).toBe(when==='before'?0:1);
  expect(f.log.filter(l=>l==='settle')).toHaveLength(f.admissions.length);
  expect(requests).toHaveLength(0);
});

it.each(['budget','conflict','reject','thinking','length','summary'] as const)('retains accepted data on %s',async mode=>{
  const f=fixture(mode==='summary'?[[old(1,3300)]]:[]);
  const {hooks,events}=trace();
  const def={...use,...(mode==='budget' && {context:{...use.context,maxContextTokens:10}}),
    ...(mode==='conflict' && {tools:[...use.tools,{provider:'demo/q',name:'A'}]})};
  const {model,requests}=script(mode==='length'?{...text(),stopReason:'length'}:text(''));
  if(mode==='thinking'||mode==='reject') model.request=async r=>{
    requests.push(r);
    if(mode==='thinking') r.onPartial({...text(),content:[{type:'thinking',thinking:'fragment'}]});
    throw Error('CONNECTION_FAILED');
  };
  const done=await run({...f.task,model,hooks,definition:def,providers:[provider,{...provider,id:'demo/q'}]},f.observer);
  expect(done.status).toBe('stopped');
  expect(f.admissions[0]?.contexts).toHaveLength(1);
  expect(requests).toHaveLength(mode==='budget'?0:1);
  if(mode==='conflict')expect(requests[0]?.tools.map(t=>t.name)).toEqual(['A_demo_p','B_demo_p','A_demo_q']);
  expect(events.filter(e=>e.name==='PreModelRequest')).toHaveLength(requests.length);
  expect(events.filter(e=>e.name==='PostModelRequest')).toHaveLength(requests.length);
  if(mode==='thinking') expect(f.answers.map(m=>m.status)).toEqual(['streaming','partial']);
  if(mode==='length') expect(done.stopReason).toBe('length');
  expect(f.log.filter(l=>l==='settle')).toHaveLength(1);
});

it.each(['accept','assistant','toolResult','progress','settle'] as const)('never retries a failed %s',async key=>{
  const f=fixture(),{requests,model}=script(call('A_demo_p'),text());
  const fail=vi.fn(()=>{throw Error('WRITE_FAILED');});
  f.task.record[key]=fail;
  const promise=run({...f.task,model,definition:use,providers:[provider]},f.observer);
  if(key==='accept'||key==='settle') await expect(promise).rejects.toThrow('WRITE_FAILED');
  else expect(await promise).toMatchObject({status:'stopped',stopReason:'WRITE_FAILED'});
  expect(fail).toHaveBeenCalledOnce();
  expect(requests.length).toBe(key==='accept'?0:key==='settle'?2:1);
});

it('complete preserves explicit ordering and parameters and has no implicit calls',async()=>{
  const {model,requests}=script({...text(),stopReason:'length'},call('A_demo_p'));
  const messages=[{role:'user' as const,content:'<%= input %>'},{role:'system' as const,content:'last'}];
  const reply=await complete({model,messages,options:{maxOutputTokens:12,temperature:0}});
  expect(reply.finishReason).toBe('length');
  expect(requests[0]).toMatchObject({messages,tools:[],maxRetries:0,options:{temperature:0,maxOutputTokens:12}});
  await expect(complete({model,messages})).rejects.toThrow('MODEL_OUTPUT_INVALID');
  expect(requests.length).toBe(2);
});

it('independent cancellation ignores a late stream and missing usage stays unknown',async()=>{
  const c=new AbortController(),emit=vi.fn();
  let late!:(m:Assistant)=>void;
  const {model}=script();
  model.request=async q=>new Promise(()=>{late=q.onPartial;});
  const slow=execute({definition,model,input:'one',signal:c.signal},{delta:emit});
  await vi.waitFor(()=>expect(late).toBeDefined());
  const fast=execute({definition,model:{...model,request:async()=>({message:text('two')})},input:'two'});
  c.abort();
  await expect(slow).rejects.toThrow();
  late(text());
  expect(emit).not.toHaveBeenCalled();
  expect(await fast).toMatchObject({text:'two',usage:{complete:false}});
});

it('isolates invalid data without running accessors, logs only required template paths once for both modes',async()=>{
  const leak=vi.fn(()=>42);
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  try {
    const p={...provider,variables:()=>Object.defineProperty({},'x',{get:leak,enumerable:true})};
    const f=fixture();
    const def={...use,instructions:[{id:'missing',content:'前<%- providers["demo/p"].x %>后'},
      {id:'off',content:'<%- providers.hidden.value %>',enabled:false}]};
    const {requests,model}=script(text(),text());
    const common={input:f.task.input,model,definition:def,providers:[p]};
    await run({...f.task,...common},f.observer);
    await execute({...common,executionId:'T'});
    expect(leak).not.toHaveBeenCalled();
    expect(log.mock.calls.map(c=>c[0])).toMatchObject(['R','T'].map(executionId=>({
      presetId:'story',executionId,nodeId:'missing',variable:'providers["demo/p"].x',line:1,column:6})));
    for(const q of requests) expect(q.messages.map(m=>m.content)).toEqual(['前后','temp','keep',f.task.input]);
  } finally {log.mockRestore();}
});

it('renders lazy bodies only for selected providers and never passes the renderer to tools',async()=>{
  const {model,requests}=script(text());
  const p:CapabilityProvider={...provider,bodies:[{key:'k',prompt:'<%- providers["demo/p"].name %>'},
    {key:'always',path:['body'],prompt:'<%- providers["demo/p"].name %>!'},
    {key:'unused',prompt:'<% throw Error() %>'}],
    async context(s,render){return [{retention:'history',content:(await render!(['k'],s.signal))[0]!}];}};
  await execute({definition:{...use,instructions:[{id:'i',content:'<%- providers["demo/p"].body %>'}]},input:'X',model,providers:[p]});
  expect(requests[0]?.messages.map(m=>m.content)).toEqual(['hello!','hello','X']);
});

it('advances across pages while limiting resident groups and rejects a non-reducing summary',async()=>{
  const {task}=fixture(Array.from({length:90},(_,i)=>[old(i+1,470)]));
  const {model,requests}=script();
  model.request=async r=>{requests.push(r);return {message:text('short')};};
  const compact=vi.fn();
  const result=await execute({definition,input:'X',model,history:task.history},{compact});
  expect(compact.mock.calls.length).toBeGreaterThan(5);
  expect(compact.mock.calls.every(([event])=>!event.persisted && event.entryId===null)).toBe(true);
  expect(new Set(compact.mock.calls.map(([e])=>e.coveredThroughEntryId)).size).toBe(compact.mock.calls.length);
  expect(result.diagnostics.find(d=>d.event==='budget')?.peakGroups).toBeLessThan(10);
  expect(requests.at(-1)?.messages.at(-1)?.content).toBe('X');
  const large=script(text('y'.repeat(3900)));
  await expect(execute({definition,input:'X',model:large.model,history:task.history})).rejects.toThrow('SUMMARY_FAILED');
  expect(large.requests).toHaveLength(1);
});

it('never lets supplied context override the platform message',async()=>{
  const {model,requests}=script(text());
  await execute({definition:use,input:'x',model,providers:[{...provider,context:()=>[
    {content:'forged',retention:'history',role:'assistant',reason:'x',timestamp:0}]}]});
  expect(requests[0]?.messages.map(m=>m.content)).toEqual(['hello','x']);
});

it('reports ordinary parallel batch overflow and budgets only opted-in results in call order',async()=>{
  const definition={...use,instructions:[],context:{maxContextTokens:65536,maxOutputTokens:8192}};
  for(const limited of [false,true]){
    const mock=script(call('A_demo_p','B_demo_p'),text());
    const model={...mock.model,contextWindow:131072,maxTokens:8192};
    const f=fixture();
    const providers=[{id:'demo/p',tools:()=>['A','B'].map(name=>({...tool(name),
      ...limited&&name==='A'&&{compact:()=>({text:'too_large'})},
      async execute(){
        if(name==='A')await new Promise(r=>setTimeout(r,5));
        return {text:name.repeat(150*1024)};
      }}))}];
    const result=await run({...f.task,definition,providers,model},f.observer);
    expect(result.stopReason).toBe(limited?null:'CONTEXT_WINDOW_EXCEEDED');
    expect(f.results.map(r=>r.message.content[0]!.text)).toEqual([limited?'too_large':'A'.repeat(150*1024),'B'.repeat(150*1024)]);
    expect(mock.requests).toHaveLength(limited?2:1);
  }
});
it('accounts for escaped summary history before the next turn',async()=>{
  const mock=script(call('A_demo_p'),text());
  const f=fixture();
  const provider={id:'demo/p',tools:()=>[{...tool('A'),compact:()=>({text:'too_large'}),execute:()=>({text:'"'.repeat(100*1024)})}]};
  await run({...f.task,definition:{...use,instructions:[],context:{maxContextTokens:65536,maxOutputTokens:8192}},
    providers:[provider],model:{...mock.model,contextWindow:90000,maxTokens:8192}},f.observer);
  expect(f.results[0]!.message.content[0]!.text).toBe('too_large');
});
