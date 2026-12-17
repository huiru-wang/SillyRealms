import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {validateStateSchema} from '@sillyrealms/sdk/state-validation';

test('opening values cannot declare run state or leak into session state', () => {
  for (const value of [null,false,0,'',[],{}, [{amount:1}], '🍚'.repeat(241)]) {
    const initial = [{id:'restaurant',type:'json',description:'经营状态',value}];
    assert.throws(() => validateStateSchema({run:initial}), /INVALID_STATE/);
    assert.doesNotThrow(() => validateStateSchema({session:initial}));
  }
});

test('retired run reads and writes are rejected before HTTP, with or without an explicit run ID', async () => {
  const calls = [];
  const ops = sessionOperations('s','world',async path => calls.push(path));
  for (const target of [{scope:'run'},{scope:'run',runId:'r'},{scope:'session',runId:'r'}]) {
    for (const [method,args] of [['state.query',{}],['state.update',{updates:[{path:'coins',value:1}]}]]) {
      await assert.rejects(ops.dispatch(method,{target,...args},new AbortController().signal), /INVALID_/);
    }
  }
  assert.deepEqual(calls,[]);
});
