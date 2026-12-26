import {it,expect} from 'vitest';
import {ZipFile} from '@sillyrealms/server/testing';
import {buffer} from 'node:stream/consumers';
import {card,choice,conflict,local} from '../fixtures/world.js';
import {setup,accepted,system} from '../fixtures/world-provider/index.js';

function edition(name:string) {
  const zip=new ZipFile(),bytes=buffer(zip.outputStream);
  const world=card();
  Object.assign(world.data,{
    ui:{slots:[{id:'scene',slot:'header',name:'Scene',component:'Scene'}],components:[{id:'Scene',path:'sr-asset://components/Scene.tsx'}]},
    characters:[{...world.data.characters[0],name,prompt:'body '+name},
      {id:'peer',name:'Peer',prompt:'second'}],
    lorebook:{entries:[{id:'lore',title:'Title',prompt:name+' keyword',load:{mode:'on_mention',keywords:['visit']}}]},
  });
  zip.addBuffer(Buffer.from(JSON.stringify(world)),'world.json');
  zip.addBuffer(Buffer.from('export default ()=> <p>'+name+'</p>'),'components/Scene.tsx');
  zip.end();return bytes;
}
it('reopens the single installed card with current UI and variables but literal prior history',async()=>{
  const {library,runtime,saves,params,definition,state,requests,thread}=await setup();
  const file=(bytes:Buffer)=>({format:'zip' as const,bytes});
  await library.import(file(await edition('Original')));
  const {sessionId}=saves.create(choice);
  const current=()=>runtime.getSessionRuntime(sessionId);
  const target={sessionId,threadId:'main'};
  const history=()=>thread.history(target).reader.page({view:'full'}).items;
  const source=async()=>{
    const rt=current(),view=await rt.prepare();
    const row=view.ui['sillyrealms/world']!.components[0]!;
    expect(row.path).toBe('components/Scene.tsx');
    return (await rt.components('sillyrealms/world',[row]))[0]!.files[row.path];
  };
  expect(await source()).toContain('Original');
  const prompt='<%- providers["sillyrealms/world"].user.name %> <%- providers["sillyrealms/world"].system.language %> <%- providers["sillyrealms/world"].characters.map(c=>c.prompt).join(" ") %>';
  definition.instructions=[{id:'first',content:prompt},{id:'disabled',enabled:false,content:'not active'}];
  await current().run({input:'visit'},accepted);
  expect(system(requests[0]!)).toContain('Original 中文 body Original second');
  expect(system(requests[0]!)).not.toContain('not active');
  const previous=history();
  expect(previous.filter(r=>r.type==='context')).toMatchObject([{payload:{message:{content:expect.stringContaining('Original keyword')}}}]);
  const incoming=file(await edition('Latest'));
  const {token}=await conflict(library.import(incoming));
  await library.import(incoming,{token,action:'replace',targetId:'demo'});
  expect(await source()).toContain('Latest');
  params.language='English';
  await current().run({input:'visit'},accepted);
  expect(system(requests[1]!)).toContain('Latest English body Latest second');
  expect(history().slice(0,previous.length)).toEqual(previous);
  expect(history().filter(r=>r.type==='context')).toHaveLength(1);
  Object.assign(definition,{providers:[],tools:[],instructions:[]});
  state.update(sessionId,{target:local,updates:[{path:'hp',value:7}]});
  expect(state.query(sessionId,{target:local,paths:['hp']})).toEqual([{path:'hp',value:7}]);
  expect(await source()).toContain('Latest');
  expect(requests).toHaveLength(2);
});
