import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loreStateReferences,stateReferencePath} from '../src/features/worlds/lore-condition.ts';

test('lists all branches in source order, merging equivalent paths only within the same scope',()=>{
 const expression=`state.session['人物'].value.声望 > 3
   ? state.session["人物"].value.声望 === state.global['人物'].value.声望
   : !state.message['人物'].value.声望 || state.message['物品'].value[0].名称 === '钥匙'`;
 assert.deepEqual(loreStateReferences(expression),[
  {path:['人物','声望'],scope:'session'}, {path:['人物','声望'],scope:'global'},
  {path:['人物','声望'],scope:'message'}, {path:['物品',0,'名称'],scope:'message'},
 ]);
 assert.equal(stateReferencePath(['人物','声望']),'人物.声望');
 assert.equal(stateReferencePath(['物品','特殊.名称']),'物品["特殊.名称"]');
});

test('ignores apparent calls in comments and literals and does not report partial invalid expressions',()=>{
 assert.deepEqual(loreStateReferences('true /* state.message["隐藏"].value */ && false'),[]);
 assert.deepEqual(loreStateReferences('"getState(123)" === "test"'),[]);
 assert.equal(loreStateReferences('state.message["金币"].value && unsupported()'),null);
});
