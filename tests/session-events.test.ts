import {test,expect} from 'vitest';
import {readSessionEvent} from '@sillyrealms/contracts/session-events';

test('strict event dictionary, target and media namespace',()=>{
  const sessionId='s',threadId='main',runId='r',timestamp=4;
  const thread={sessionId,threadId};
  const run={...thread,runId,timestamp,model:null,provider:null};
  const message={id:'m',role:'user',timestamp,status:'complete',content:'我'};
  const tool={afterMessageId:'m',assistantEntryId:'m',toolCallId:'c',assistantSeq:3,order:0,label:'read',summary:''};
  const media={sessionId,invocationId:'i',ownerId:'a/b',ownerKind:'plugin',componentId:'v',seq:1,timestamp};
  const saved={...run,tipEntryId:'m',savedMessageIds:['m']};
  const entries:Record<string,object>={
    'session.created':{sessionId,timestamp,tipEntryId:'m',opening:{threadId,runId,message:{...message,role:'assistant'}}},
    'session.configuration.updated':{sessionId},'thread.created':thread,'thread.deleted':thread,
    'run.deleted':{...thread,deletedRunId:runId,latestRunId:null,tipEntryId:null,timestamp},
    'run.created':{...run,tipEntryId:'m',messages:[message]},
    'run.summarizing':run,'run.summarized':{...run,entryId:'x'},
    'run.delta':{...run,messageId:'m',offset:0,status:'streaming',reasoningOffset:0,
      messages:[{role:'assistant',delta:{content:'我',reasoning_content:'思考'}}]},
    'run.tool':{...run,tool:{...tool,status:'success',resultEntryId:'k'}},
    'run.usage':{...run,usage:{inputTokens:2,outputTokens:3,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:5,complete:true}},
    'run.completed':saved,'run.stopped':{...saved,stop_reason:'cancelled'},
    'state.changed':{scope:'global',path:'x',value:null},'storage.error':{...thread,runId,errorCode:'SETTLEMENT_FAILED'},
  };
  const phases:Record<string,object>={};
  for(const op of ['image','tts'])Object.assign(phases,{
    [op+'.created']:media,[op+'.persisted']:{...media,assets:['a']},
    [op+'.stopped']:{...media,code:'CANCELLED',reason:'cancelled'},
    [op+'.completed']:{...media,result:op==='image'?{images:['a']}:{audio:'a'}},
  });
  for(const [event,data] of Object.entries(phases)){
    const notice={provider:'a/b',event,data};
    expect(readSessionEvent(notice,sessionId)).toEqual(notice);
    for(const provider of ['world','platform','other/plugin'])
      expect(()=>readSessionEvent({...notice,provider},sessionId)).toThrow();
    expect(()=>readSessionEvent(notice,'other')).toThrow();
    const world={provider:'sillyrealms/world',event,data:{...data,ownerKind:'world',ownerId:'demo'}};
    expect(readSessionEvent(world,sessionId)).toEqual(world);
    expect(()=>readSessionEvent({...world,provider:'a/b'},sessionId)).toThrow();
    for(const field of Object.keys(data)){
      const broken={...data} as Record<string,unknown>;
      delete broken[field];
      expect(()=>readSessionEvent({...notice,data:broken},sessionId),event+' '+field).toThrow();
    }
  }
  for(const [name,value] of Object.entries(entries)){
    expect(readSessionEvent({provider:'platform',event:name,data:JSON.parse(JSON.stringify(value))},sessionId)).toEqual({provider:'platform',event:name,data:value});
    expect(()=>readSessionEvent({provider:'platform',event:name,data:{...value,sessionId:'other'}},sessionId)).toThrow();
    for(const field of Object.keys(value)){
      const broken={...value} as Record<string,unknown>;
      delete broken[field];
      expect(()=>readSessionEvent({provider:'platform',event:name,data:broken},sessionId),name+' '+field).toThrow();
    }
  }
  expect(()=>readSessionEvent({provider:'platform',event:'world.tts.created',data:media},sessionId)).toThrow();
  expect(()=>readSessionEvent({provider:'platform',event:'run.summarized',data:{...run,entryId:null}},sessionId)).toThrow();
});

test('binds extensions by source and session without guessing the schema from the name',()=>{
  const data={sessionId:'s',threadId:'main',runId:'r',timestamp:10,payload:{version:2,provider:'platform',sessionId:'other'}};
  const valid={provider:'demo/test',event:'state.changed',data};
  for(const provider of ['sillyrealms/world','demo/test','another/quest']){
    for(const event of ['state.changed','session.deleted','trace.changed','run.completed','image.created','my-quest.step_2']){
      const notice={provider,event,data};
      expect(readSessionEvent(notice,'s')).toEqual(notice);
    }
  }
  const state={scope:'session',path:'money',value:4};
  for(const bad of [
    {event:valid.event,data:state},{event:valid.event,data},{...valid,provider:'platform'},{...valid,data:state},
    {...valid,sessionId:'s'},...['',null,'demo','world','platform/','a/b/c','World','demo/a\n'].map(provider=>({...valid,provider})),
    ...['','a/b','a.b/c','.a','a.','a..b','A','a\nb','a\n','a/b.image.completed'].map(event=>({...valid,event})),
    ...[{sessionId:'other'},{sessionId:undefined},{threadId:undefined},{runId:''},{timestamp:-1},{payload:[]},{payload:null},
      {payload:{bad:Infinity}},{provider:'platform'}].map(patch=>({...valid,data:{...data,...patch}}))
  ])expect(()=>readSessionEvent(bad,'s')).toThrow();
  expect(()=>readSessionEvent(valid,'other')).toThrow();
  expect(()=>readSessionEvent({provider:'platform',event:'a/b.image.completed',data},'s')).toThrow();
});
