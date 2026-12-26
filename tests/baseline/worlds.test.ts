import {it,expect} from 'vitest';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {world,local,global,conflict} from '../fixtures/world.js';
import {createSessionRuntime} from '@sillyrealms/server/testing';

const zip=(file:string)=>({format:'zip' as const,bytes:createReadStream(join(process.env.SR_TEST_WORLDS??'distribution/dist/worlds',file+'.zip'))});
it('imports the supplied inn with an opening ledger and no model call',async()=>{
  const {library,saves,thread,sessions,models,presets,vault,state,runState}=await world();

  const {id:worldId}=await library.import(zip('小饭馆-SR-1.2.0'));
  const {sessionId}=saves.create({worldId,userCharacterId:'keeper',openingId:'morning-service'});
  expect(saves.get(sessionId).title).toBe('小馆开门');
  expect(state.query(sessionId,{target:local})).toEqual([]);
  const runs=thread.runs({sessionId,threadId:'main'}).items;
  expect(runs).toHaveLength(1);
  const fields=runState.query(sessionId,{target:{scope:'run'}});
  expect(fields).toHaveLength(6);
  expect(fields.every(field=>field.runId===runs[0]!.runId&&field.version===1)).toBe(true);
  expect(Object.fromEntries(fields.map(f=>[f.path,f.value]))).toEqual({
    money:500,isOpen:true,businessDay:1,reputation:60,
    orders:[{table:'熟客桌',served:'麻婆豆腐一盘',pending:'米饭两碗、炒青菜一盘'}],
    inventory:expect.arrayContaining([{name:'米饭',count:12,unit:'碗'},{name:'青菜',count:6,unit:'份'}]),
  });
  expect(runs[0]!.messages[0]!.content).toContain('对面的包子铺');
  const runtime=createSessionRuntime({sessions,threads:thread,resolve:presets.resolve,requireAvailable:presets.requireAvailable,
    requireText:models.requireText,defaultModel:()=>null,bindText:async()=>{throw Error('unexpected');}});
  expect((await runtime.getSessionRuntime(sessionId).prepare()).ui).toEqual({});
  expect(vault.reads).toBe(0);
},30000);
it('keeps both driving lessons on replacement and reads actual component dependencies',async()=>{
  const {library,saves,thread,sessions,state,read}=await world();
  const {id:worldId}=await library.import(zip('教妹妹开车-1.2.0'));
  const start=(openingId:string)=>saves.create({worldId,userCharacterId:'brother',openingId}).sessionId;
  const a=start('harbor'),b=start('s-course');
  state.update(a,{target:local,updates:[{path:'lesson.version',value:3}]});
  state.update(a,{target:global,updates:[{path:'voiceDefaults.enabled',value:true}]});
  const before=sessions.get(a);
  const t={sessionId:a,threadId:'main'},old=thread.tip(t);
  const incoming=()=>zip('教妹妹开车-1.2.0');
  const {token}=await conflict(library.import(incoming()));
  const updated=await library.import(incoming(),{token,action:'replace',targetId:worldId});
  expect(updated.publication.release.version).toBe('1.2.0');
  expect(updated.id).toBe(worldId);
  expect(thread.tip(t)).toEqual(old);
  expect(sessions.get(a)).toEqual(before);
  expect(sessions.get(b).runtimeConfig.provider['sillyrealms/world']?.openingId).toBe('s-course');
  expect(state.query(b,{target:local,paths:['lesson.version']})[0]?.value).toBe(2);
  expect(state.query(b,{target:global,paths:['voiceDefaults.enabled']})[0]?.value).toBe(true);
  expect(state.query(a,{target:local,paths:['lesson.version']})[0]?.value).toBe(3);
  const [stage]=await read.components(worldId,['DrivingStage']);
  expect(stage?.files['components/DrivingStage.tsx']).toBeTruthy();
  expect(Object.keys(stage!.files).length).toBeGreaterThan(1);
},30000);
