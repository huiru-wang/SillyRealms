import {expect,it,vi} from 'vitest';
import type {Client} from '../transport/http.js';
import {session} from './session.js';

it('orders expansion writes across mounts and lets a later choice survive a failed save',async()=>{
  let rejectFirst!:(reason:Error)=>void;
  const first=new Promise<void>((_,reject)=>{rejectFirst=reject;});
  const call=vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error('prepare reached'));
  const client={call} as unknown as Client;
  const old=new AbortController();
  const api=session(client,'s',old.signal);
  const opening=api.saveExpansion('storyRunAsideExpanded',true);
  const closing=api.saveExpansion('storyRunAsideExpanded',false);
  old.abort();
  const reenter=session(client,'s',new AbortController().signal).prepare({enter:true});
  await Promise.resolve();
  expect(call.mock.calls).toEqual([['/sessions/s','PATCH',{storyRunAsideExpanded:true},{keepalive:true}]]);
  rejectFirst(Error('offline'));
  await expect(opening).rejects.toThrow('offline');
  await closing;
  await expect(reenter).rejects.toThrow('prepare reached');
  expect(call.mock.calls[1]).toEqual(['/sessions/s','PATCH',{storyRunAsideExpanded:false},{keepalive:true}]);
  expect(call.mock.calls[2]?.[0]).toBe('/sessions/s/ui/prepare');
});
