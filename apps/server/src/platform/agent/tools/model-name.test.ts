import {expect,it} from 'vitest';
import {modelName} from './model-name.js';

it('assigns stable portable names without inspecting other bindings',()=>{
  const refs=['alice/memory','bob/wiki','a_b/c','a/b_c','sr.skills','sr/skills','a/'.repeat(50)]
    .map(provider=>({provider,name:'search'}));
  refs.push({provider:'sillyrealms/world',name:'read_materials'},{provider:'materials/world',name:'read'},
    {provider:'demo/one',name:'a'.repeat(128)},{provider:'demo/two',name:'a'.repeat(128)});
  refs.push({provider:'wiki',name:'search_bob'});
  const encode=modelName;
  const names=refs.map(encode);
  expect(names.slice(0,2)).toEqual(['search_alice_memory','search_bob_wiki']);
  expect(names[7]).toBe('read_materials_sillyrealms_world');
  expect(new Set(names).size).toBe(refs.length);
  for(const name of names)expect(name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(refs.reverse().map(encode)).toEqual(names.reverse());
});
