import {expect,expectTypeOf,it} from 'vitest';
import {environment,observer} from '../fixtures/session-sources.js';

it('only calls UI once per live source per view, even when all inference providers are absent',async()=>{
  const {sessions,runtime,thread,id,source,order,requests,definition}=await environment();
  Object.assign(definition,{providers:[],tools:[]});
  const register=(key:string)=>runtime.register(key,{source:source(key,[])});
  const vn=register('test/vn');
  register('test/atlas');
  const sessionId='later';
  sessions.transaction(()=>{
    sessions.create({id:sessionId,runtimeConfig:{provider:{},agentId:'story',apiModelConfigId:id}});
    thread.create({sessionId,threadId:'main'});
  });
  const open=()=>runtime.getSessionRuntime(sessionId);
  const view=async(sources:string[])=>{
    const before=order('ui').length;
    const desc=await open().prepare();
    type Business='worldId'|'userCharacterId'|'openingId'|'world'|'characters'|'apiKey';
    type Top=keyof typeof desc|keyof typeof desc.runtimeConfig|keyof ReturnType<typeof open>['target'];
    expectTypeOf<Extract<Business,Top>>().toEqualTypeOf<never>();
    expect(order('ui').slice(before).sort()).toEqual(sources);
    expect(Object.keys(desc.ui).sort()).toEqual(sources);
  };
  const both=['test/atlas','test/vn'];
  const target={providerId:'test/vn',id:'button'};
  expect(order('ui')).toEqual([]);
  await view(both);
  runtime.patch(sessionId,{ui:{op:'component.enabled',target,enabled:false}});
  expect(order('ui')).toHaveLength(2);
  await view(both);
  expect(requests).toEqual([]);
  await open().run({input:'line'},observer);
  await open().execute({agentId:'story',input:'temp'});
  await open().complete({messages:[{role:'user',content:'direct'}]});
  expect(order('bind')).toEqual([]);
  expect(requests).toHaveLength(3);
  expect(requests.every(q=>q.tools.length===0)).toBe(true);
  expect(order('ui')).toHaveLength(4);
  const before=sessions.get(sessionId);
  vn();
  await view(['test/atlas']);
  expect(open().target.runtimeConfig.ui.components).toContainEqual({...target,enabled:false});
  register('test/vn');
  await view(both);
  expect(sessions.get(sessionId)).toEqual(before);
  expect(requests).toHaveLength(3);
});

it('checks old write ownership before a host explicitly reuses a deleted session identifier',async()=>{
  const {sessions,runtime,thread,target}=await environment();
  const {sessionId}=target;
  const {runtimeConfig}=sessions.get(sessionId);
  runtime.createThread(sessionId,'phone');
  runtime.removeThread(sessionId,'phone');
  expect(()=>runtime.removeThread(sessionId,'main')).toThrow('MAIN_THREAD_REQUIRED');
  const lease=thread.acquire(target,'old',new AbortController().signal);
  sessions.remove(sessionId);
  const restore=()=>sessions.transaction(()=>{
    if(thread.host.hasLease(sessionId))throw Error('WRITE_PENDING');
    sessions.create({id:sessionId,runtimeConfig:{agentId:runtimeConfig.agentId,apiModelConfigId:runtimeConfig.apiModelConfigId,provider:{}}});
    thread.create(target);
  });
  expect(restore).toThrow('WRITE_PENDING');
  expect(()=>sessions.get(sessionId)).toThrow();
  lease.release();
  restore();
  expect(()=>lease.record.accept({executionId:'old',agentId:'story',target:lease.history.target,contexts:[],
    input:{role:'user',content:'late',timestamp:1}})).toThrow('LEASE_EXPIRED');
  expect(thread.tip(target)).toBeNull();
  expect((await runtime.getSessionRuntime(sessionId).run({input:'new'},observer)).status).toBe('completed');
});
