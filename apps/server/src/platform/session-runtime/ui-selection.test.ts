import {it,expect} from 'vitest';
import {mergeUI,applyUI} from './ui-selection.js';
import type {Directory,UIContribution} from '@sillyrealms/contracts/stage';

const key=(providerId:string,id='shared')=>({providerId,id});
const row=(providerId:string,enabled=true,id='shared')=>({...key(providerId,id),enabled});
const directory=(...ids:string[]):UIContribution=>({
  kind:'plugin',name:'package',version:'1',components:[{id:'X',path:'X.tsx'}],
  slots:ids.map(id=>({id,name:id,slot:'floating',component:'X'})),
  messageRules:ids.map(id=>({id,name:id,description:id,roles:['assistant'],pattern:'x',replacement:{type:'markdown',text:'Y'}}))
});
it('only removes choices for complete directories or confirmed removals and preserves absent positions',()=>{
  const rows=[row('a',false),row('b'),row('c'),row('empty'),row('gone'),row('a',true,'old')];
  const dir:Directory={a:directory('new','shared'),c:directory('shared'),empty:directory(),d:directory('shared')};
  const first=mergeUI({components:rows,messageRules:rows},dir,new Set(['gone']));
  const expected=[row('a',false),row('b'),row('c'),row('a',true,'new'),row('d')];
  expect(first).toEqual({components:expected,messageRules:expected});
  const result=applyUI(first,{op:'rules.order',order:[key('c'),key('b'),key('a'),key('a','new'),key('d')]});
  expect(result.messageRules).toEqual([row('c'),row('b'),row('a',false),...expected.slice(3)]);
  expect(result.components).toBe(first.components);
  expect(mergeUI(result,{...dir,b:directory('shared')},new Set())).toEqual(result);
  for(const order of [[],[key('a')],expected.map(()=>key('a')),[...expected.slice(1),key('unknown')]])
    expect(()=>applyUI(first,{op:'rules.order',order})).toThrow('INVALID_REQUEST');
});
it.each([50,500])('visits each of %i saved identities once per list',count=>{
  const ids=Array.from({length:count},(_,i)=>String(i));
  let reads=0;
  const rows=ids.map(id=>({providerId:'p',enabled:false,get id(){reads++;return id;}}));
  const result=mergeUI({components:rows,messageRules:rows},{p:directory(...ids)},new Set());
  expect(reads).toBe(2*count);
  expect(result.messageRules).toHaveLength(count);
});
