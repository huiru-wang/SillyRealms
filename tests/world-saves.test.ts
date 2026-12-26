import {it,expect,vi} from 'vitest';
import {groupList} from '@sillyrealms/server/testing';
import {world,card,runCard,choice,json} from './fixtures/world.js';

it('opens an author message only, using empty UI and empty model',async()=>{
  const {library,saves,thread,sessions,events,vault}=await world();
  await library.import(json(card()));

  const {sessionId}=saves.create(choice);
  expect(sessions.get(sessionId)).toMatchObject({title:'Start',runtimeConfig:{provider:{'sillyrealms/world':choice},
    agentId:'narrative',apiModelConfigId:null}});
  expect(sessions.get(sessionId).runtimeConfig.ui).toEqual({components:[],messageRules:[]});
  expect(events.map(e=>e.name)).toEqual(['session.created']);
  expect(thread.runs({sessionId,threadId:'main'}).items).toMatchObject([{origin:'opening',usage:{totalTokens:0},
    messages:[{role:'assistant',content:'Hello Player'}]}]);
  expect(saves.update(sessionId,{title:null,fontSize:19})).toMatchObject({title:null,runtimeConfig:{fontSize:19}});
  expect(events.at(-1)?.name).toBe('session.configuration.updated');
  for(const patch of [{userCharacterId:'other'},{openingId:'bad'},{userCharacterId:'bad'},{runtimeConfig:{provider:{}}},
    {runtimeConfig:{agentId:'missing'}},{stage:{kind:'world'}}])expect(()=>saves.create({...choice,...patch})).toThrow();
  expect(vault.reads).toBe(0);
  saves.remove(sessionId);
  expect(thread.list(sessionId).items).toHaveLength(0);
  expect(saves.list().items).toHaveLength(0);
  expect(()=>saves.remove('s')).toThrow();
});
it.each(['session','associate','thread','seed'])('rolls back the entire creation on failure after %s',async step=>{
  const {library,saves,store,sessions,thread,events}=await world();
  await library.import(json(card()));
  const fail=():never=>{throw Error('FAIL');};
  if(step==='session'){const write=sessions.create;sessions.create=a=>{write(a);return fail();};}
  if(step==='associate'){const write=store.saves.associate;store.saves.associate=(...a)=>{write(...a);fail();};}
  if(step==='thread'){const write=thread.create;thread.create=a=>{write(a);fail();};}
  if(step==='seed'){const write=thread.seed;thread.seed=(...a)=>{write(...a);return fail();};}
  expect(()=>saves.create(choice)).toThrow('FAIL');
  expect(sessions.activityPage().map(i=>i.id)).toEqual(['s']);
  expect(store.saves.ids('demo')).toEqual([]);
  expect(events).toEqual([]);
});
it('paginates complete visible groups independently of batch, hiding newest records and ignoring non-world sessions',async()=>{
  const {store,sessions,library}=await world();
  const records:{id:string;worldId:string;time:number}[]=[];
  const time=vi.spyOn(Date,'now');
  for(const [j,worldId] of ['b','c','a','d','e'].entries()){
    await library.import(json(card(worldId)));
    for(let i=0;i<(j===1?25:5);i++){
      const id=worldId+'-'+i;
      time.mockReturnValue(1000+i%3);
      const s=sessions.create({id,runtimeConfig:{provider:{},agentId:'x',apiModelConfigId:null}});
      store.saves.associate(id,worldId,{});
      records.push({id,worldId,time:s.updatedAt});
    }
  }
  time.mockRestore();
  const read=vi.spyOn(sessions,'get');
  for(const batch of [1,2,8,256]){
    const list=groupList(store,sessions,batch);
    for(const permitted of [undefined,new Set<string>(),new Set(records.filter(r=>r.worldId!=='c'&&(r.worldId!=='e'||r.time<1002)).map(r=>r.id))]){
      const visible=records.filter(r=>!permitted||permitted.has(r.id));
      const groups=[...new Set(visible.map(r=>r.worldId))].map(id=>visible.filter(r=>r.worldId===id)
        .sort((a,b)=>b.time-a.time||(a.id>b.id?-1:1))).sort((a,b)=>b[0]!.time-a[0]!.time||(a[0]!.worldId>b[0]!.worldId?-1:1));
      const result:string[][]=[];
      let cursor:string|null=null;
      do {
        const page:ReturnType<typeof list>=list({limit:2,...(cursor?{cursor}:{})},permitted);
        result.push(...page.items.map(w=>w.sessions.map(s=>s.sessionId)));
        cursor=page.nextCursor;
        if(result.length>groups.length) throw Error('DUPLICATED_GROUP');
      }while(cursor);
      expect(result).toEqual(groups.map(g=>g.map(r=>r.id)));
      expect(list({worldId:'c'},permitted).items.length).toBe(permitted?0:1);
    }
  }
  expect(read).not.toHaveBeenCalled();
});

it('seeds state with the opening and rolls back the entire save on a failed snapshot',async()=>{
  const {db,library,saves,thread,events,sessions}=await world();
  await library.import(json(runCard()));
  db.exec("CREATE TRIGGER fail_state AFTER INSERT ON run_data BEGIN SELECT RAISE(ABORT,'STATE_FAILED'); END");
  expect(()=>saves.create(choice)).toThrow('STATE_FAILED');
  expect(sessions.activityPage().map(s=>s.id)).toEqual(['s']);
  expect(saves.candidates()).toEqual([]);
  expect(events).toEqual([]);
  expect(db.prepare('SELECT id FROM runs').all()).toEqual([]);
  db.exec('DROP TRIGGER fail_state');
  const {sessionId}=saves.create(choice),t={sessionId,threadId:'main'};
  const id=thread.tip(t)!.runId;
  expect(thread.runData(t,id,'world').get('state')).toMatchObject({version:1,value:{values:{money:500,stallId:'001',marketClosed:true}}});
  expect(events.map(e=>e.name)).toEqual(['session.created']);
});
