import {expect,it,onTestFinished} from 'vitest';
import {createThreads,openDatabase} from '@sillyrealms/server/testing';
import {start} from '@sillyrealms/server';
import {readFile,cp,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {service} from '../fixtures/server.js';
import {modelServer} from '../fixtures/model-server.js';
import {textConfig} from '../fixtures/model-credentials.js';

it('restores a closed workspace with a real save, encrypted credential boundary and original entries',async()=>{
  const model=await modelServer('ok','unchanged');
  const {call,options,server}=await service(model.url,true,undefined,undefined,{distributionRoot:resolve('distribution/dist')});
  const {id}=await call('/api-model-configs','POST',textConfig);
  const {sessionId}=await call('/world-sessions','POST',{worldId:'sr-world-xiaofanguan',userCharacterId:'keeper',openingId:'morning-service'});
  const path='/sessions/'+sessionId,thread=path+'/threads/main/runs';
  await call(path+'/ui/prepare','POST',{});
  const {runtimeConfig}=await call(path,'PATCH',{ui:{op:'component.enabled',target:{providerId:'sillyrealms/world',id:'inn-header'},enabled:false}});
  const {runId}=await call(thread,'POST',{input:'谈谈武学'});
  const original=await call(thread);
  expect(original.items).toHaveLength(2);
  await expect.poll(()=>model.requests.length).toBe(2);
  expect(model.requests[1]!.payload.messages.at(-1)?.content).toContain('【本轮状态结算】');
  await server.close();
  const root=options.dataRoot+'-restore';
  await cp(options.dataRoot,root,{recursive:true});
  expect((await readdir(root))).not.toContain('.sr-v3.pid');
  const database=await readFile(join(root,'application.sqlite'));
  expect(database.includes(textConfig.apiKey)).toBe(false);
  const db=openDatabase({root,file:'application.sqlite'});
  try{
    expect(db.prepare('pragma foreign_key_check').all()).toEqual([]);
    expect(db.prepare('pragma integrity_check').get()).toMatchObject({integrity_check:'ok'});
    const tables=db.prepare("SELECT name FROM pragma_table_list WHERE schema='main' AND name NOT LIKE 'sqlite_%'").all();
    const columns=Object.fromEntries(tables.map(({name})=>[name,db.prepare('SELECT name,hidden FROM pragma_table_xinfo(?)').all(name!)
      .map(row=>String(row.name)+(row.hidden?'*':'')).sort()]));
    expect(columns).toEqual(JSON.parse(await readFile('tests/fixtures/columns.json','utf8')));
    const t=createThreads(db),h=t.history({sessionId,threadId:'main'}).reader;
    const context=h.page({view:'full'}).items.find(row=>row.type==='context');
    expect(context).toMatchObject({role:'world',runId,ext_data:{type:'lorebook',ref_id:'martial-world',source:'sillyrealms/world'}});
    if(context?.type!=='context')throw Error('context');
    expect(Object.keys(context.payload)).toEqual(['message']);
    expect(context.payload.message).toEqual({role:'user',timestamp:expect.any(Number),content:expect.stringContaining('武力体系')});
    expect(db.prepare("PRAGMA index_list('runs')").all()).toContainEqual(expect.objectContaining({name:'runs_active',unique:1,partial:1}));
  }finally{db.close();}
  const running=await start({...options,dataRoot:root});
  onTestFinished(running.close);
  async function get(path:string){
    const result=await running.fetch(new Request('http://localhost/api/v1'+path));
    expect(result.ok).toBe(true);
    return JSON.parse(await result.text()).data;
  }
  expect(await get(thread)).toEqual(original);
  expect((await get(path)).runtimeConfig.ui).toEqual(runtimeConfig.ui);
  expect((await get(path)).runtimeConfig.provider['sillyrealms/world'].openingId).toBe('morning-service');
  expect((await get('/api-model-configs/'+id)).credentialStatus).toBe('missing');
  expect((await get('/plugins')).items[0].enabled).toBe(true);
  expect(model.requests).toHaveLength(2);
},30000);
