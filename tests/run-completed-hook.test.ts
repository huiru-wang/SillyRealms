import {join} from 'node:path';
import {rmdir,writeFile} from 'node:fs/promises';
import {it,expect,onTestFinished,vi} from 'vitest';
import {modelServer,response} from './fixtures/model-server.js';
import {service,stream} from './fixtures/server.js';
import {installZip,storyPack,storyId,mounted,pack,manifest,script,completedPack,quest,peer} from './fixtures/plugins/index.js';
import {input,observer} from './fixtures/session-sources.js';

async function setup(){
  const env=await mounted();
  Object.assign(env.definition,{providers:[quest,peer],tools:[],instructions:[]});
  onTestFinished(()=>env.runtime.close());
  return env;
}
const notify=`
  const group={scope:'completed',scopeId:input.sessionId}
  const addr={...group,key:input.runId}
  const row=await ctx.pluginData.set({...addr,value:input.userText})
  if((await ctx.pluginData.get(addr)).value!==input.userText||row.version!==1)throw Error()
  if(ctx.history||input.mode!=='run'||input.executionId!==input.runId||ctx.sessionId!==input.sessionId)throw Error();
  const saved=await ctx.runData.set({key:'x',value:[input.userText,input.assistantText],version:0});
  for(const bad of [{event:'x',provider:'platform',data:{}},{event:'x',sessionId:'other',data:{}},{event:'a/b',data:{}}]){
    let rejected=false;
    try{await ctx.events.emit(bad)}catch{rejected=true}
    if(!rejected)throw Error();
  }
  await ctx.events.emit({event:'run.completed',data:{version:saved.version}});
`;
it('dispatches only selected completed sources once, independently of clients and ordinary broadcasts',async()=>{
  const {open,plugins,events,notices,target,thread,requests}=await setup();
  await plugins.install(await completedPack(quest,notify));
  await plugins.install(await completedPack(peer,notify+"throw Error('after commit')"));
  const rt=open();
  await rt.execute(input);
  await rt.run({...input,providers:[]},observer);
  const a=await rt.run({...input,providers:[quest]},observer);
  const b=await rt.run({input:'second'},observer);
  expect(thread.active(target)).toBeNull();
  await expect.poll(()=>notices.length).toBe(3);
  expect(notices.filter(n=>n.data.runId===a.runId).map(n=>n.provider)).toEqual([quest]);
  expect(notices.filter(n=>n.data.runId===b.runId).map(n=>n.provider).sort()).toEqual([peer,quest]);
  for(const id of [quest,peer]){
    expect(await plugins.data(id).get({scope:'completed',scopeId:'s',key:b.runId})).toMatchObject({version:1,value:'second'});
    expect(thread.runData(target,b.runId,'plugin/'+id).get('x')).toMatchObject({value:['second','output'],version:1});
  }
  expect(notices.every(n=>n.data.sessionId==='s'&&n.event==='run.completed')).toBe(true);
  expect(events.filter(e=>e.name==='run.completed')).toHaveLength(3);
  expect(requests).toHaveLength(4);
});
it('schedules native callbacks after public delivery failure and expires all handles on return',async()=>{
  const {open,runtime,services,notices}=await setup();
  const order:string[]=[];
  let late!:()=>Promise<void>,write!:()=>void;
  services.publish=name=>{if(name==='run.completed'){order.push('publish');throw Error();}};
  for(const id of [quest,peer]){
    runtime.register(id,{source:{id,title:id,available:()=>true,tools:[],runDataNamespace:id,
      bind:()=>({hooks:{'run.completed'(_,ctx){
        order.push(id);
        if(id===quest)throw Error('sync');
        late=()=>ctx.events.emit({event:'late',data:{}});
        write=()=>ctx.runData.set('late',1);
      }}})}});
  }
  expect((await open().run(input,observer)).status).toBe('completed');
  expect(order).toEqual(['publish']);
  await expect.poll(()=>order).toEqual(['publish',peer,quest]);
  await expect(late()).rejects.toThrow('HOOK_EXPIRED');
  expect(write).toThrow();
  expect(notices).toEqual([]);
});
it('never schedules failed model runs and retains completed work across disable',async()=>{
  const {open,plugins,services,events,notices,thread,target}=await setup();
  await plugins.install(await completedPack(quest,notify));
  const bind=services.bindText;
  services.bindText=async(...args)=>({...await bind(...args),async request(){throw Error('MODEL_FAILED');}});
  const stopped=await open().run(input,observer);
  expect(stopped.status).toBe('stopped');
  services.bindText=bind;
  const next=await open().run(input,observer);
  await plugins.enabled(quest,false);
  expect(events.filter(e=>e.name==='run.completed')).toHaveLength(1);
  await expect.poll(()=>notices.map(n=>n.data.runId)).toEqual([next.runId]);
  expect(thread.runData(target,stopped.runId,'plugin/'+quest).get('x')).toBeNull();
  expect(thread.runData(target,next.runId,'plugin/'+quest).get('x')).toMatchObject({version:1});
});

it('schedules a handler for a tool-only selection and does not rerun a stopped or truncated turn',async()=>{
  const {open,plugins,definition,services,notices,runtime,thread,target}=await setup();
  const runtimeInfo={...manifest.runtime,hooks:['run.completed','Stop']};
  await plugins.install(await pack({...manifest,runtime:runtimeInfo},script.replace('hooks:{Stop(', 'hooks:{async "run.completed"(input,ctx){'+notify+'},Stop(')));
  Object.assign(definition,{providers:[],tools:[{provider:manifest.id,name:'note'}]});
  const tool=await open().run(input,observer);
  expect(tool.status).toBe('completed');
  definition.providers=[manifest.id];
  const bind=services.bindText;
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(req){
      const response=await model.request(req);
      response.message.stopReason='length';
      return response;
    }};
  };
  const short=await open().run(input,observer);
  expect(short.stopReason).toBe('length');
  services.bindText=bind;
  const stopped=await open().run(input,{accepted({runId}){void open().stop('main',runId);}});
  expect(stopped.status).toBe('stopped');
  const last=await open().run(input,observer);
  await expect.poll(()=>notices.map(n=>n.data.runId)).toEqual([tool.runId,last.runId]);
  await runtime.close();
  for(const r of [short,stopped])expect(thread.runData(target,r.runId,'plugin/'+manifest.id).get('x')).toBeNull();
});

it('dispatches once across two pages and repeated page entry',async()=>{
  const model=await modelServer('ok','ok');
  const {setup,call,request}=await service(model.url,false);
  const {session,runs}=await setup();
  await installZip(call,await storyPack(notify));
  const pages=await Promise.all([1,2].map(async()=>stream(await request(session+'/events'))));
  const run=await call(runs,'POST',{input:'first',agentId:storyId});
  for(const page of pages){
    let notice;
    do{notice=await page.until('session.event');}while(notice.provider!==quest);
    expect(notice).toMatchObject({event:'run.completed',data:{runId:run.runId,payload:{version:1}}});
    await page.cancel();
  }
  const next=stream(await request(session+'/events'));
  const b=await call(runs,'POST',{input:'second',agentId:storyId});
  let notice;
  do{notice=await next.until('session.event');}while(notice.provider!==quest);
  expect(notice.data).toMatchObject({runId:b.runId});
  expect(model.requests).toHaveLength(2);
  await next.cancel();
});
it('keeps committed data if the plugin notification fails',async()=>{
  const {plugins,open,services,thread,target}=await setup();
  let count=0;
  services.publishProvider=()=>{count++;throw Error('SIMULATED_FAILURE');};
  await plugins.install(await completedPack(quest,notify));
  const a=await open().run(input,observer);
  await expect.poll(()=>count).toBe(1);
  expect(thread.runData(target,a.runId,'plugin/'+quest).get('x')).toMatchObject({version:1});
});
it('limits concurrent callbacks per instance, permits peers, and awaits cleanup on removal',async()=>{
  const {runtime,open}=await setup();
  let started=0,cleaned=0,peerRuns=0;
  const off=runtime.register(quest,{source:{id:quest,title:quest,runDataNamespace:quest,tools:[],available:()=>true,
    bind:()=>({hooks:{async 'run.completed'(_,ctx){
      started++;
      await new Promise<void>(resolve=>ctx.signal.addEventListener('abort',()=>resolve(),{once:true}));
      await new Promise<void>(resolve=>setImmediate(resolve));
      cleaned++;
    }}})}});
  runtime.register(peer,{source:{id:peer,title:peer,runDataNamespace:peer,tools:[],available:()=>true,
    bind:()=>({hooks:{'run.completed'(){peerRuns++;}}})}});
  for(let i=0;i<17;i++)await open().run({...input,providers:i<16?[quest]:[quest,peer]},observer);
  await expect.poll(()=>peerRuns).toBe(1);
  expect(started).toBe(16);
  const drained=off();
  expect(cleaned).toBe(0);
  await runtime.close();
  await drained;
  expect(cleaned).toBe(16);
});
it('rejects reads, writes and emissions after tail removal while the callback remains active',async()=>{
  const {runtime,open,target,thread,notices}=await setup();
  let resume!:()=>void;
  const gate=new Promise<void>(resolve=>{resume=resolve;});
  const results:string[]=[];
  runtime.register(quest,{source:{id:quest,title:quest,runDataNamespace:quest,tools:[],available:()=>true,
    bind:()=>({hooks:{async 'run.completed'(_,ctx){
      results.push('start');
      await gate;
      for(const work of [()=>ctx.runData.get('x'),()=>ctx.runData.page({key:'x'}),()=>ctx.runData.set('x',1),
        ()=>ctx.events.emit({event:'late',data:{}})]){
        try{await work();}catch(error){results.push((error as Error).message);}
      }
    }}})}});
  await open().run(input,observer);
  await expect.poll(()=>results).toEqual(['start']);
  thread.deleteTail(target);
  resume();
  await expect.poll(()=>results).toEqual(['start',...Array(4).fill('RUN_DELETED')]);
  expect(notices).toEqual([]);
});

const analyze=`
  const {complete}=ctx.agent;
  try{await complete({instruction:' ',model:'other'})}catch{}
  const [first,second]=await Promise.allSettled([complete({instruction:'inspect '+input.userText}),complete({instruction:'again'})]);
  if(first.status!=='fulfilled'||second.status!=='rejected'||first.value.finishReason!=='stop')throw Error('bad limits');
  const saved=await ctx.runData.set({key:'x',value:first.value.text,version:0});
  await ctx.events.emit({event:'analyzed',data:{version:saved.version,tokens:first.value.usage.totalTokens}});
`;
it('reuses only the final narrative input, each selected source has a separate single call and linked trace',async()=>{
  const model=await modelServer('ok','ok','ok');
  const {call,setup,request}=await service(model.url,false);
  const {session,runs}=await setup();
  await installZip(call,await completedPack(peer,analyze.replace('inspect ','peer ')));
  await installZip(call,await storyPack(analyze,[quest,peer]));
  const watches=await Promise.all([1,2].map(async()=>stream(await request(session+'/events'))));
  onTestFinished(async()=>{await Promise.all(watches.map(w=>w.cancel()));});
  const result=await call(runs,'POST',{input:'go',agentId:storyId},{'X-SR-Trace':'1'});
  const base=session+'/traces',path=base+'/'+result.runId;
  await expect.poll(async()=>(await call(base)).items.filter((x:{pendingNodes:number})=>!x.pendingNodes).length).toBe(3);
  const timeline=await call(path);
  expect(result.usage.totalTokens).toBe(12);
  expect(timeline.execution).toMatchObject({pendingNodes:0,status:'completed',usage:result.usage});
  const hook=timeline.items.find((n:{meta:{name:string}})=>n.meta.name==='run.completed');
  const handlers=await call(path+'/nodes/'+hook.nodeId);
  expect(handlers.children).toHaveLength(2);
  for(const child of handlers.children){
    const ref=child.meta.childExecutionId;
    expect(ref).toBeTruthy();
    const sub=await call(base+'/'+ref);
    expect(sub.execution).toMatchObject({mode:'complete',status:'completed',threadId:'main',parentRunId:result.runId,
      parentNodeId:child.nodeId,usage:{totalTokens:12},source:{id:'plugin:'+child.meta.participant.id}});
    const payload=async(part:string)=>JSON.parse((await call(path+'/nodes/'+child.nodeId+'/payload?part='+part)).content);
    expect(await payload('processing')).toMatchObject({calls:1,writes:[{version:1,result:'committed'}]});
    expect(JSON.stringify(await payload('processing'))).toContain('AGENT_CALL_LIMIT_EXCEEDED');
    expect(JSON.stringify(await payload('processing'))).not.toContain('Okay');
    expect(await payload('events')).toMatchObject({runId:result.runId,attempts:[{event:'analyzed',result:'accepted'}]});
    const node=sub.items.find((n:{kind:string})=>n.kind==='model');
    const raw=await call(base+'/'+ref+'/nodes/'+node.nodeId+'/payload?part=request');
    expect(raw.content).not.toContain('sensitive-value');
    expect(JSON.parse(raw.content)).toEqual(model.requests.find(q=>q.payload.messages.at(-1)?.content===(child.meta.participant.id===quest?'inspect go':'peer go'))!.payload);
  }
  expect(model.requests).toHaveLength(3);
  const [first,...others]=model.requests;
  expect(JSON.stringify(first!.payload)).toContain('temporary hint');
  for(const {payload} of others){
    expect(payload.messages.slice(0,-2)).toEqual(first!.payload.messages);
    expect(payload.messages.at(-2)).toMatchObject({role:'assistant',content:'Okay'});
    expect(payload.tools).toEqual(first!.payload.tools);
  }
  expect((await call(runs+'/'+result.runId)).messages).toHaveLength(2);
  for(const watch of watches){
    const sources=[];
    while(sources.length<2){
      const notice=await watch.until('session.event');
      if(notice.event==='analyzed')sources.push(notice.provider);
      if(notice.event==='run.completed')expect(notice.data).not.toHaveProperty('userText');
    }
    expect(sources.sort()).toEqual([peer,quest]);
  }
},20000);

it('lets the next run finish while a QuickJS analysis outlives 10 seconds and the original connection',async()=>{
  const gate=response('late');
  const model=await modelServer('ok',gate,'ok','ok');
  const {call,setup,request}=await service(model.url,false);
  const {session,runs}=await setup();
  await installZip(call,await storyPack(analyze));
  const post=(input:string)=>call(runs,'POST',{agentId:storyId,input},{'X-SR-Trace':'1'});
  const page=stream(await request(session+'/events'));
  const a=await post('first');
  await gate.received;
  await page.cancel();
  const base=session+'/traces/'+a.runId;
  await expect.poll(async()=>(await call(base)).execution.pendingNodes).toBe(2);
  const before=(await call(base)).execution;
  expect(before.status).toBe('completed');
  expect((await call(runs)).activeRunId).toBeNull();
  const reconnected=stream(await request(session+'/events'));
  onTestFinished(()=>reconnected.cancel());
  const next=async()=>{
    for(;;){
      const n=await reconnected.until('session.event');
      if(n.event==='analyzed')return n.data;
    }
  };
  const b=await post('second');
  expect(await next()).toMatchObject({runId:b.runId,threadId:'main',payload:{version:1,tokens:12}});
  await new Promise(resolve=>setTimeout(resolve,10100));
  gate.release();
  expect(await next()).toMatchObject({runId:a.runId,threadId:'main',payload:{version:1,tokens:12}});
  await expect.poll(async()=>(await call(base)).execution.pendingNodes).toBe(0);
  expect((await call(base)).execution).toMatchObject({endedAt:before.endedAt,usage:before.usage});
  expect(model.requests).toHaveLength(4);
},30000);

it.each(['failed','tool','length','budget','empty'] as const)('does not retry %s analysis or execute tools',async reason=>{
  const {open,plugins,services,requests,notices,thread,target}=await setup();
  const bind=services.bindText;
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(req){
      const result=await model.request(req);
      if(requests.length===1)return result;
      if(reason==='failed')throw Error('MODEL_FAILED');
      if(reason==='empty')return {...result,message:{...result.message,content:[]}};
      return {...result,message:{...result.message,stopReason:reason==='length'?'length' as const:'toolUse' as const}};
    }};
  };
  await plugins.install(await completedPack(quest,`
    const errors=[];
    for(const instruction of [${reason==='budget'?"'x'.repeat(380000)":"'inspect'"},'retry']){
      try{await ctx.agent.complete({instruction})}catch{errors.push(1)}
    }
    await ctx.events.emit({event:'done',data:{count:errors.length}});
  `));
  const run=await open().run(input,observer);
  await expect.poll(()=>notices.length).toBe(1);
  expect(notices[0]!.data.payload).toEqual({count:2});
  expect(requests).toHaveLength(reason==='budget'?1:2);
  if(reason!=='budget')expect(requests[1]).toMatchObject({phase:'direct',maxRetries:0,options:requests[0]!.options});
  expect(thread.showRun(target,run.runId).messages).toHaveLength(2);
});
it('rejects data deletion across disabled, replaced and removed instances while an old completion is still writing',async()=>{
  const {open,plugins,services,runtime,thread,target}=await setup();
  const bind=services.bindText;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let active:AbortSignal|undefined;
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(req){
      if(req.phase==='direct'){
        active=req.signal;
        await gate;
      }
      return model.request(req);
    }};
  };
  const addr={scope:'retained',scopeId:'',key:'done'};
  const original=await plugins.install(await completedPack(quest,analyze+
    'await ctx.pluginData.set({...'+JSON.stringify(addr)+',value:input.userText});'));
  const run=await open().run(input,observer);
  try{
    await expect.poll(()=>!!active).toBe(true);
    await expect(plugins.uninstall(quest,original.installationRevision!,true)).rejects.toThrow('PLUGIN_IN_USE');
    await plugins.enabled(quest,false);
    await expect(plugins.uninstall(quest,original.installationRevision!,true)).rejects.toThrow('PLUGIN_IN_USE');
    const replacement=await plugins.install(await completedPack(quest,'',undefined,'1.0.1'));
    await expect(plugins.uninstall(quest,replacement.installationRevision!,true)).rejects.toThrow('PLUGIN_IN_USE');
    await plugins.uninstall(quest,replacement.installationRevision!,false);
    expect(runtime.hasExtension(quest)).toBe(false);
    expect(active!.aborted).toBe(false);
  }finally{release();}
  await expect.poll(()=>runtime.extensionInUse(quest)).toBe(false);
  const rows=thread.runData(target,run.runId,'plugin/'+quest);
  expect(rows.get('x')?.value).toBe('output');
  const preview=await plugins.inspect(()=>completedPack(quest,''),new AbortController().signal);
  expect(preview.retainedData).toBe(true);
  const next=await plugins.confirm(preview.installId,new AbortController().signal);
  expect(await plugins.data(quest).get(addr)).toMatchObject({value:input.input});
  await plugins.uninstall(quest,next.installationRevision!,true);
  expect(rows.get('x')?.value).toBe('output');
});
it.each(['delete','replace','close','conflict'] as const)('protects original writes during %s',async action=>{
  const {open,plugins,services,runtime,notices,thread,target}=await setup();
  const bind=services.bindText;
  let calls=0;
  let arrived!:(value:AbortSignal)=>void,release!:()=>void;
  const started=new Promise<AbortSignal>(resolve=>{arrived=resolve;});
  const gate=new Promise<void>(resolve=>{release=resolve;});
  onTestFinished(()=>release());
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(req){
      if(++calls===2){
        arrived(req.signal);
        await gate;
      }
      return model.request(req);
    }};
  };
  await plugins.install(await completedPack(quest,analyze));
  const run=await open().run(input,observer);
  const signal=await started;
  const rows=thread.runData(target,run.runId,'plugin/'+quest);
  if(action==='delete')thread.deleteTail(target);
  if(action==='replace')await plugins.install(await completedPack(quest,'',undefined,'1.0.1'));
  if(action==='close')await runtime.close();
  if(action==='conflict')rows.set('x','player');
  if(action==='close'||action==='replace')expect(signal.aborted).toBe(action==='close');
  release();
  await expect.poll(()=>signal.aborted).toBe(true);
  if(action==='replace'){expect(notices).toHaveLength(1);expect(rows.get('x')?.value).toBe('output');return;}
  expect(notices).toEqual([]);
  if(action==='delete')expect(()=>rows.get('x')).toThrow();
  else expect(rows.get('x')?.value).toBe(action==='conflict'?'player':undefined);
});

it.each(['disabled','broken'] as const)('preserves the continuation and tool declarations with trace %s',async trace=>{
  const model=await modelServer('note','ok','ok');
  const {setup,options,call,request}=await service(model.url,false);
  const {session,runs}=await setup();
  if(trace==='broken'){
    const dir=join(options.dataRoot,'.runtime','observation');
    await rmdir(dir);await writeFile(dir,'unavailable');
  }
  const runtime={...manifest.runtime,hooks:['run.completed','Stop']};
  await installZip(call,await pack({...manifest,runtime},script.replace('hooks:{Stop(', 'hooks:{async "run.completed"(input,ctx){'+analyze+'},Stop(')));
  const watch=stream(await request(session+'/events'));
  onTestFinished(()=>watch.cancel());
  const run=await call(runs,'POST',{input:'go',agentId:'plugin:demo/test#story'},trace==='broken'?{'X-SR-Trace':'1'}:{});
  expect(run.status).toBe('completed');
  let event;
  do{event=await watch.until('session.event');}while(event.event!=='analyzed');
  expect(event.data).toMatchObject({runId:run.runId,payload:{tokens:12,version:1}});
  expect(model.requests).toHaveLength(3);
  const [,last,analysis]=model.requests;
  expect(last!.payload.messages.at(-1)?.role).toBe('tool');
  expect(analysis!.payload.messages.slice(0,-2)).toEqual(last!.payload.messages);
  expect(analysis!.payload.tools).toEqual(last!.payload.tools);
  expect(analysis!.payload.tools).toHaveLength(1);
  expect(run.usage.totalTokens).toBe(24);
},15000);

it('uses the summarized narrative prompt, excluding the compaction request itself',async()=>{
  const {plugins,open,definition,thread,target,requests,notices}=await setup();
  definition.context.maxContextTokens=900;
  thread.seed(target,{agentId:'story',content:'x'.repeat(3400)});
  await plugins.install(await completedPack(quest,analyze));
  await open().run(input,observer);
  await expect.poll(()=>notices.length).toBe(1);
  expect(requests.map(r=>r.phase)).toEqual(['compaction','initial','direct']);
  expect(requests[2]!.messages.slice(0,-2)).toEqual(requests[1]!.messages);
  expect(JSON.stringify(requests[2]!.messages)).toContain('Previous summary:');
  expect(JSON.stringify(requests[2]!.messages)).not.toContain('Merge the previous summary');
});

it('keeps the original serialization when a direct analysis follows merged system messages',async()=>{
  const model=await modelServer('ok','ok');
  const {setup,call,request}=await service(model.url,false);
  const {runs,session}=await setup();
  await installZip(call,await storyPack(analyze,[quest],['first','second']));
  const watch=stream(await request(session+'/events'));
  onTestFinished(()=>watch.cancel());
  const run=await call(runs,'POST',{input:'go',agentId:storyId});
  expect(run.status).toBe('completed');
  let event;
  do{event=await watch.until('session.event');}while(event.event!=='analyzed');
  expect(model.requests[1]!.payload.messages.slice(0,-2)).toEqual(model.requests[0]!.payload.messages);
  expect(model.requests[0]!.payload.messages[0]!.content).toContain('second');
},12000);

it('never runs a completion handler on settlement rollback or recovery',async()=>{
  const {plugins,open,sessions,thread,target,notices}=await setup();
  await plugins.install(await completedPack(quest,notify));
  const touch=sessions.touch;
  sessions.touch=()=>{throw Error('SETTLE_FAILED');};
  await expect(open().run(input,observer)).rejects.toThrow('SETTLE_FAILED');
  const failed=thread.active(target)!.runId;
  sessions.touch=touch;
  expect(thread.host.recover()).toHaveLength(1);
  const success=await open().run(input,observer);
  await expect.poll(()=>notices.map(n=>n.data.runId)).toEqual([success.runId]);
  expect(thread.runData(target,failed,'plugin/'+quest).get('x')).toBeNull();
});
it('reports committed versions, a conflict and a rejected notice separately without private field values',async()=>{
  const model=await modelServer('ok');
  const {setup,call}=await service(model.url,false);
  const {session,runs}=await setup();
  await installZip(call,await storyPack(`
    await ctx.runData.set({key:'v',version:0,value:'private value'});
    try{await ctx.runData.set({key:'v',version:0,value:'late value'})}catch{}
    await ctx.events.emit({event:'invalid/name',data:{secret:'private notice'}});
  `));
  const result=await call(runs,'POST',{input:'go',agentId:storyId},{'X-SR-Trace':'1'});
  const base=session+'/traces';
  await expect.poll(async()=>(await call(base)).items[0]?.pendingNodes).toBe(0);
  const path=base+'/'+result.runId;
  const timeline=await call(path);
  expect(timeline.execution.status).toBe('completed');
  const hook=timeline.items.find((n:{meta:{name:string}})=>n.meta.name==='run.completed');
  const [child]=(await call(path+'/nodes/'+hook.nodeId)).children;
  const body=async(part:string)=>(await call(path+'/nodes/'+child.nodeId+'/payload?part='+part)).content;
  const processing=await body('processing'),events=await body('events');
  expect(JSON.parse(processing)).toMatchObject({calls:0,writes:[{result:'committed',version:1},{result:'VERSION_CONFLICT'}]});
  expect(JSON.parse(events)).toMatchObject({attempts:[{result:'INVALID_EVENT_NAME'}]});
  expect(processing+events).not.toMatch(/private value|late value|private notice/);
});

it('expires individual completed workers at 60s and cancels only the associated model call',async()=>{
  const {plugins,open,services,notices,thread,target}=await setup();
  const bind=services.bindText;
  let pending:AbortSignal|undefined,extra=0;
  services.bindText=async(...args)=>{
    const model=await bind(...args);
    return {...model,async request(req){
      if(req.phase==='direct'){
        extra++;
        pending=req.signal;
        await new Promise<void>(resolve=>req.signal.addEventListener('abort',()=>resolve(),{once:true}));
      }
      return model.request(req);
    }};
  };
  for(const id of [quest,peer])await plugins.install(await completedPack(id,`
    if(input.userText==='wait'){
      await ctx.runData.set({key:'saved',value:1,version:0});
      ${id===quest?"try{await ctx.agent.complete({instruction:'inspect'})}catch{}":"await new Promise(()=>{})"}
      await ctx.runData.set({key:'late',value:1,version:0});
    }
    await ctx.events.emit({event:'done',data:{}});
  `));
  const errors=vi.spyOn(console,'error');
  onTestFinished(()=>errors.mockRestore());
  const started=Date.now();
  const first=await open().run({input:'wait'},observer);
  expect(first.status).toBe('completed');
  await expect.poll(()=>pending!==undefined).toBe(true);
  const next=await open().run({input:'next'},observer);
  await expect.poll(()=>notices.length).toBe(2);
  expect(notices.every(n=>n.data.runId===next.runId)).toBe(true);
  expect(pending!.aborted).toBe(false);
  await expect.poll(()=>errors.mock.calls.filter(([e])=>e?.code==='HOOK_TIMEOUT').map(([e])=>e.id).sort(),
    {timeout:67000,interval:200}).toEqual([peer,quest]);
  expect(Date.now()-started).toBeGreaterThanOrEqual(59950);
  expect(pending!.aborted).toBe(true);
  expect(extra).toBe(1);
  for(const id of [peer,quest]){
    const data=thread.runData(target,first.runId,'plugin/'+id);
    expect(data.get('saved')?.value).toBe(1);
    expect(data.get('late')).toBeNull();
  }
  const last=await open().run({input:'after'},observer);
  await expect.poll(()=>notices.filter(n=>n.data.runId===last.runId).length).toBe(2);
  expect(notices).toHaveLength(4);
},80000);
