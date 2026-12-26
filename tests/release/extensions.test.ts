import {expect,it} from 'vitest';
import {mounted} from '../fixtures/plugins/index.js';
import {observer} from '../fixtures/session-sources.js';
import {author,memory,phone,tool} from '../fixtures/extensions/index.js';
import {standard} from '../fixtures/model-credentials.js';

it('selects a dice tool without base features and reads effective memories only once',async()=>{
  const {open,definition,thread,target,plugins,requests,script}=await mounted();
  const dice='test/dice',notes='test/memory';
  await plugins.install(await author(dice,{tools:[tool('roll')]},'({provider:{tools:{roll(){return {text:"rolled 3"}}}}})'));
  await plugins.install(await author(notes,{context:true,tools:[tool('search')]},memory));
  await plugins.data(notes).set({scope:'notes',scopeId:'s',key:'meal',value:'no onion'});
  Object.assign(definition,{instructions:[],providers:[notes],tools:[{provider:notes,name:'search'},{provider:dice,name:'roll'}]});
  script.push('roll_test_dice','search_test_memory');
  expect((await open().run({input:'order'},observer)).status).toBe('completed');
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests[1]?.messages)).toContain('rolled 3');
  expect(JSON.stringify(requests[2]?.messages)).toContain('no onion');
  await open().run({input:'again'},observer);
  const rows=thread.history(target).reader.page({view:'full'}).items;
  expect(rows.filter(r=>r.type==='context')).toHaveLength(1);
  expect(rows.filter(r=>r.role==='toolResult').at(-1)?.payload).toMatchObject({references:[{source:notes,ref_id:'meal'}]});
  expect(requests.at(-1)?.tools.map(t=>t.name).sort()).toEqual(['roll_test_dice','search_test_memory']);
  expect(requests).toHaveLength(4);
},20000);

it('uses a phone preset and contact thread without leaking the same contact between saves',async()=>{
  const {open,thread,plugins,requests,script,runtime,sessions,services,id,presets}=await mounted();
  const owner='test/phone',threadId='chat/mei',agentId='plugin:test/phone#story';
  const preset={...standard,id:'story',instructions:[{id:'who',content:'<%- providers["test/phone"].contact %>'}]};
  await plugins.install(await author(owner,{variables:['contact'],tools:[tool('message')]},phone,{},preset));
  services.resolve=presets.resolve;
  services.requireAvailable=presets.requireAvailable;
  sessions.create({id:'second',runtimeConfig:{apiModelConfigId:id,agentId:'narrative',provider:{}}});
  for(const sessionId of ['s','second']){
    runtime.createThread(sessionId,threadId);
    script.push('message_test_phone');
    const result=await runtime.getSessionRuntime(sessionId).run({threadId,input:'msg-'+sessionId,agentId},observer);
    expect(result.status).toBe('completed');
    expect(requests.at(-1)?.messages[0]?.content).toBe(threadId);
    expect((await plugins.data(owner).get({scope:'inbox',scopeId:sessionId,key:threadId}))?.value).toBe('msg-'+sessionId);
  }
  expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('"msg-s"');
  expect(thread.history({sessionId:'s',threadId}).reader.recent(1)[0]?.content).toEqual('msg-s');
  expect(open().target.runtimeConfig.agentId).toBe('story');
  expect(thread.tip({sessionId:'s',threadId:'main'})).toBeNull();
},20000);

it('publishes one source for UI and inference, serving two presets without mutating the existing target',async()=>{
  const {runtime,plugins,sessions,thread,requests,script,id,definition}=await mounted();
  const target={sessionId:'old',threadId:'main'};
  sessions.create({id:'old',runtimeConfig:{agentId:'story',apiModelConfigId:id,
    provider:{peer:{word:'theatre'},'sillyrealms/world':{word:'different'}}}});
  thread.create(target);
  const before=sessions.get('old');
  const owner='demo/test';
  const impl=`({provider:{
    variables(scope,ctx){
      if(ctx.agent||ctx.runtimeConfig.apiKey||ctx.runtimeConfig.worldId)throw Error('extra scope')
      return {name:ctx.runtimeConfig.provider.peer.word}
    },
    context(scope,ctx){
      return scope.input.includes('visit')?[{content:ctx.runtimeConfig.provider['sillyrealms/world'].word,retention:'history'}]:[]
    },
    tools:{note(){return {text:'observed'}},second(){throw Error('unselected')}}
  }})`;
  const installed=await plugins.install(await author(owner,{variables:['name'],context:true,tools:[tool('note'),tool('second')]},
    impl,{'components/Root.tsx':'export default ()=>null'},undefined,{
      components:[{id:'Stage',path:'components/Root.tsx'}],slots:[{id:'root',name:'Stage',slot:'header',component:'Stage'}]}));
  const rt=runtime.getSessionRuntime('old');
  expect(installed.enabled).toBe(true);
  expect(sessions.get('old')).toEqual(before);
  const view=await rt.prepare();
  expect(view.ui[owner]?.slots[0]?.component).toBe('Stage');
  expect(sessions.get('old')).toEqual({...before,runtimeConfig:{...before.runtimeConfig,ui:view.runtimeConfig.ui}});
  expect(thread.tip(target)).toBeNull();
  expect(definition.tools).toEqual([{provider:owner,name:'note'}]);
  for(const [i,agentId] of ['story','alternate'].entries()){
    script.push('note_demo_test');
    const result=await rt.run({agentId,input:i?'stay':'visit'},observer);
    expect(result.status).toBe('completed');
    expect(requests[2*i]!.tools.map(t=>t.name)).toEqual(['note_demo_test']);
    expect(requests[2*i]!.messages[0]?.content).toBe('theatre');
    expect(JSON.stringify(requests[2*i+1]!.messages)).toContain('observed');
  }
  const history=thread.history(target).reader.page({view:'full'}).items;
  expect(history.filter(r=>r.type==='context')).toMatchObject([{payload:{message:{content:'different'}}}]);
  expect(requests).toHaveLength(4);
},30000);
