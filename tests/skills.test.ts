import {it,expect} from 'vitest';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {rm,writeFile} from 'node:fs/promises';
import {demo} from './fixtures/extensions/skill-demo.mjs';
import {author} from './fixtures/extensions/index.js';
import {installZip,mounted,pack} from './fixtures/plugins/index.js';
import {observer,type Query} from './fixtures/session-sources.js';
import {modelServer} from './fixtures/model-server.js';
import {service,sse,stream} from './fixtures/server.js';

const yaml=createRequire(import.meta.url)('js-yaml') as {load(text:string):{available_skills?:{name:string;description:string;location:string}[];available_scripts?:string[]}};
const owner='studio/shop',agentId='plugin:studio/shop#story',req={input:'Two rice',agentId};
const root='/skills/studio/shop/menu-pricing/',main=root+'SKILL.md',script=root+'scripts/quote.js';
const ref={provider:owner,name:'menu-pricing'},receipt={provider:owner,name:'receipt'};
const read=(...paths:string[])=>({name:'read_skill__sr_d38b132b3c5b5de5139ea83a',args:{paths}});
const run=(path=script)=>({name:'run_skill_script__sr_fb9102d6af88be62bd080882',args:{path,input:{item:'rice',count:2}}});
const header='---\ndescription: Price items\n---\nFollow the menu.';
const menu='skills/menu-pricing/';
const replacement=(files:Record<string,string>={})=>author(owner,undefined,'',{[menu+'SKILL.md']:header,...files});

it('installs the demo through HTTP, reads on demand, executes QuickJS and replays committed results after disable',async()=>{
  const mock=await modelServer(read(main),read(root+'references/menu.md'),run(),'ok','ok','ok');
  const {setup,request,call}=await service(mock.url);
  const {runs,sessionId}=await setup();
  const zip=await demo();
  const preview=await call('/plugins/inspect','POST',zip);
  expect(preview).toMatchObject({hasPreset:true,skills:['menu-pricing','receipt']});
  expect((await call('/plugins')).items).toMatchObject([{id:'sillyrealms/world',enabled:true}]);
  await call('/plugins/install','POST',{installId:preview.installId});
  const job=stream(await request(runs,'POST',req,sse));
  await job.until('accepted');
  expect(await job.until('result')).toMatchObject({status:'completed',text:'Okay'});
  const messages=mock.requests.map(r=>JSON.stringify(r.payload.messages));
  expect(mock.requests[0]!.payload.tools!.map(t=>t.function.name)).toEqual(['read_skill__sr_d38b132b3c5b5de5139ea83a', 'run_skill_script__sr_fb9102d6af88be62bd080882']);
  expect(messages[0]).not.toContain('scripts/quote.js');
  expect(messages[1]).toContain('scripts/quote.js');
  expect(messages[2]).toContain('Order rice or tea');
  expect(messages[3]).toContain('total');
  expect(messages[3]).not.toContain('ctx.resources');
  const before=await call(runs);
  await call('/plugins/'+owner+'/enabled','PATCH',{enabled:false});
  expect((await call('/agent/execute','POST',{...req,sessionId,skills:[receipt]})).text).toBe('Okay');
  expect(mock.requests[4]!.payload.tools??[]).toEqual([]);
  expect(JSON.stringify(mock.requests[4]!.payload.messages)).toContain('total');
  expect(await call(runs)).toEqual(before);
  await call('/plugins/'+owner+'/enabled','PATCH',{enabled:true});
  await call('/agent/execute','POST',{...req,sessionId,tools:[],skills:[receipt]});
  expect(JSON.stringify(mock.requests[5]!.payload.messages)).toContain('Print the item names');
  expect((await request('/agent/execute','POST',{...req,sessionId,skills:[ref,ref]})).ok).toBe(false);
  expect((await request('/agent/execute','POST',{...req,skills:[ref]})).ok).toBe(false);
  if(process.env.SR_SKILL_TRACE==='1')
    await writeFile('dist/skill-demo-trace.json',JSON.stringify(mock.requests.map(r=>r.payload),null,2)+'\n');
},20000);

type Call=ReturnType<typeof read>|ReturnType<typeof run>;
async function setup(){
  const env=await mounted();
  await env.plugins.install(await demo());
  env.services.resolve=env.presets.resolve;
  const batches:Call[][]=[];
  const opts={before:async(_q:Query)=>{},index:0};
  env.services.bindText=async id=>({id,reasoning:false,contextWindow:131072,maxTokens:8192,async request(q){
    env.requests.push(q);
    await opts.before(q);
    const calls=q.phase==='compaction'?undefined:batches.shift();
    return {message:{role:'assistant',timestamp:Date.now(),stopReason:calls?'toolUse':'stop',content:calls?
      calls.map(({name,args})=>({type:'toolCall',id:'call'+(++opts.index),name,arguments:args})):
      [{type:'text',text:q.phase==='compaction'?'Summary':'Done'}]}};
  }});
  const latest=()=>env.requests.at(-1)!;
  const results=()=>latest().messages.flatMap(m=>m.role==='toolResult'?[JSON.parse(m.content[0]!.text)]:[]);
  const rows=()=>env.thread.history(env.target).reader.page({view:'full'}).items;
  return {...env,batches,opts,latest,results,rows};
}
it('distinguishes omission, explicit only, empty, provider and tool restrictions without writing temporary history',async()=>{
  const {open,latest,rows,presets}=await setup();
  const rt=open(),before=rows();
  await rt.execute(req);
  const tools=latest().tools;
  expect(yaml.load(tools[0]!.description).available_skills).toEqual([{name:ref.name,location:main,description:'Calculate a quote from menu prices and item quantities.'}]);
  expect(JSON.stringify(latest().messages)).not.toContain('Print the item names');
  for(const limits of [{skills:[]},{providers:[]},{tools:[]},{skills:[{provider:owner,name:'unknown'}]}]){
    await rt.execute({...req,...limits});
    expect(latest().tools).toHaveLength(0);
  }
  await rt.execute({...req,tools:[{provider:'sr.skills',name:'run_skill_script'}]});
  expect(yaml.load(latest().tools[0]!.description).available_scripts).toEqual([script]);
  await rt.execute({...req,providers:[owner],tools:[{provider:'sr.skills',name:'read_skill'}],skills:[ref]});
  expect(latest().tools.map(t=>t.name)).toEqual(['read_skill__sr_d38b132b3c5b5de5139ea83a']);
  expect(yaml.load(latest().tools[0]!.description).available_skills).toBeUndefined();
  expect(JSON.stringify(latest().messages)).toContain('scripts/quote.js');
  expect(rows()).toEqual(before);
  const saved=presets.details(agentId);
  expect(saved.revision).toBe(1);
  expect(saved.definition.plugins).toEqual({});
  expect(presets.resolve(agentId).skills).toEqual([ref,receipt]);
  expect((await rt.run({...req,tools:[],skills:[receipt,ref]},observer)).status).toBe('completed');
  const contexts=rows().filter(e=>e.type==='context');
  expect(contexts.map(e=>e.ext_data.name)).toEqual(['receipt','menu-pricing']);
  expect(rows().at(-2)).toMatchObject({type:'message',payload:{message:{content:req.input}}});
});
it('rejects unlisted paths, preserves duplicates and keeps executable source separate from isolated execution',async()=>{
  const {open,batches,results,plugins,rows}=await setup();
  await plugins.install(await replacement({
    [menu+'scripts/quote.js']:'({async run(_,ctx){let blocked=false;try{await ctx.resources.readText("../secret")}catch{blocked=true}return {blocked,bytes:await ctx.resources.readBytes("assets/a.bin"),isolated:typeof process==="undefined"&&typeof fetch==="undefined"&&!ctx.agent&&!ctx.pluginData&&!ctx.history}}})',
    [menu+'assets/a.bin']:'\0abc',[menu+'references/body.txt']:'001: # price',
  }));
  const paths=[main,main,script,root+'assets/a.bin',root+'references/body.txt',root+'../secret',root+'%2e%2e',root+'\\a','file:///tmp','/skills/other/menu/SKILL.md'];
  batches.push([read(...paths),run(),run(main)]);
  expect((await open().run(req,observer)).status).toBe('completed');
  const [batch,executed,invalid]=results();
  expect(batch.items.map((i:{path:string})=>i.path)).toEqual(paths);
  expect(batch.items[2].content).toContain('ctx.resources');
  expect(batch.items[3]).toMatchObject({bytes:4,mediaType:'application/octet-stream'});
  expect(batch.items[3]).not.toHaveProperty('content');
  expect(batch.items[4].content).toBe('001: # price');
  expect(batch.items.slice(5).every((i:{status:string})=>i.status==='unavailable')).toBe(true);
  expect(executed.result).toEqual({blocked:true,bytes:'AGFiYw==',isolated:true});
  expect(invalid.status).toBe('unavailable');
  const entries=rows().filter(e=>e.type==='message').filter(e=>e.role==='toolResult');
  expect(entries[0]?.payload.references).toHaveLength(5);
  expect(entries[1]?.payload.references?.[0]?.ref_id).toContain('skill-script');
  expect(entries[2]?.payload.references??[]).toHaveLength(0);
});
it('skips changed files independently and retains original files after same-version replacement',async()=>{
  const {open,plugins,deps,latest,results,batches,opts}=await setup();
  await writeFile(join(deps.root,'plugins',owner,'1.0.0',menu,'SKILL.md'),header);
  await open().execute({...req,skills:[ref,receipt]});
  expect(JSON.stringify(latest().messages)).toContain('Print the item names');
  expect(JSON.stringify(latest().messages)).not.toContain('Follow the menu');
  await open().execute({...req,skills:[ref]});
  expect(latest().tools).toHaveLength(0);
  await plugins.install(await demo());
  opts.before=async q=>{if(q.phase==='initial')await plugins.install(await replacement());};
  batches.push([read(main),run()]);
  await open().execute(req);
  expect(results()[0].items[0].status).toBe('ok');
  expect(results()[1]).toMatchObject({status:'ok',result:{total:8}});
});
it('lets an existing task finish reading its own files after uninstall and immediate same-ID installation',async()=>{
  const {open,plugins,results,batches,opts,runtime}=await setup();
  const original=plugins.list().find(row=>row.id===owner)!;
  opts.before=async q=>{
    if(q.phase!=='initial')return;
    await expect(plugins.uninstall(owner,original.installationRevision!,true)).rejects.toThrow('PLUGIN_IN_USE');
    expect(plugins.requireActive(owner)).toBe(original.instanceId);
    await plugins.uninstall(owner,original.installationRevision!,false);
    expect(runtime.hasExtension(owner)).toBe(false);
    const preview=await plugins.inspect(()=>replacement(),new AbortController().signal);
    expect(preview).toMatchObject({previousTasks:true,operation:'install'});
    const next=await plugins.confirm(preview.installId,new AbortController().signal);
    expect(next.instanceId).not.toBe(original.instanceId);
    await expect(plugins.uninstall(owner,next.installationRevision!,true)).rejects.toThrow('PLUGIN_IN_USE');
  };
  batches.push([read(main),run()]);
  await open().execute(req);
  expect(results()[0].items[0].status).toBe('ok');
  expect(results()[1]).toMatchObject({status:'ok',result:{total:8}});
  await plugins.uninstall(owner,plugins.list().find(row=>row.id===owner)!.installationRevision!,true);
  expect(runtime.hasExtension(owner)).toBe(false);
});
it('does not let a task with missing files follow a later installation of the same version',async()=>{
  const {open,plugins,deps,results,batches,opts}=await setup();
  const original=plugins.list().find(row=>row.id===owner)!;
  opts.before=async q=>{
    if(q.phase!=='initial')return;
    await rm(join(deps.root,'plugins',owner,original.version),{recursive:true});
    await plugins.uninstall(owner,original.installationRevision!,false);
    expect(plugins.list().some(row=>row.id===owner)).toBe(false);
    await plugins.install(await demo());
  };
  batches.push([read(main),run()]);
  await open().execute(req);
  expect(results()[0].items[0].status).toBe('unavailable');
  expect(results()[1].status).toBe('unavailable');
});
it('retains exceptions without writing during execution and enables new skills',async()=>{
  const {open,plugins,presets}=await setup();
  const first=presets.update(agentId,{...presets.details(agentId).definition,plugins:{[owner]:{disabledSkills:['receipt']}}},{expectedRevision:1});
  const copy=presets.copy(agentId);
  await plugins.install(await replacement({'skills/extra/SKILL.md':header}));
  await Promise.all([open().execute({...req,skills:[]}),open().execute({...req,providers:[]})]);
  const changed=presets.details(agentId);
  expect(changed).toEqual(first);
  expect(presets.resolve(agentId).skills.map(s=>s.name)).toEqual(['extra','menu-pricing']);
  const saved=presets.update(agentId,first.definition,{expectedRevision:first.revision});
  await plugins.enabled(owner,false);
  await plugins.retry(owner);
  expect(presets.details(agentId)).toEqual({...saved,requiredProviders:[]});
  await plugins.enabled(owner,true);
  await plugins.install(await replacement({'skills/receipt/SKILL.md':header}));
  await open().execute(req);
  expect(presets.resolve(agentId).skills).toEqual([ref]);
  expect(presets.details(agentId).definition.plugins).toEqual(first.definition.plugins);
  presets.remove(agentId,{expectedRevision:presets.details(agentId).revision});
  await plugins.retry(owner);
  expect(()=>presets.details(agentId)).toThrow('PRESET_MISSING');
  await plugins.install(await demo());
  expect(presets.details(agentId)).toMatchObject({revision:1,source:owner});
  expect(presets.details(copy.definition.id).source).toBe('user');
});
it('rejects broken entry points and old versions before changing either package or preset',async()=>{
  const {plugins,presets}=await setup();
  const previous=plugins.requireActive(owner);
  for(const content of ['bad','---\nname: x\n---\ntext',header.replace('Price items','['),header.replace('description:', 'disable-model-invocation: 1\ndescription:'),header.replace('Follow the menu.','')])
    await expect(plugins.install(await replacement({[menu+'SKILL.md']:content}))).rejects.toThrow();
  await expect(plugins.install(await pack({id:owner,name:'Old',version:'1.0.0',specVersion:6}))).rejects.toThrow();
  await expect(plugins.install(await author(owner,undefined,'',{'skills/nested/reference/SKILL.md':header}))).rejects.toThrow();
  expect(plugins.requireActive(owner)).toBe(previous);
  expect(presets.details(agentId).revision).toBe(1);
  const original=presets.details(agentId);
  presets.update(agentId,{...original.definition,name:'mine'},{expectedRevision:1});
  await plugins.install(await demo());
  await plugins.install(await demo());
  expect(presets.details(agentId)).toMatchObject({revision:4,definition:{name:'Demo · Menu'}});
});
it.each([150,300])('fits %i KiB results in a parallel batch before committing and can resume',async kb=>{
  const {plugins,open,batches,rows,results}=await setup();
  const path=root+'references/big.txt';
  await plugins.install(await replacement({[menu+'references/big.txt']:'A'.repeat(kb*1024)}));
  batches.push([read(path),read(path)]);
  expect((await open().run(req,observer)).status).toBe('completed');
  const messages=results();
  expect(messages[0].status??'ok').toBe(kb===150?'ok':'too_large');
  expect(messages[1]).toEqual({status:'too_large'});
  const result=rows().filter(e=>e.type==='message').filter(e=>e.role==='toolResult').at(-1)!;
  expect(result.payload.references??[]).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('A'.repeat(100));
  expect((await open().run(req,observer)).status).toBe('completed');
},15000);
it('compacts a prior batch when 150 KiB reads are split and retains the original history',async()=>{
  const {plugins,open,batches,rows,requests}=await setup();
  const path=root+'references/big.txt';
  await plugins.install(await replacement({[menu+'references/big.txt']:'A'.repeat(150*1024)}));
  batches.push([read(path)],[read(path)]);
  expect((await open().run(req,observer)).status).toBe('completed');
  expect(requests.map(q=>q.phase)).toEqual(['initial','continuation','compaction','continuation']);
  expect(rows().filter(e=>e.type==='message').filter(e=>e.role==='toolResult').every(e=>JSON.stringify(e).includes('A'.repeat(100)))).toBe(true);
},15000);

it('rolls back the plugin record, files, instance and edited preset if the install transaction fails',async()=>{
  let fail=false;
  const {plugins,presets,services,open,requests}=await mounted(()=>{if(fail)throw Error('WRITE_FAILED');});
  const original=await plugins.install(await demo());
  services.resolve=presets.resolve;
  const old=presets.details(agentId);
  const edited=presets.update(agentId,{...old.definition,name:'mine'},{expectedRevision:1});
  fail=true;
  await expect(plugins.install(await author(owner,undefined,'',{[menu+'SKILL.md']:header},{...edited.definition,id:'story',name:'new'}))).rejects.toThrow('WRITE_FAILED');
  expect(plugins.list()).toEqual([original]);
  expect(presets.details(agentId)).toEqual(edited);
  await open().execute({...req,skills:[ref]});
  expect(JSON.stringify(requests[0]!.messages)).toContain('scripts/quote.js');
  expect(plugins.requireActive(owner)).toBe(original.instanceId);
});
it('isolates equally named skills, binds one mixed source and separates identically named ordinary and internal tools',async()=>{
  const {open,plugins,presets,latest,rows}=await setup();
  const other='studio/other';
  await plugins.install(await author(other,{context:true,tools:[{name:'read_skill',title:'conflict',description:'Ordinary'}]},
    '({provider:{context(){throw Error("off")},tools:{read_skill(){return {text:"ordinary"}}}}})',{[menu+'SKILL.md']:header}));
  const defs=presets.details(agentId).definition;
  const def=presets.update(agentId,{...defs,plugins:{[other]:{disabledTools:['read_skill'],context:false}}},{expectedRevision:1});
  await open().execute(req);
  expect(yaml.load(latest().tools[0]!.description).available_skills!.map(s=>s.location)).toEqual(['/skills/studio/other/menu-pricing/SKILL.md',main]);
  await open().execute({...req,providers:[other]});
  expect(latest().tools.map(t=>t.name)).toEqual(['read_skill__sr_d38b132b3c5b5de5139ea83a']);
  expect(yaml.load(latest().tools[0]!.description).available_skills!.map(s=>s.location)).toEqual(['/skills/studio/other/menu-pricing/SKILL.md']);
  presets.update(agentId,{...def.definition,plugins:{}},{expectedRevision:2});
  expect((await open().run(req,observer)).status).toBe('completed');
  expect(latest().tools.map(t=>t.name)).toEqual(['read_skill_studio_other','read_skill__sr_d38b132b3c5b5de5139ea83a','run_skill_script__sr_fb9102d6af88be62bd080882']);
  expect(rows().at(-1)?.role).toBe('assistant');
});
it('retains an explicit document while waiting for the model and keeps the input',async()=>{
  const {plugins,open,services,rows,latest}=await setup();
  const bind=services.bindText;
  services.bindText=async(...args)=>{
    await plugins.install(await replacement());
    return bind(...args);
  };
  expect((await open().run({...req,skills:[ref]},observer)).status).toBe('completed');
  expect(rows().filter(e=>e.type==='context')).toHaveLength(1);
  expect(latest().tools).toHaveLength(2);
  expect(latest().messages.at(-1)?.content).toBe(req.input);
});
it('enforces validation, device limits, script errors and interruption separately',async()=>{
  const {open,plugins,batches,results}=await setup();
  await plugins.install(await replacement({
    [menu+'scripts/quote.js']:'({run(){return "x".repeat(525000)}})',
    [menu+'scripts/bad.js']:'({run(){throw Error("example")}})',
    [menu+'scripts/hang.js']:'({run(){while(true){}}})',
    [menu+'references/huge.md']:'a'.repeat(524289)
  }));
  batches.push([run(),read(root+'references/huge.md')]);
  await open().execute(req);
  expect(results()[0].status).toBe('too_large');
  expect(results()[1].items[0].status).toBe('too_large');
  batches.push([run(root+'scripts/bad.js')]);
  await expect(open().execute(req)).rejects.toThrow('TOOL_FAILED');
  batches.push([run(root+'scripts/hang.js')]);
  await expect(open().execute({...req,timeoutMs:120})).rejects.toThrow();
  expect((await open().execute(req)).text).toBe('Done');
});
it('omits oversized explicit instructions from both the request and history',async()=>{
  const {plugins,open,rows,latest}=await setup();
  await plugins.install(await replacement({[menu+'SKILL.md']:header+'A'.repeat(300*1024)}));
  expect((await open().run({...req,skills:[ref]},observer)).status).toBe('completed');
  expect(rows().filter(e=>e.type==='context')).toEqual([]);
  expect(latest().tools).toHaveLength(0);
});
it('records catalog changes and explicit skip decisions without copying file contents or local paths',async()=>{
  const model=await modelServer('ok');
  const {call,setup,options}=await service(model.url);
  const {session,runs}=await setup();
  await installZip(call,await demo());
  await writeFile(join(options.dataRoot,'plugins',owner,'1.0.0',menu,'SKILL.md'),'private replacement');
  const result=await call(runs,'POST',{...req,skills:[ref,receipt]},{'X-SR-Trace':'1'});
  const path=session+'/traces/'+result.runId;
  await expect.poll(async()=> (await call(path)).execution.status).toBe('completed');
  const init=(await call(path)).items.find((node:{kind:string})=>node.kind==='initialize');
  const part=async(key:string)=>JSON.parse((await call(path+'/nodes/'+init.nodeId+'/payload?part='+key)).content);
  const observations=await part('skills');
  expect(observations).toMatchObject([{...ref,stage:'load',reason:'unavailable',explicit:true},{...receipt,reason:'loaded'}]);
  expect(await part('catalog')).toMatchObject([{provider:'sillyrealms/world',status:'selected'},{provider:owner,status:'selected'}]);
  expect(JSON.stringify(observations)).not.toContain(options.dataRoot);
  expect(JSON.stringify(observations)).not.toContain('private replacement');
});
