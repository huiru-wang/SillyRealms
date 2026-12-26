import {it,expect} from 'vitest';
import {createSessionRuntime,parseManifest} from '@sillyrealms/server/testing';
import {installZip,mismatchedPack,completedPack,quest,peer,mounted,pack,manifest,script,id} from './fixtures/plugins/index.js';
import {service,sse,stream} from './fixtures/server.js';
import {modelServer} from './fixtures/model-server.js';
import {observer,input} from './fixtures/session-sources.js';
import {standard} from './fixtures/model-credentials.js';

const addr={scope:'notes',scopeId:'s',key:'k'};
it('installs and executes a single-provider package through QuickJS on an existing non-world target',async()=>{
  const {plugins,open,script:steps,requests,thread,target,presets}=await mounted();
  const installed=await plugins.install(await pack());
  expect(installed.enabled).toBe(true);
  expect(plugins.list()[0]?.manifest?.runtime?.hooks).toEqual(['Stop']);
  expect(plugins.setting(id).items).toHaveLength(2);
  expect(presets.resolve('plugin:demo/test#story').tools).toEqual([{provider:id,name:'note'}]);
  const rt=open();
  const {ui}=await rt.prepare();
  expect(ui[id]).toMatchObject({kind:'plugin',name:'Demo',slots:[{component:'Demo'}]});
  const sources=await rt.components(id,ui[id]!.components);
  expect(Object.keys(sources[0]!.files)).toEqual(['components/Scene.tsx','components/Widget.tsx']);
  steps.push('note_demo_test');
  const result=await rt.run(input,observer);
  expect(result.stopReason).toBeNull();
  expect(requests[0]!.tools.map(t=>t.name)).toEqual(['note_demo_test']);
  expect(requests[0]!.messages[0]?.content).toBe('test-0');
  expect(requests[0]!.messages.at(-2)?.content).toBe('data-test');
  const rows=thread.history(target).reader.page({view:'full'}).items;
  expect(rows[0]).toMatchObject({role:'Demo',type:'context',ext_data:{reason:'example'},payload:{message:{role:'user'}}});
  expect(rows[3]?.payload).toMatchObject({references:[{source:id,ref_id:'item'}]});
  expect(await plugins.data(id).get(addr)).toMatchObject({version:1,value:'test'});
  steps.push('note_demo_test');
  await rt.execute(input);
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain('readonly-1');
  expect(thread.tip(target)?.seq).toBe(5);
},20000);
it('keeps committed private writes on errors and rejects tool references claiming other owners',async()=>{
  const {plugins,open,script:steps}=await mounted();
  await plugins.install(await pack());
  for(const value of ['fail','fake','delete']){
    steps.push('note_demo_test');
    const result=await open().run({input:value},observer);
    expect(result.status).toBe(value==='delete'?'completed':'stopped');
    expect((await plugins.data(id).get(addr))?.value).toBe(value==='delete'?undefined:value);
  }
},20000);
it('retains a disabled update and reloads on restart with new identity',async()=>{
  const {plugins,runtime,presets,attach,services,open,definition}=await mounted();
  const v1=await plugins.install(await pack());
  const prior=plugins.data(id);
  await prior.set({...addr,value:1});
  await plugins.enabled(id,false);
  expect(()=>prior.get(addr)).toThrow('PLUGIN_INACTIVE');
  expect(presets.details('plugin:demo/test#story')).toMatchObject({source:id,editable:true});
  expect(plugins.extensions()[0]?.enabled).toBe(false);
  definition.instructions=[];
  expect((await open().prepare()).ui).toEqual({});
  expect((await open().run(input,observer)).status).toBe('completed');
  await plugins.install(await pack({...manifest,version:'1.0.1'}));
  expect(plugins.list()[0]).toMatchObject({enabled:false,version:'1.0.1'});
  expect(runtime.hasExtension(id)).toBe(false);
  await plugins.close();
  const reboot=createSessionRuntime(services);
  const next=attach(reboot);
  try{
    await next.start();
    expect(next.list()[0]?.enabled).toBe(false);
    const enabled=await next.enabled(id,true);
    expect(enabled.instanceId).not.toBe(v1.instanceId);
    expect(await next.data(id).get(addr)).toMatchObject({value:1});
    expect(reboot.hasExtension(id)).toBe(true);
  }finally{await next.close();}
},20000);
it('rejects ambiguous declarations, prior protocol, spoofed paths and inconsistent implementations',async()=>{
  const {plugins}=await mounted();
  const {runtime}=manifest;
  for(const extra of [{source:'builtin'},{official:true},{ui:{}},{specVersion:5},{specVersion:7},{settings:'sr-asset://components/A.tsx'},{settings:'/tmp/a.tsx'},
    {settings:'components/../runtime/x.tsx'},{agent:[manifest.agent]},{agents:[]},{agent:{...manifest.agent,visibility:'public'}},
    {runtime:{...runtime,entry:'host'}},{runtime:{...runtime,path:'agents/run.js'}},
    {runtime:{...runtime,provider:{scope:'main'}}},{runtime:{...runtime,hooks:['Stop','Stop']}},{runtime:{...runtime,hooks:['RunCompleted']}}])
    expect(()=>parseManifest({...manifest,...extra})).toThrow();
  await expect(plugins.install(await pack({...manifest,settings:'components/Missing.tsx'}))).rejects.toThrow();
  await plugins.install(await pack());
  const first=plugins.list()[0]!.instanceId;
  for(const code of [script.replace('Stop(input','Interrupt(input'),script.replace('other()','different()'),script.replace('Stop(input','Extra(){},Stop(input')]){
    await expect(plugins.install(await pack(manifest,code))).rejects.toThrow();
    expect(plugins.list()[0]!.instanceId).toBe(first);
  }
},20000);
it('rejects legacy hooks and invalid static packages before replacing the active instance',async()=>{
  const {plugins,open}=await mounted();
  const minimal={id,specVersion:"0.1",name:'Demo',version:'1.0.0',settings:manifest.settings};
  const current=await plugins.install(await pack({...minimal,ui:manifest.ui},'invalid unused script'));
  expect(plugins.setting(id).entry).toBe('Setting');
  await expect(plugins.install(await pack({...minimal,runtime:{entry:'quickjs',path:'runtime/main.js'}},'({provider:{ui(){return {}}}})'))).rejects.toThrow();
  await expect(plugins.install(await pack({...minimal,ui:{...manifest.ui,components:[{id:'Demo',path:'runtime/main.js'}]}}))).rejects.toThrow();
  expect(plugins.list()[0]!.instanceId).toBe(current.instanceId);
  expect((await open().prepare()).ui[id]?.slots[0]?.component).toBe('Demo');
  await plugins.install(await pack(minimal,'invalid unused source'));
  expect(plugins.setting(id).items).toHaveLength(2);
  expect((await open().prepare()).runtimeConfig.ui.components).toEqual([]);
},20000);

it('passes long public configuration, input and output without leaking private data or coupling it to a save',async()=>{
  const {plugins,runtime,sessions,thread,id:modelId}=await mounted();
  const large='长'.repeat(24000);
  const target={sessionId:'long',threadId:'main'};
  sessions.create({id:target.sessionId,runtimeConfig:{agentId:'story',apiModelConfigId:modelId,provider:{other:{public:large}}}});
  thread.create(target);
  await plugins.install(await pack());
  await plugins.data(id).set({...addr,value:large});
  const rt=runtime.getSessionRuntime('long');
  expect((await rt.prepare()).ui[id]).toMatchObject({kind:'plugin'});
  const outcome=await rt.run({input:large},observer);
  expect(outcome.status).toBe('completed');
  expect(thread.history(target).reader.page({view:'full'}).items[0]?.payload).toMatchObject({message:{content:'data-'+large}});
  sessions.remove('long');
  expect((await plugins.data(id).get(addr))?.value).toBe(large);
},20000);
it('isolates damaged installed files, allows explicit retry, and leaves a separate package active',async()=>{
  const {plugins,deps}=await mounted();
  const {writeFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  await plugins.install(await pack());
  const second={specVersion:"0.1",id:'demo/settings',name:'Settings',version:'1.0.0',settings:'components/Setting.tsx'};
  await plugins.install(await pack(second));
  const file=join(deps.root,'plugins',id,manifest.version,manifest.runtime.path);
  await writeFile(file,'not valid()');
  expect((await plugins.retry(id)).error).toBe('PLUGIN_LOAD_FAILED');
  expect(plugins.setting(second.id).items).toHaveLength(2);
  await writeFile(file,script);
  expect((await plugins.retry(id)).instanceId).toBeTruthy();
});

it('quarantines a corrupt installed manifest without forgetting the previous switches',async()=>{
  const {plugins,deps,open,runtime}=await mounted();
  const {writeFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const ui={...manifest.ui,slots:[...manifest.ui.slots,{...manifest.ui.slots[0],id:'other'}]};
  const meta={...manifest,ui};
  await plugins.install(await pack(meta));
  await open().prepare();
  runtime.patch('s',{ui:{op:'component.enabled',target:{providerId:id,id:'demo'},enabled:false}});
  const saved=open().target.runtimeConfig.ui;
  const file=join(deps.root,'plugins',id,manifest.version,'manifest.json');
  await writeFile(file,JSON.stringify({...meta,ui:{...ui,messageRules:[{pattern:'['}]}}));
  expect((await plugins.retry(id)).error).toBe('PLUGIN_LOAD_FAILED');
  const view=await open().prepare();
  expect(view.uiErrors).toEqual([{providerId:id,kind:'source',code:'UI_SOURCE_FAILED'}]);
  expect(view.ui).toEqual({});
  expect(view.runtimeConfig.ui).toEqual(saved);
  await writeFile(file,JSON.stringify(meta));
  await plugins.retry(id);
  expect((await open().prepare()).runtimeConfig.ui).toEqual(saved);
},20000);

it('binds a hooks-only QuickJS plugin to the accepted target and keeps extension notices off the request stream',async()=>{
  const model=await modelServer('hold','ok','ok');
  const {setup,call,request}=await service(model.url);
  const {session,sessionId,runs}=await setup();
  const meta={specVersion:"0.1",id:'demo/quest',version:'1.0.0',name:'Quest',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['UserPromptSubmit','RunAccepted','PreModelRequest','Stop']}};
  const code=`({hooks:{
    async UserPromptSubmit(input,{events}){
      await events.emit({event:'before.accept',data:{}})
    },
    async RunAccepted(input,ctx){
      const good={event:'state.changed',data:{version:2}}
      for(const bad of [{...good,provider:'platform'},{...good,sessionId:'other'},{...good,threadId:'side'},
          {...good,runId:'other'},{...good,event:'a/b'},{...good,event:'a..b'},{...good,event:'bad\\n'},
          {...good,data:null},{...good,data:[]},{...good,data:{n:NaN}},{...good,data:{x:undefined}}]){
        let failed=false
        try{await ctx.events.emit(bad)}catch{failed=true}
        if(!failed)throw Error('accepted malformed event')
      }
      await ctx.events.emit(good)
      await ctx.events.emit({event:'run.delta',data:{runId:'other',provider:'platform',sessionId:'other'}})
    },
    async PreModelRequest(input,ctx){
      await ctx.events.emit({event:'request.started',data:{mode:input.mode}})
    },
    async Stop(input,ctx){
      if(ctx.agent||ctx.history||!ctx.runData.set||!ctx.pluginData.set)throw Error()
      await ctx.events.emit({event:'session.deleted',data:{}})
      await ctx.events.emit({event:'trace.changed',data:{}})
      await ctx.events.emit({event:'run.completed',data:{text:'private-payload'}})
    }
  }})`;
  await installZip(call,await pack(meta,code));
  const watch=stream(await request(session+'/events'));
  async function next(event:string,runId?:string){
    for(;;){
      const notice=await watch.until('session.event');
      if(notice.provider==='platform')continue;
      expect(notice).toEqual({provider:meta.id,event,data:{sessionId,threadId:'main',...runId&&{runId},
        timestamp:expect.any(Number),payload:expect.any(Object)}});
      return notice.data.payload;
    }
  }
  const job=stream(await request(runs,'POST',{input:'begin'},sse));
  const {runId}=await job.until('accepted');
  try{
    await next('before.accept');
    expect(await next('state.changed',runId)).toEqual({version:2});
    expect(await next('run.delta',runId)).toEqual({sessionId:'other',runId:'other',provider:'platform'});
    expect(await next('request.started',runId)).toEqual({mode:'run'});
  }finally{model.release();}
  expect(await job.until('result')).toMatchObject({status:'completed',runId});
  expect(job.events.some(e=>e.event==='session.event'||'payload' in e.data)).toBe(false);
  await next('session.deleted',runId);
  await next('trace.changed',runId);
  expect(await next('run.completed',runId)).toEqual({text:'private-payload'});
  expect(watch.events.every(e=>e.event==='session.event')).toBe(true);
  await call('/agent/execute','POST',{agentId:'narrative',sessionId,input:'temp'});
  expect(await next('request.started')).toEqual({mode:'execute'});
  await watch.cancel();

  // No connected page, trace enabled. The hook still accepts the same notices.
  const second=await call(runs,'POST',{input:'again'},{'X-SR-Trace':'1'});
  const base=session+'/traces';
  await expect.poll(async()=>(await call(base)).items[0]?.pendingNodes).toBe(0);
  const trace=base+'/'+second.runId;
  const timeline=await call(trace+'?limit=100');
  for(const name of ['RunAccepted','Stop']){
    const node=timeline.items.find((n:{meta:{name:string}})=>n.meta.name===name);
    const child=(await call(trace+'/nodes/'+node.nodeId)).children[0];
    expect(child.status).toBe('completed');
    const {content}=await call(trace+'/nodes/'+child.nodeId+'/payload?part=events');
    expect(content).not.toContain('private-payload');
    const stats=JSON.parse(content);
    expect(stats).toMatchObject({provider:meta.id,sessionId,threadId:'main',runId:second.runId,count:stats.attempts.length});
    expect(stats.attempts.at(-1)).toMatchObject({event:name==='Stop'?'run.completed':'run.delta',result:'accepted'});
    expect(stats.attempts.at(-1).bytes).toBeGreaterThan(0);
    if(name==='RunAccepted')expect(stats.attempts).toContainEqual(expect.objectContaining({event:'a/b',result:'INVALID_EVENT_NAME'}));
  }
  expect(model.requests).toHaveLength(3);
},20000);

it('isolates blocked QuickJS queues from replacement instances and later turns',async()=>{
  const {plugins,open,notices,definition}=await mounted();
  Object.assign(definition,{providers:[],tools:[],instructions:[]});
  const meta={specVersion:"0.1",id:'demo/queue',name:'Queue',version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['Stop']}};
  const code=(event:string)=>`({hooks:{async Stop(input,ctx){
    await ctx.events.emit({event:'${event}',data:{}})
    await new Promise(()=>{})
  }}})`;
  await plugins.install(await pack(meta,code('old.opened')));
  const one=await open().run(input,observer);
  await expect.poll(()=>notices.length).toBe(1);
  await open().run(input,observer);
  await plugins.install(await pack({...meta,version:'1.0.1'},code('new.opened')));
  const two=await open().run(input,observer);
  await expect.poll(()=>notices.length).toBe(2);
  await open().run(input,observer);
  await plugins.enabled(meta.id,false);
  const last=await open().run(input,observer);
  expect(last.status).toBe('completed');
  expect(notices.map(n=>[n.provider,n.event,n.data.runId])).toEqual([
    [meta.id,'old.opened',one.runId],[meta.id,'new.opened',two.runId],
  ]);
},15000);

it('lists completion-only sources without invented base capabilities and validates the entire hook key before replacement',async()=>{
  const {plugins,runtime,definition,open,requests}=await mounted();
  const first=await plugins.install(await completedPack(quest,''));
  Object.assign(definition,{providers:[quest],tools:[],instructions:[]});
  expect((await open().run(input,observer)).status).toBe('completed');
  expect(requests[0]!.messages.map(m=>m.role)).toEqual(['user']);
  expect(runtime.hasExtension(quest)).toBe(true);
  expect(plugins.extension(quest)).toMatchObject({enabled:true,context:false,variables:[],hooks:['run.completed']});
  await plugins.install(await completedPack(peer,'',{variables:"variables(){return {name:'peer'}}"}));
  expect(plugins.extension(peer)).toMatchObject({variables:['name'],enabled:true});
  await plugins.install(await completedPack(peer,'',{context:'context(){return []}'},'1.0.1'));
  expect(plugins.extension(peer)).toMatchObject({context:true,enabled:true});
  const meta={specVersion:"0.1",id:quest,version:'1.0.2',name:quest,runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['run.completed']}};
  await expect(plugins.install(await mismatchedPack(quest))).rejects.toThrow();
  expect(plugins.list().find(x=>x.id===quest)?.instanceId).toBe(first.instanceId);
  await plugins.install(await pack({...meta,id,runtime:{...meta.runtime,hooks:['Stop']}},'({hooks:{Stop(){}}})'));
  expect(plugins.extension(id)).toMatchObject({variables:[],context:false});
});

it('gives hooks-only QuickJS callbacks both stores on the original turn, including stopped turns',async()=>{
  const {plugins,open,thread,target,definition,script:steps}=await mounted();
  await plugins.install(await pack());
  const names=['UserPromptSubmit','RunAccepted','MessageCommitted','PreToolUse','PostToolUse',
    'PreModelRequest','PostModelRequest','Interrupt','Stop'];
  const meta={id:quest,name:quest,specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:names}};
  const body=`async (input,ctx)=>{
    if(ctx.agent||ctx.history)throw Error();
    const group={scope:'hooks',scopeId:input.executionId};
    const addr={...group,key};
    const temp={...addr,key:key+'-temp'};
    const created=await ctx.pluginData.set({...temp,value:true});
    await ctx.pluginData.delete({...temp,ifMatch:{id:created.id,version:created.version}});
    if(await ctx.pluginData.get(temp))throw Error();
    const saved=await ctx.runData.set({key,value:input.executionId});
    if((await ctx.runData.get({key})).version!==saved.version)throw Error();
    const scratch={key:temp.key};
    await ctx.runData.set({...scratch,value:0,version:0});
    if(!(await ctx.runData.delete({...scratch,version:1})).deleted)throw Error();
    for(const bad of [()=>ctx.runData.set({key,runId:'other',value:2}),
      ()=>ctx.runData.delete({key,namespace:'world'}),()=>ctx.pluginData.get({...addr,pluginId:'other'}),
      ()=>ctx.runData.set({key,value:0,version:0})]){
      let failed=false;try{await bad()}catch{failed=true}
      if(!failed)throw Error();
    }
    const prior=await ctx.runData.page({key,limit:1});
    await ctx.pluginData.set({...addr,value:prior.items[0]?.runId??null});
    await ctx.pluginData.list(group);
  }`;
  const code='({hooks:{'+names.map(name=>name+':((key)=>('+body+'))("'+name+'")').join(',')+'}})';
  await plugins.install(await pack(meta,code));
  expect(definition.providers).not.toContain(quest);
  const rt=open();
  steps.push('note_demo_test');
  const a=await rt.run(input,observer);
  expect(a.status).toBe('completed');
  const list=async(run:string)=>(await plugins.data(quest).list({scope:'hooks',scopeId:run})).items;
  await expect.poll(async()=> (await list(a.runId)).map(r=>r.key).sort(),{timeout:6000})
    .toEqual(names.filter(k=>k!=='Interrupt').sort());
  for(const {key,value} of await list(a.runId)){
    expect(value).toBeNull();
    expect(thread.runData(target,a.runId,'plugin/'+quest).get(key)?.value).toBe(a.runId);
    expect(thread.runData(target,a.runId,'plugin/'+id).get(key)).toBeNull();
  }
  const b=await rt.run(input,{accepted({runId}){void rt.stop('main',runId);}});
  expect(b.status).toBe('stopped');
  await expect.poll(async()=> (await list(b.runId)).find(r=>r.key==='Stop')?.value,{timeout:6000}).toBe(a.runId);
  expect(thread.runData(target,b.runId,'plugin/'+quest).get('Interrupt')?.value).toBe(b.runId);
},20000);

it('lets temporary hooks read history and write plugin settings without changing an existing run',async()=>{
  const {plugins,open,thread,target,definition}=await mounted();
  Object.assign(definition,{instructions:[],providers:[],tools:[]});
  const rt=open();
  const a=await rt.run(input,observer);
  const rows=thread.runData(target,a.runId,'plugin/'+quest);
  rows.set('x',5);
  const meta={id:quest,name:quest,specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['PreModelRequest']}};
  await plugins.install(await pack(meta,`({hooks:{async PreModelRequest(input,ctx){
    const {items}=await ctx.runData.page({key:'x'});
    const row=await ctx.runData.get({key:'x',runId:items[0].runId});
    for(const call of [()=>ctx.runData.get({key:'x'}),()=>ctx.runData.set({key:'x',value:0}),()=>ctx.runData.delete({key:'x'})]){
      let failed=false;try{await call()}catch{failed=true}
      if(!failed)throw Error();
    }
    await ctx.pluginData.set({scope:'notes',scopeId:'s',key:'k',value:row.value});
  }}})`));
  await rt.execute(input);
  await expect.poll(()=>plugins.data(quest).get(addr)).toMatchObject({value:5});
  expect(rows.get('x')).toMatchObject({value:5,version:1});
  expect(thread.tip(target)?.runId).toBe(a.runId);
},10000);

it('binds compaction hooks to this run even when only notifications are installed',async()=>{
  const {plugins,open,thread,target,definition}=await mounted();
  Object.assign(definition,{instructions:[],providers:[],tools:[]});
  definition.context.maxContextTokens=900;
  thread.seed(target,{agentId:'story',content:'x'.repeat(3400)});
  const meta={id:quest,name:quest,specVersion:"0.1",version:'1.0.0',
    runtime:{entry:'quickjs',path:'runtime/main.js',hooks:['PreCompact','PostCompact']}};
  await plugins.install(await pack(meta,`({hooks:{
    async PreCompact(input,ctx){
      const row=await ctx.runData.set({key:'compact',value:'start',version:0});
      await ctx.pluginData.set({scope:'notes',scopeId:ctx.sessionId,key:'k',value:row.version});
    },
    async PostCompact(input,ctx){
      const addr={scope:'notes',scopeId:ctx.sessionId,key:'k'};
      const row=await ctx.pluginData.get(addr);
      const result=await ctx.runData.set({key:'compact',value:input.runId,version:row.value});
      await ctx.pluginData.set({...addr,value:result.version,ifMatch:{id:row.id,version:row.version}});
    }
  }})`));
  const a=await open().run(input,observer);
  await expect.poll(()=>plugins.data(quest).get(addr)).toMatchObject({value:2,version:2});
  expect(thread.runData(target,a.runId,'plugin/'+quest).get('compact')).toMatchObject({value:a.runId,version:2});
});

it('rejects legacy and mixed presets before installing or replacing any package state',async()=>{
  const {plugins,presets}=await mounted();
  const {name,context,instructions}=standard;
  const old={name,context,instructions,id:'story',providers:[]};
  const invalid=await pack(manifest,script,{'agents/story.json':JSON.stringify(old)});
  await expect(plugins.install(invalid)).rejects.toThrow();
  expect(plugins.list()).toEqual([]);
  const active=await plugins.install(await pack());
  const agent='plugin:'+id+'#story',before=presets.details(agent);
  const mixed=await pack(manifest,script,{'agents/story.json':JSON.stringify({...old,version:1,plugins:{}})});
  await expect(plugins.inspect(async()=>mixed,new AbortController().signal)).rejects.toThrow();
  await expect(plugins.install(mixed)).rejects.toThrow();
  expect(plugins.requireActive(id)).toBe(active.instanceId);
  expect(presets.details(agent)).toEqual(before);
});

it('keeps a UI-only package out of inference and admits an ordinary hook when it is added',async()=>{
  const {plugins,presets,open}=await mounted();
  const ui={id,name:manifest.name,specVersion:"0.1",version:'1.0.0',ui:manifest.ui};
  await plugins.install(await pack(ui,''));
  expect((await open().prepare()).ui[id]?.slots).toHaveLength(1);
  expect(presets.extensions().providers).toEqual([]);
  await plugins.install(await pack({...ui,version:'1.0.1',runtime:{entry:'quickjs',path:manifest.runtime.path,hooks:['Stop']}},
    '({hooks:{Stop(){}}})'));
  expect(presets.extensions().providers).toMatchObject([{id,hooks:['Stop'],variables:[],context:false,tools:[],skills:[]}]);
  expect(presets.details('narrative')).toMatchObject({requiredProviders:[id],revision:1});
});

it('uses the trusted channel only on successful replacement, independently of registration and execution order',async()=>{
  const local='aaa/widget',remote='sillyrealms/widget',core='core/widget';
  const zip=(id:string,version='1.0.0')=>pack({...manifest,id,version});
  const release={id:core,version:'1.0.0',open:()=>zip(core,release.version)};
  const {plugins,presets,open,services,attach}=await mounted(undefined,{packages:[release]});
  await plugins.start();
  const github=(repository:string)=>({repository,repositoryId:'12',commit:'a'.repeat(40)});
  await expect(plugins.inspect(()=>zip(core),new AbortController().signal)).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  await expect(plugins.install(await zip(core),{github:github(core)})).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  await expect(plugins.uninstall(core,'',false)).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  expect(plugins.builtin(remote)).toBe(false);
  expect(plugins.builtin(core)).toBe(true);
  await plugins.install(await zip(local));
  await plugins.install(await zip(remote));
  await expect(plugins.install(await zip(core,'2.0.0'))).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  await expect(plugins.enabled(core,false)).rejects.toThrow('BUILTIN_PLUGIN_PROTECTED');
  await plugins.data(core).set({...addr,value:{custom:true}});
  expect(await plugins.data(core).get(addr)).toMatchObject({version:1,value:{custom:true}});
  expect(plugins.setting(core).items).toHaveLength(2);
  const first=plugins.requireActive(remote);
  await expect(plugins.install(await zip(remote),{github:github('other/widget')})).rejects.toThrow('GITHUB_PLUGIN_ID_MISMATCH');
  await expect(plugins.install(await mismatchedPack(remote),{github:github(remote)})).rejects.toThrow();
  expect(plugins.requireActive(remote)).toBe(first);
  expect(plugins.extension(remote)?.source).toBe('local');
  await plugins.install(await zip(remote,'1.0.1'),{github:github(remote)});
  const display=[{id:core,source:'builtin'},{id:remote,source:'github'},{id:local,source:'local'}];
  async function check(){
    expect(plugins.list()).toMatchObject(display);
    expect(presets.extensions().providers).toMatchObject(display);
    expect(Object.keys((await open().prepare()).ui)).toEqual(display.map(row=>row.id));
    expect(plugins.extensions().map(p=>p.id)).toEqual([local,core,remote]);
  }
  await check();
  await plugins.enabled(remote,false);
  expect(Object.keys((await open().prepare()).ui)).toEqual([core,local]);
  await plugins.enabled(remote,true);
  await check();
  await plugins.close();
  release.version='2.0.0';
  const runtime=createSessionRuntime(services),next=attach(runtime);
  try{
    services.displayOrder=next.displayOrder;
    await next.start();
    expect(next.list()).toMatchObject(display);
    expect(next.list()[0]?.version).toBe('2.0.0');
    expect(next.setting(core).items).toHaveLength(2);
    expect(await next.data(core).get(addr)).toMatchObject({version:1,value:{custom:true}});
    await next.install(await zip(remote,'1.0.2'));
    expect(next.list()).toMatchObject([display[0],display[2],{id:remote,source:'local'}]);
  }finally{await runtime.close();await next.close();}
},20000);
