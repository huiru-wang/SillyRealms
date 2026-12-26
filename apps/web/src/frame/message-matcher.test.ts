import {expect,it,vi,afterEach} from 'vitest';
import {MessageMatcher} from './message-matcher.js';
import type {MessageRule} from './rule.js';

const rule:MessageRule={id:'1',name:'Rule',description:'Rule',roles:['user'],pattern:'hello',replacement:{type:'markdown',text:'ok'}};
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('keeps distinct input, rule and pending-job limits and releases workers on cancellation',async()=>{
  const matcher=new MessageMatcher();
  let stopped=0;
  vi.stubGlobal('Worker',class{terminate(){stopped++;}});
  await expect(matcher.match('hi','user',Array(101).fill(rule))).rejects.toThrow('matcher.rulesLimit');
  await expect(matcher.match('汉'.repeat(350000),'user',[rule])).rejects.toThrow('matcher.inputLimit');
  const abort=new AbortController();
  const jobs=Array.from({length:104},(_,i)=>matcher.match('hi','user',[rule],i===5?abort.signal:undefined));
  const results=Promise.allSettled(jobs);
  await expect(matcher.match('hi','user',[rule])).rejects.toThrow('matcher.queueFull');
  abort.abort();
  const last=matcher.match('hi','user',[rule]);
  matcher.close();
  expect(stopped).toBe(4);
  expect((await results).every(r=>r.status==='rejected')).toBe(true);
  await expect(last).rejects.toThrow('matcher.closed');
});
it('terminates a slow rule, resumes with the remainder, and discards stale worker events',async()=>{
  vi.useFakeTimers();
  const calls:MessageRule[][]=[];
  let stopped=0;
  vi.stubGlobal('Worker',class{
    onmessage?:(e:{data:unknown})=>void;
    constructor(){setTimeout(()=>this.onmessage?.({data:{type:'ready'}}),1);}
    postMessage({rules}:{rules:MessageRule[]}){
      calls.push(rules);
      this.onmessage?.({data:{type:'rule-start',index:0}});
      setTimeout(()=>this.onmessage?.({data:{type:rules.length===1?'result':'error',matches:[]}}),rules.length===1?10:55);
    }
    terminate(){stopped++;}
  });
  const matcher=new MessageMatcher();
  const pending=matcher.match('hi','user',[rule,{...rule,id:'2'}]);
  await vi.advanceTimersByTimeAsync(80);
  expect(await pending).toEqual({warning:true,matches:[]});
  expect(calls.map(r=>r.map(i=>i.id))).toEqual([['1','2'],['2']]);
  expect(stopped).toBe(2);
  expect(vi.getTimerCount()).toBe(0);
  matcher.close();
});
