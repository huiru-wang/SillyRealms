import test from 'node:test';
import assert from 'node:assert/strict';
import generationTools from '../../components/generation.js';

const {source, generate, suggestions, prediction} = generationTools();

test('only ready turns can produce suggestions and font size does not change the source', () => {
  const config = {agentId:'custom', apiModelConfigId:'model', thinkingLevel:'medium'};
  const current = {status:'idle', latestRunId:'opening', runtimeConfig:config};
  const key = source(current);
  assert.ok(key);
  for (const change of [{status:'unknown'}, {status:'generating'}, {latestRunId:null}, {runtimeConfig:null},
    {runtimeConfig:{...config,apiModelConfigId:null}}]) assert.equal(source({...current,...change}),null);
  for (const change of [{agentId:'other'}, {apiModelConfigId:'other'}, {thinkingLevel:'high'}])
    assert.notEqual(source({...current,runtimeConfig:{...config,...change}}), key);
  assert.notEqual(source({...current,latestRunId:'next'}),key);
  assert.equal(source({...current,runtimeConfig:{...config,fontSize:18}}),key);
});

test('accepts complete arrays, strips fences, trims and deduplicates without guessing', () => {
  assert.deepEqual(suggestions(' ```json\n[" A ","B","A"]\n``` '),['A','B']);
  assert.deepEqual(suggestions('["<b>问掌柜。</b>"]'),['<b>问掌柜。</b>']);
  for (const value of ['[]','[""]','["  "]','["a",0]','["a\\nb"]','["a"] explanation','```json\n["a"]'])
    assert.throws(()=>suggestions(value,'invalid'),/invalid/);
});

test('only a single ready-to-use line can be offered', () => {
  assert.equal(prediction(' 我问掌柜。 '),'我问掌柜。');
  for (const value of [null,' ','one\ntwo','one\u2028two',' /suggest','["A"]','{}','"A"','```','- test','1. hello','2、你好','x'.repeat(100001)])
    assert.equal(prediction(value),null);
});

test('rejects invalid input before inference and discards incomplete and cancelled output', async () => {
  const controller = new AbortController();
  const {signal} = controller;
  const calls = [];
  const agent = {execute:async (request,controls) => {
    calls.push(request);
    assert.equal(controls.signal,signal);
    return {text:'partial',finishReason:'length'};
  }};
  for (const input of ['  ',null,'x'.repeat(100001)])
    await assert.rejects(generate(agent,'custom',input,512,signal),/INVALID_TEXT/);
  assert.equal(await generate(agent,'custom','task',512,signal),null);
  assert.deepEqual(calls,[{agentId:'custom',threadId:'main',input:'task',options:{maxOutputTokens:512}}]);
  const pending = generate(agent,'custom','predict',256,signal);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  await assert.rejects(generate(agent,'custom','cancelled',256,signal),{name:'AbortError'});
  assert.equal(calls.length,2);
});
