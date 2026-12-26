import {expect,it} from 'vitest';
import {liveTextStart,merge,reduce} from './history.js';
import type {Message,Delta,RunPage} from '@sillyrealms/contracts/session-events';
import {matchMessage} from './message-matching.js';
import {readView,methods,outgoing,incoming} from '@sillyrealms/contracts/frame';

const delta=(offset:number,content:string,reasoningOffset=0,thought=''):Delta=>({offset,reasoningOffset,messageId:'m',status:'streaming',
  messages:[{role:'assistant',delta:{content,reasoning_content:thought}}]});
it('handles replay, gaps, UTF16 and independent reasoning, then seals the message',()=>{
  const base:Message={id:'m',content:'小馆开门',timestamp:1,status:'streaming',role:'assistant',reasoning_content:'好🧠'};
  const d=delta(2,'开门迎客',3,'啊');
  const added=merge(base,d,2)!;
  expect(liveTextStart(base)).toBeUndefined();
  expect(liveTextStart(added)).toBe(base.content.length);
  expect(liveTextStart(merge(added,delta(6,'。'),2)!)).toBe(base.content.length);
  expect(liveTextStart(merge(base,delta(2,'开门'),2)!)).toBeUndefined();
  expect(liveTextStart({...added})).toBeUndefined();
  expect(added).toMatchObject({content:'小馆开门迎客',reasoning_content:'好🧠啊'});
  expect(merge(added,d,3)).toEqual(added);
  expect(merge(added,delta(9,'x'),3)).toBeNull();
  const done=merge(added,{...d,status:'complete',messages:[{...d.messages[0],snapshot:{content:'小馆开门迎客。'}}]},3)!;
  expect(liveTextStart(done)).toBeUndefined();
  expect(merge(done,delta(7,'!'),3)).toBe(done);
});
it('ignores secondary threads and replays overlapping main run events only once',()=>{
  const page:RunPage={activeRunId:null,tipEntryId:null,items:[],nextCursor:null,hasMore:false};
  const data={threadId:'main',sessionId:'s',timestamp:4,runId:'r',model:null,provider:null};
  const fresh={...data,tipEntryId:'u',messages:[{id:'u',timestamp:4,content:'?',role:'user',status:'complete'}]} as const;
  const missing:string[]=[];
  const reload=(id:string)=>missing.push(id);
  expect(reduce(page,{provider:'platform',event:'run.created',data:{...fresh,threadId:'other'}},'n',reload)).toBe(page);
  let p=reduce(page,{provider:'platform',event:'run.created',data:fresh},'n',reload);
  for(const item of [delta(0,'小馆开门'),delta(2,'开门迎客'),delta(2,'开门迎客'),delta(9,'gap')]){
    p=reduce(p,{provider:'platform',event:'run.delta',data:{...data,...item}},'n',reload);
  }
  expect(missing).toEqual(['r']);expect(p.items[0]?.messages[1]?.content).toBe('小馆开门迎客');
  p=reduce(p,{provider:'platform',event:'run.completed',data:{...data,tipEntryId:'m',savedMessageIds:['m']}},'n',reload);
  expect(p.activeRunId).toBeNull();
  expect(reduce(p,{provider:'platform',event:'run.delta',data:{...data,...delta(6,'!')}},'n',reload)).toBe(p);
});
it('rejects invalid RPC shapes, cross-target requests and legacy configuration',()=>{
  const v={sessionId:'s',title:'小馆开门',runtimeConfig:{ui:{components:[],messageRules:[]},provider:{},agentId:'demo/a#scene',apiModelConfigId:null,thinkingLevel:null,fontSize:16},
    effectiveAgentId:null,main:{threadId:'main',tipEntryId:null,latestRunId:null,activeRun:null}};
  expect(readView(v,'s')).toEqual(v);
  expect(()=>readView(v,'other')).toThrow();
  expect(()=>readView({...v,runtimeConfig:{...v.runtimeConfig,openingId:'xyz'}},'s')).toThrow();
  const notification={type:'notification',event:'state.changed',data:{scope:'session',path:'hp',value:1}};
  expect(incoming.safeParse({...notification,provider:'platform'}).success).toBe(true);
  expect(incoming.safeParse({type:'ui.locate',target:null}).success).toBe(true);
  expect(incoming.safeParse({type:'ui.locate',target:null,pick:true}).success).toBe(false);
  expect(outgoing.safeParse({type:'ui.picked',target:null}).success).toBe(false);
  for(const rejected of [notification,{...notification,provider:null},{...notification,provider:'demo/test',event:'bad/name'}])
    expect(incoming.safeParse(rejected).success).toBe(false);
  expect(methods['agent.run'].safeParse({input:'x',tools:['foo']}).success).toBe(false);
  expect(methods['agent.run'].safeParse({input:'x',providers:[],sessionId:'other'}).success).toBe(false);
  expect(outgoing.safeParse({type:'call',scope:'x',id:'x',method:'plugin.install',input:{}}).success).toBe(false);
  expect(methods['plugin.get'].safeParse({scope:'a',scopeId:'',key:'x',ownerId:'x'}).success).toBe(false);
});
it('matches role and groups and skips conflicting replacements',()=>{
  const rule={name:'one',description:'match',roles:['assistant' as const],pattern:'hi (.+)',id:'one',replacement:{type:'component' as const,component:'Card'}};
  expect(matchMessage('hi Bob','assistant',[rule,{...rule,id:'two'}])).toMatchObject([{groups:['Bob'],ruleId:'one'}]);
  expect(matchMessage('hi Bob','user',[rule])).toEqual([]);
});

it('ignores a late run read, old pagination and duplicate delete after a replacement starts',async()=>{
  const {state}=await import('./state.js');
  let resolve!:(v:unknown)=>void;
  const promise=new Promise<unknown>(done=>{resolve=done;});
  const view=readView({sessionId:'s',title:null,runtimeConfig:{ui:{components:[],messageRules:[]},provider:{},agentId:'n',apiModelConfigId:null,thinkingLevel:null,fontSize:16},
    effectiveAgentId:'n',main:{threadId:'main',tipEntryId:'u',latestRunId:'r',activeRun:null}},'s');
  const page:RunPage={items:[],activeRunId:null,tipEntryId:null,nextCursor:'earlier',hasMore:true};
  const message={id:'u',timestamp:1,content:'hello',role:'user',status:'complete'} as const;
  const data={sessionId:'s',threadId:'main',runId:'r',timestamp:1,model:null,provider:null,tipEntryId:'u',messages:[message]} as const;
  const initial=reduce(page,{provider:'platform',event:'run.created',data},'n',()=>{});
  const deleted={sessionId:'s',threadId:'main',deletedRunId:'r',tipEntryId:null,latestRunId:null,timestamp:3};
  const store=state({kind:'session',api:'/',locale:'en',stage:{view:{...view,ui:{}}},storyExpansion:{storyAfterExpanded:true,storyRunAsideExpanded:false},layouts:[],history:initial,draft:{text:'keep',revision:0}},
    {send:()=>{},invoke:async<T>(_scope:string,method:string)=>{
      if(method==='runs.delete')return deleted as T;
      await promise;
      return (method==='runs.query'?{...initial,nextCursor:null,hasMore:false}:initial.items[0]) as T;
    }});
  store.notify({provider:'platform',event:'run.completed',data:{sessionId:'s',threadId:'main',runId:'r',timestamp:2,model:null,provider:null,tipEntryId:'u',savedMessageIds:['u']}});
  const earlier=store.runtime.earlier();
  await store.runtime.invoke('platform','runs.delete',{threadId:'main'});
  expect(store.runtime.read().latestRunId).toBeNull();
  store.notify({provider:'platform',event:'run.created',data:{...data,runId:'new',tipEntryId:'v'}});
  store.notify({provider:'platform',event:'run.deleted',data:deleted});
  store.notify({provider:'platform',event:'run.created',data:data});
  resolve(null);
  await earlier;
  expect(store.runtime.history().items.map(r=>r.id)).toEqual(['new']);
  expect(store.runtime.history().tipEntryId).toBe('v');
  expect(store.runtime.draft().text).toBe('keep');
});
