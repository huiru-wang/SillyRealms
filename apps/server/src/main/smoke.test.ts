import {expect, it} from 'vitest';
import {smoke} from './smoke.js';

it.each(['connection','transaction','close','cleanup','multiple'])('reports %s failure without retry', async phase => {
  const log: string[] = [];
  function step(name:string) {
    log.push(name);
    if (name === phase || (phase === 'multiple' && ['cleanup','transaction'].includes(name))) throw Error('sensitive');
  }
  const result = smoke(async () => ({root:'/',dispose:async () => step('cleanup')}), () => {
    step('connection');
    return { transaction: work => {step('transaction'); return work();}, close: () => step('close') };
  });
  await expect(result).rejects.toMatchObject({
    message: phase === 'multiple' ? 'transaction, cleanup' : phase, cause:{cause:{message:'sensitive'}},
  });
  expect(log).toEqual(phase === 'connection' ? ['connection','cleanup'] :
    phase === 'close' ? ['connection','transaction','close'] : ['connection','transaction','close','cleanup']);
});
