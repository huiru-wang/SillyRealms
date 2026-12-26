import {expect,it,onTestFinished} from 'vitest';
import {openDatabase} from '../../infra/sqlite/connection.js';
import {createScratch} from '../../infra/files/scratch.js';
import {createPresets,schema,type Preset} from './index.js';

it('uses one upsert without lookup, projects only the page and never writes back on execution',async()=>{
  const dir=await createScratch(),db=openDatabase(dir);
  onTestFinished(async()=>{db.close();await dir.dispose();});
  db.exec(schema);
  const statements:string[]=[];
  const tracked={...db,prepare(sql:string){
    const statement=db.prepare(sql);
    return new Proxy(statement,{get(target,key){
      const method=Reflect.get(target,key);
      if(typeof method!=='function')return method;
      return (...args:unknown[])=>{statements.push(sql);return Reflect.apply(method,target,args);};
    }});
  }};
  const owner='demo/shop',id='plugin:'+owner+'#story';
  const group=(names:string[])=>({id:owner,title:'Shop',source:'local' as const,variables:[],context:false,hooks:['Stop'],enabled:true,skills:[],
    tools:names.map(name=>({name,title:name,description:name}))});
  let live=group(['price','count']);
  const standard:Preset={version:1,id:'narrative',name:'story',plugins:{},instructions:[],context:{maxContextTokens:1000,maxOutputTokens:200}};
  let scans=0;
  const p=createPresets(tracked,{standard,builtin:()=>false,displayOrder:()=>0,referenceCount:()=>0,defaultId:()=>standard.id,extensions(){scans++;return [live];}});
  p.ensure();
  for(const revision of [1,2]){
    statements.length=0;
    p.install({...standard,id,plugins:{[owner]:{disabledTools:['price']}}},owner);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/INSERT INTO agent_definitions.*ON CONFLICT/);
    expect(p.details(id).revision).toBe(revision);
  }
  statements.length=scans=0;
  expect(p.resolve(id).tools).toEqual([{provider:owner,name:'count'}]);
  expect(scans).toBe(1);
  expect(statements).toHaveLength(1);
  statements.length=scans=0;
  const page=p.options({limit:1});
  expect(scans).toBe(1);
  expect(page.hasMore).toBe(true);
  expect(page.items[0]).not.toHaveProperty('plugins');
  expect(statements[0]).toMatch(/LIMIT \?/);
  expect(statements[0]).not.toMatch(/instructions|SELECT document/);
  const edited=p.details(id);
  db.exec("CREATE TRIGGER fail_sync BEFORE UPDATE ON agent_definitions BEGIN SELECT RAISE(FAIL,'WRITE_ERROR'); END");
  live=group(['quote']);
  expect(p.resolve(id).tools).toEqual([{provider:owner,name:'quote'}]);
  live=group(['price','quote']);
  expect(p.resolve(id).tools).toEqual([{provider:owner,name:'quote'}]);
  expect(p.resolve(standard.id).tools.map(t=>t.name)).toEqual(['price','quote']);
  expect(p.details(id)).toEqual(edited);
  live=group([]);
  expect(p.options({id}).items[0]?.requiredProviders).toEqual([owner]);
  expect(p.details(id).requiredProviders).toEqual([owner]);
  live.enabled=false;
  expect(p.options({id}).items[0]?.requiredProviders).toEqual([]);
  expect(p.details(id).requiredProviders).toEqual([]);
  expect(p.details(id).definition).toEqual(edited.definition);
});
