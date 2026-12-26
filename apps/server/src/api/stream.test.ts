import {it,expect} from 'vitest';
import {subscriptions} from './subscriptions.js';
import {events} from './stream.js';
it('slow reader detaches without affecting other subscriptions or replaying history',async()=>{
  const hub=subscriptions();
  let received=0,released=0;
  hub.listen('other',()=>{throw Error();});
  hub.listen('s',()=>{received++;});
  const source=events(new AbortController().signal,send=>{
    const off=hub.listen('s',notice=>send('session.event',notice));
    return ()=>{off();released++;};
  });
  for(let i=0;i<400;i++)hub.publish('run.delta',{sessionId:'s',i});
  expect(received).toBe(400);
  expect(released).toBe(1);
  expect((await source.text()).split('event: ').length).toBe(256);
  hub.listen('s',()=>{received++;});
  expect(received).toBe(400);
});
