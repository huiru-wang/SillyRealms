import {it,expect} from 'vitest';
import {groupHistory} from './history.js';
import {old,call} from '../testing/fixture.js';
import type {HistoryEntry} from '../history.js';
import {bind,type Scope} from '../provider.js';
import type {Diagnostic} from '../model.js';

it('checks pairs across page boundaries',()=>{
  const first:HistoryEntry={...old(1,0),type:'message',status:'complete',role:'assistant',payload:{message:call('A','B')}};
  const rest=['A','B'].map((toolName,i):HistoryEntry=>({...old(i+2,0),type:'message',role:'toolResult',status:null,
    payload:{message:{role:'toolResult',toolName,toolCallId:'call'+i,timestamp:1,content:[],isError:false}}}));
  expect([...groupHistory([[first],[rest[0]!],[rest[1]!]])]).toMatchObject([{first:'old1',last:'old3'}]);
  expect(()=>[...groupHistory([[first],rest.slice(1)])]).toThrow('HISTORY_INCOMPLETE');
});

it('isolates timed out providers and never exposes write handles',async()=>{
  const scope:Scope={executionId:'id',mode:'execute',input:'hi',signal:new AbortController().signal,
    model:{id:'m',contextWindow:100,maxTokens:10,reasoning:false},definition:{name:'d',id:'d',tools:[],providers:['p']}};
  // @ts-expect-error A provider cannot write to the transcript.
  expect(scope.record).toBeUndefined();
  // @ts-expect-error The scope has only public model information.
  expect(scope.model.request).toBeUndefined();
  const diagnostics:Diagnostic[]=[];
  const {invoke}=bind(scope,[],diagnostics,10);
  const result=await invoke({id:'p',context:()=>[]},'context',()=>new Promise(resolve=>setTimeout(()=>resolve('late'),100)));
  expect(result).toBeUndefined();
  expect(diagnostics).toMatchObject([{method:'context',status:'timeout'}]);
});
