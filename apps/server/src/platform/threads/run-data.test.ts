import {it,expect} from 'vitest';
import {database,t,other,lease,start,finish,admission} from './testing/database.js';

it('commits only validated providers with the run and rolls back on admission errors',async()=>{
  const {threads:s,db}=await database();
  const l=lease(s);
  const data=l.runData('plugin/a','a');
  data.set('scene',1);
  l.runData('plugin/b','b').set('scene',2);
  expect(s.runs(t).items).toEqual([]);
  const input={...admission(l),contextProviders:['a']};
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT,'fault'); END");
  expect(()=>l.record.accept(input)).toThrow('fault');
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
  expect(s.runs(t).items).toEqual([]);
  db.exec('DROP TRIGGER fail');
  l.record.accept(input);
  expect(()=>data.set('scene',3)).toThrow('ADMISSION_CLOSED');
  expect(s.runData(t,l.runId,'plugin/a').get('scene')?.value).toBe(1);
  expect(s.runData(t,l.runId,'plugin/b').get('scene')).toBeNull();
  finish(l);
  expect(()=>data.set('scene',3)).toThrow('LEASE_EXPIRED');
});

it('pages by run order within the bound window, key, owner and thread',async()=>{
  const {threads:s}=await database();
  const ns='plugin/a',key='scene';
  const write=(runId:string,owner=ns,target=t)=>{
    finish(start(s,runId,target));
    s.runData(target,runId,owner).set(key,runId);
  };
  write('r1');
  write('r2','plugin/b');
  write('other',ns,other);
  write('r3');
  const window=s.history(t),data=window.runData(ns);
  write('new');
  s.runData(t,'r1',ns).set(key,'updated');
  const first=data.page({key,limit:1});
  expect(first.items).toEqual([{runId:'r3',key,value:'r3',version:1}]);
  const cursor=first.cursor!;
  expect(data.page({key,cursor})).toEqual({items:[{runId:'r1',key,value:'updated',version:2}]});
  expect(()=>data.get(key,'new')).toThrow('INVALID_RUN');
  expect(()=>data.get(key,'other')).toThrow();
  expect(()=>window.runData('plugin/b').page({key,cursor})).toThrow('INVALID_CURSOR');
  expect(()=>s.history(t).runData(ns).page({key,cursor})).toThrow('INVALID_CURSOR');
  expect(()=>data.page({key,limit:101})).toThrow('INVALID_PAGE');
  s.deleteTail(t);
  s.deleteTail(t);
  expect(()=>data.page({key})).toThrow('INVALID_WINDOW');
});

it('drops the entire draft when cancelled before admission and starts the next run empty',async()=>{
  const {threads:s}=await database();
  const controller=new AbortController();
  const l=s.acquire(t,'cancelled',controller.signal);
  const data=l.runData('plugin/a','a');
  data.set('scene',{floor:4});
  controller.abort(Error('cancelled'));
  expect(()=>data.get('scene')).toThrow('cancelled');
  expect(()=>l.record.accept({...admission(l),contextProviders:['a']})).toThrow('cancelled');
  l.release();
  expect(s.runs(t).items).toEqual([]);
  const next=lease(s,'next');
  const fresh=next.runData('plugin/a','a');
  expect(fresh.get('scene')).toBeNull();
  expect(fresh.page({key:'scene'})).toEqual({items:[]});
  next.record.accept({...admission(next),contextProviders:['a']});
  finish(next);
  expect(s.runData(t,'next','plugin/a').get('scene')).toBeNull();
});

it('merges variable drafts with only accepted context changes once per key',async()=>{
  const {threads:s,db}=await database();
  const l=lease(s);
  for(const owner of ['kept','discarded']){
    const a=l.runData(owner,owner,'variables'),b=l.runData(owner,owner,'context');
    a.set('x','A',0);
    a.set('remove',0);
    expect(b.get('x')).toMatchObject({value:'A',version:1});
    expect(b.set('x','B',1).version).toBe(2);
    expect(b.delete('remove',1)).toBe(true);
    expect(b.get('remove')).toBeNull();
    expect(a.get('x')?.value).toBe('A');
  }
  expect(s.runs(t).items).toEqual([]);
  l.record.accept({...admission(l),contextProviders:['kept']});
  finish(l);
  expect(s.runData(t,l.runId,'kept').get('x')).toMatchObject({value:'B',version:2});
  expect(s.runData(t,l.runId,'kept').get('remove')).toBeNull();
  expect(s.runData(t,l.runId,'discarded').get('x')).toMatchObject({value:'A',version:1});
  expect(db.prepare('SELECT version FROM run_data').all()).toHaveLength(3);
});
it('rebinds a completed run without its lease, excluding later runs and rejecting deleted targets',async()=>{
  const {threads:s}=await database();
  const previous=start(s,'prior');finish(previous);
  s.runData(t,'prior','ns').set('x','prior');
  const first=start(s,'first');
  const through=first.history.target.throughEntryId;
  finish(first);
  const signal=new AbortController().signal;
  const data=s.runData(t,'first','ns').withHistory(through,signal);
  const next=start(s,'next');
  expect(data.set('x',1,0).version).toBe(1);
  expect(()=>data.set('x',2,0)).toThrow('VERSION_CONFLICT');
  expect(()=>data.get('x','next')).toThrow('INVALID_RUN');
  expect(data.page({key:'x'}).items.map(x=>x.runId)).toEqual(['prior']);
  expect(s.runData(t,'next','ns').get('x')).toBeNull();
  finish(next);
  s.deleteTail(t);s.deleteTail(t);
  expect(()=>data.page({key:'x'})).toThrow();
  expect(()=>data.set('x',2)).toThrow();
});

it('shares a lazy history window for all reads in one callback and handles an empty anchor',async()=>{
  const {threads:s}=await database();
  const empty=lease(s,'first');
  const anchor=empty.history.target.throughEntryId;
  empty.record.accept(admission(empty));finish(empty);
  const cancel=new AbortController();
  const data=s.runData(t,'first','p').withHistory(anchor,cancel.signal);
  data.set('x',1);
  expect(data.page({key:'x'}).items).toEqual([]);
  finish(start(s,'second'));
  s.runData(t,'second','p').set('x',2);
  const third=start(s,'third');
  const before=third.history.target.throughEntryId;
  finish(third);
  const rows=s.runData(t,'third','p').withHistory(before,cancel.signal);
  const page=rows.page({key:'x',limit:1});
  expect(page.items[0]?.value).toBe(2);
  data.set('x',3);
  expect(rows.page({key:'x',cursor:page.cursor!}).items[0]?.value).toBe(3);
  expect(()=>s.runData(t,'third','p').withHistory(before,cancel.signal).page({key:'x',cursor:page.cursor!})).toThrow('INVALID_CURSOR');
  cancel.abort();
  expect(()=>rows.set('x',2)).toThrow();
});

it('shares submit writes with variables, then follows the same target after admission and release',async()=>{
  const {threads:s}=await database();
  const ns='plugin/a',first=lease(s,'one');
  const signal=new AbortController();
  const hook=first.hookData(ns,'a',signal.signal);
  hook.set('x','start',0);
  expect(s.runs(t).items).toEqual([]);
  const variables=first.runData(ns,'a','variables');
  expect(variables.get('x')?.value).toBe('start');
  variables.set('x','prepared',1);
  const context=first.runData(ns,'a','context');
  context.set('x','accepted',2);
  expect(()=>hook.set('x','racing',2)).toThrow('VERSION_CONFLICT');
  first.record.accept({...admission(first),contextProviders:['a']});
  expect(hook.get('x')).toMatchObject({value:'accepted',version:3});
  expect(hook.set('x','running',3).version).toBe(4);
  finish(first);
  finish(start(s,'two'));
  expect(hook.set('x','late',4).version).toBe(5);
  expect(s.runData(t,'two',ns).get('x')).toBeNull();
  expect(hook.page({key:'x'}).items).toEqual([]);
  expect(()=>hook.get('x','two')).toThrow();
  signal.abort();
  expect(()=>hook.delete('x')).toThrow();
  const other=first.hookData(ns,'a',new AbortController().signal);
  s.deleteTail(t);s.deleteTail(t);
  expect(()=>other.set('x','deleted')).toThrow();
  expect(()=>other.page({key:'x'})).toThrow();
});
it('never attaches submit drafts if admission rolls back or the lease expires',async()=>{
  const {threads:s,db}=await database();
  const l=lease(s);
  const hook=l.hookData('plugin/test','test',new AbortController().signal);
  hook.set('k',42);
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT,'fault'); END");
  expect(()=>l.record.accept(admission(l))).toThrow('fault');
  l.release();
  expect(()=>hook.set('k',41)).toThrow();
  expect(db.prepare('SELECT * FROM run_data').all()).toEqual([]);
});
