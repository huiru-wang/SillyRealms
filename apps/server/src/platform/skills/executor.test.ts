import {it,expect} from 'vitest';
import {scheduler} from './executor.js';

it('runs two different instances, serializes one owner and removes cancelled waiters',async()=>{
  const schedule=scheduler(),controller=new AbortController(),other=new AbortController();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;}),started:string[]=[];
  const job=(id:string,signal=controller.signal)=>schedule(id,signal,async()=>{
    started.push(id);
    await gate;
    return id;
  });
  const one=job('a'),cancelled=job('a',other.signal),two=job('b'),three=job('c');
  await Promise.resolve();
  expect(started).toEqual(['a','b']);
  other.abort();
  await expect(cancelled).rejects.toThrow();
  const queue=Array.from({length:16},()=>job('a'));
  expect(await job('a')).toEqual({status:'busy'});
  const remaining=Array.from({length:47},(_,i)=>job('waiting'+i));
  expect(await job('overflow')).toEqual({status:'busy'});
  release();
  await Promise.all([one,two,three,...queue,...remaining]);
  expect(started.slice(0,3)).toEqual(['a','b','c']);
  expect(started.filter(id=>id==='a')).toHaveLength(17);
  expect(await job('a')).toBe('a');
});
