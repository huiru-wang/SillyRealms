import {it,expect} from 'vitest';
import {matchMessage} from './message-matching.js';
import type {MessageRule} from './rule.js';
const rule=(pattern:string,flags='g'):MessageRule=>({id:pattern,name:'match',description:'description',roles:['assistant'],pattern,flags,
  replacement:{type:'markdown',text:'hi'}});
it('uses original offsets, role, priority, non-global and named captures',()=>{
  const text='你好 abc abc';
  const matches=matchMessage(text,'assistant',[rule('(?<word>ab)c','i'),rule('好 abc'),rule('abc'),rule('你')]);
  expect(matches).toMatchObject([{start:0,end:1,match:'你'},{start:3,end:6,namedGroups:{word:'ab'},groups:['ab']},{start:7,end:10}]);
  expect(matchMessage(text,'user',[rule('abc')])).toEqual([]);
});
it('discards the entire offending rule on zero width or more than 500 hits, limits serialized UTF-8 output',()=>{
  expect(matchMessage('abc','assistant',[rule('a|(?=b)'),rule('abc')])).toMatchObject([{match:'abc'}]);
  expect(matchMessage('a'.repeat(501)+'z','assistant',[rule('a'),rule('z')])).toMatchObject([{match:'z'}]);
  expect(()=>matchMessage('汉'.repeat(200000),'assistant',[rule('(.+)')])).toThrow('MESSAGE_OUTPUT_LIMIT');
});
