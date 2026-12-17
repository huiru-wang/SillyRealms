import { expect, it } from 'vitest';
import { bindTool } from '../../../module/agent/index.js';
import { readMaterialsDefinition } from './read-materials.js';
import type { SRToolContext } from './context.js';

const catalog = [{kind:'character' as const,id:'a',name:'A',description:'character'},
  {kind:'lorebook' as const,id:'b',name:'B',description:'background'}];
const meta = { sessionId:'s',worldId:'w',execution:{kind:'oneshot' as const} };

it('returns one result per execution, preserving order, repeats and only the identities of successful reads', async () => {
  const materials: SRToolContext['materials'] = {catalog,async read(ids) {
    return ids.map(id=>{
      const record = catalog.find(row=>row.id===id);
      return record ? {id,material:{id,kind:record.kind,text:record.name+'\nbody'},content:'body'} : {id,material:null};
    });
  }};
  const definition = readMaterialsDefinition(catalog);
  const result = await bindTool(definition,{meta,materials}).execute('one',{ids:['a','no','a','b']});
  expect(result.content).toHaveLength(4);
  expect(result.details).toEqual([{kind:'character',id:'a'},{kind:'character',id:'a'},{kind:'lorebook',id:'b'}]);
  expect(result.structuredContent).toMatchObject({items:[{id:'a'},{id:'no',status:'unavailable'},{id:'a'},{id:'b'}]});
  expect(definition.display(result)).toEqual({label:'读取世界资料',summary:'已读取 3 条，1 条不可用'});
});

it('rejects catalog substitution and responses that claim an unauthorized identity', async () => {
  const def = readMaterialsDefinition(catalog);
  for (const directory of [catalog, [...catalog]]) {
    const tool = bindTool(def,{meta,materials:{catalog:directory, async read() {
      return [{id:'a',material:{id:'a',kind:'lorebook' as const,text:'A\nprivate'},content:'private'}];
    }}});
    const result = await tool.execute('one',{ids:['a']});
    expect(result).toMatchObject({isError:true,details:[]});
    expect(JSON.stringify(result)).not.toContain('private');
  }
});
