import {expect,it,vi} from 'vitest';
import {createState} from '@sillyrealms/server/testing';
import {card,choice,world,json,local,global} from './fixtures/world.js';
it('distinguishes absent values and null, applies valid edits in order and isolates state from active writes',async()=>{
  const {library,saves,state,events,thread,sessions}=await world();
  await library.import(json(card()));
  const a=saves.create(choice).sessionId,b=saves.create(choice).sessionId;
  const before=sessions.get(a);
  const lease=thread.acquire({sessionId:a,threadId:'main'},'r',new AbortController().signal);
  const query=(id:string,paths:string[])=>state.query(id,{target:local,paths});
  expect(query(a,[])).toEqual([]);
  expect(query(a,['bad','values.x[0]','values.x[1]'])).toEqual([{path:'bad'},{path:'values.x[0]',value:null},{path:'values.x[1]',value:false}]);
  expect(()=>query(a,['values.x.0'])).toThrow('INVALID_STATE_PATH');
  const rows=state.update(a,{target:local,updates:[{path:'hp',value:8},{path:'hp',value:50},{path:'values.x[1]',value:true},
    {path:'hp',value:8},{path:'values.x[9]',value:null},{path:'hp',value:6},{path:'values.x.0',value:2}]});
  expect(rows.map(r=>r.success)).toEqual([true,false,true,true,true,true,false]);
  expect(rows[1]).toMatchObject({stateScope:'session',statePath:'hp',errorCode:'STATE_OUT_OF_RANGE'});
  expect(query(a,['hp','values.x[1]']).map(r=>r.value)).toEqual([6,true]);
  expect(query(b,['hp'])[0]?.value).toBe(9);
  state.update(a,{target:global,updates:[{path:'night',value:true}]});
  expect(state.query(b,{target:global})).toEqual([{path:'night',value:true}]);
  expect(library.get('demo').revision).toBe(1);
  expect(events.filter(e=>e.name==='state.changed').map(e=>e.data.value)).toEqual([8,true,6,true]);
  expect(sessions.get(a)).toEqual(before);
  lease.release();
  saves.remove(a);
  expect(()=>query(a,[])).toThrow('WORLD_SESSION_NOT_FOUND');
});
it('publishes after commit and a failing listener cannot revert another edit',async()=>{
  const {state,library,saves,store}=await world();
  await library.import(json(card()));
  const id=saves.create(choice).sessionId;
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const observed:number[]=[];
  const editor=createState(store,()=>{
    observed.push(Number(state.query(id,{target:local,paths:['hp']})[0]?.value));
    state.update(id,{target:local,updates:[{path:'values.x[1]',value:true}]});
    throw Error('FAIL');
  });
  editor.update(id,{target:local,updates:[{path:'hp',value:2},{path:'hp',value:3}]});
  expect(observed).toEqual([2,3]);
  expect(state.query(id,{target:local,paths:['values.x[1]']})[0]?.value).toBe(true);
  expect(log).toHaveBeenCalledTimes(2);
  log.mockRestore();
});
it('reads committed values after reopening the database without any plugin host or model',async()=>{
  const {createWorldStore,openDatabase}=await import('@sillyrealms/server/testing');
  const {root,db,state,library,saves}=await world();
  const plain=card();
  Reflect.deleteProperty(plain.data.publication,'update_url');
  await library.import(json(plain));
  expect((await library.versions.refresh('demo')).updateStatus).toBe('no_source');
  const id=saves.create(choice).sessionId;
  state.update(id,{target:local,updates:[{path:'hp',value:1}]});
  db.close();
  const reopened=openDatabase({root});
  try {
    const fresh=createState(createWorldStore(reopened));
    expect(fresh.query(id,{target:local,paths:['hp']})).toEqual([{path:'hp',value:1}]);
  }finally{reopened.close();}
});

it('rejects run targets at both legacy snapshot entry points',async()=>{
  const {state,library,saves,store}=await world();
  await library.import(json(card()));
  const {sessionId}=saves.create(choice);
  for(const id of [sessionId,{worldId:'demo'}]){
    const target={scope:'run'};
    expect(()=>store.saves.state(id,'run' as never)).toThrow();
    expect(()=>store.saves.write(id,'demo','run' as never,'night',true)).toThrow();
    expect(()=>state.query(id,{target})).toThrow();
    expect(()=>state.update(id,{target,updates:[{path:'night',value:true}]})).toThrow();
    expect(state.query(id,{target:global})[0]?.value).toBe(false);
  }
});
