import {it,expect,vi} from 'vitest';
import type {Scope} from '../platform/agent/provider.js';
import type {FullEntry} from '../platform/agent/history.js';
import {mention} from './mention.js';
import {reader} from './read-materials.js';
import {base,type Material} from './materials.js';
import {project} from './variables.js';
import type {WorldSnapshot} from '../world/read/index.js';
import {presentation} from './ui.js';

it('keeps card declarations intact when their slot names collide with the built-in notice',()=>{
  const slots=['world-engine.state-notice','world-engine.state-notice-2'].map(id=>({
    id,slot:'floating' as const,component:'StateNotice',name:'Custom',
  }));
  const card={id:'demo',name:'Demo',revision:1,characters:[],resources:null,cover:null,
    ui:{components:[{id:'StateNotice',path:'sr-asset://components/StateNotice.tsx'}],slots}};
  const view=presentation(card);
  expect(view.components).toEqual([{id:'StateNotice',path:'components/StateNotice.tsx'},
    {id:'world-engine.state-notice',path:'world-engine/StateNotice.tsx'}]);
  expect(view.slots).toMatchObject([...slots,{id:'world-engine.state-notice-3',slot:'floating',component:'world-engine.state-notice'}]);
  expect(presentation(card)).toEqual(view);
  expect(card.ui.slots).toHaveLength(2);
});

const entry:Material={kind:'character',name:'A',id:'x',prompt:'text',
  load:{mode:'on_mention',keyword_logic:'all',keywords:['Test','here'],exclude_keywords:['blocked']}};
const lore:Material={kind:'lorebook',id:'x',name:'Library',prompt:'text',load:{mode:'on_demand',description:'Hint'}};
const signal=new AbortController().signal;
function scope(texts:string[],pages:FullEntry[][]=[]){
  const recent=vi.fn(()=>texts.map((content,i)=>({role:'assistant' as const,content,runId:'r',entryId:String(i),timestamp:1})));
  const page=vi.fn(()=>({items:pages.shift()??[],...(pages.length&&{cursor:'later'})}));
  const value:Scope={signal,executionId:'e',mode:'run',input:'here',history:{recent,page,run(){throw Error('unexpected');}},
    definition:{id:'a',name:'a',providers:['sillyrealms/world'],tools:[]},model:{id:'m',reasoning:false,contextWindow:1,maxTokens:1}};
  return {value,recent,page};
}
const render=async(ids:readonly string[])=>ids.map(id=>id);
it('checks per-message matches with all and exclusions and avoids history work on misses',async()=>{
  for(const messages of [['Te','st'],['test'],['blocked','Test']]){
    const {value,recent,page}=scope(messages);
    expect(await mention([entry])(value,render)).toEqual([]);
    expect(recent).toHaveBeenCalledExactlyOnceWith(2);
    expect(page).not.toHaveBeenCalled();
  }
  const {value,recent}=scope(['Test']);
  expect(await mention([])(value,render)).toEqual([]);
  expect(recent).not.toHaveBeenCalled();
  const standalone={...value,input:'Test here'};
  Reflect.deleteProperty(standalone,'history');
  expect(await mention([entry,entry])(standalone,render)).toHaveLength(1);
  expect(await mention([entry])(value,async()=>[' '])).toEqual([]);
});
it('skips spoofed sources, checks categories and stops on the first effective match across pages',async()=>{
  const row={entryId:'i',seq:1,runId:'r'};
  const fake:FullEntry={...row,type:'context',role:'other',ext_data:{source:'sillyrealms/world',ref_id:'x',type:'character'},
    payload:{message:{role:'user',timestamp:1,content:'x'}}};
  const different:FullEntry={...fake,role:'world',ext_data:{type:'lorebook',ref_id:'x'}};
  const tool:FullEntry={...row,type:'message',role:'toolResult',status:null,ext_data:{},payload:{
    message:{role:'toolResult',isError:false,toolCallId:'t',toolName:'t',timestamp:1,content:[]},references:[{source:'sillyrealms/world',ref_id:'character:x'}]}};
  expect(await mention([entry])(scope(['Test'],[[fake,different]]).value,render)).toHaveLength(1);
  const {value,page}=scope(['Test'],[[fake],[different],[tool],[fake]]);
  expect(await mention([entry])(value,render)).toEqual([]);
  expect(page).toHaveBeenCalledTimes(3);
});
it('validates against the actual catalog, rejects invented results and propagates abort',async()=>{
  const tool=reader([lore])[0]!;
  const args={ids:['x','missing']};
  const result=await tool.execute(args,signal,'c');
  tool.validateResult!(result,args);
  expect(()=>tool.validateResult!({...result,references:[]},args)).toThrow();
  expect(()=>tool.validateResult!(result,{ids:['missing','x']})).toThrow();
  expect(()=>tool.execute(args,AbortSignal.abort(),'c')).toThrow();
  expect(()=>tool.execute({...args,extra:1},signal,'c')).toThrow();
});
it('projects state field metadata, preserving missing, null, false and zero and omitting asset paths',()=>{
  const user={name:'Alice',id:'u',user_selectable:true};
  const data={name:'demo',id:'demo',characters:[user],openings:[],publication:{authors:[],release:{version:'1',published_at:'x',notes:''}},
    resources:[{type:'image',items:[{id:'x',asset:'private',prompt:'show'}]}],
    state:{session:['a','b','c','d'].map(id=>({type:'json' as const,id,description:'{{user.name}}',rules:{[id]:'{{user.name}}'},value:null}))}};
  const snapshot:WorldSnapshot={data,user,openingId:'first',revision:1,state:{global:{},session:{a:null,b:false,c:0}}};
  const vars=project(snapshot,'Chinese',base(data));
  expect(vars.state.session.map(r=>r.value)).toEqual([null,false,0,undefined]);
  expect(vars.state.session[3]).not.toHaveProperty('value');
  expect(vars.state.session[0]).toMatchObject({description:'Alice',rules:{a:'Alice'}});
  expect(JSON.stringify(vars)).not.toContain('private');
});

it('omits an empty tool catalog and keeps concurrent replies scoped to the requested ids',async()=>{
  expect(reader([])).toEqual([]);
  const tool=reader([lore,{...lore,id:'y',prompt:'<%= unrendered %>'}])[0]!;
  const result=await Promise.all([['x'],['y','missing'],['missing']].map(async(ids,i)=>{
    const reply=await tool.execute({ids},signal,'c'+i);
    tool.validateResult!(reply,{ids});
    return reply;
  }));
  expect(result.map(r=>r.references)).toEqual([[{source:'sillyrealms/world',ref_id:'lorebook:x'}],[{source:'sillyrealms/world',ref_id:'lorebook:y'}],[]]);
  expect(result[1]?.text).toContain('<%= unrendered %>');
  expect(result[0]?.text).not.toContain('unrendered');
  expect(result[2]?.text).toContain('unavailable');
});
