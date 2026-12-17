import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {RuntimeContext, useSRState} from '../../../../packages/sr-sdk/src/stage/context';
import {SessionRuntime} from '../../../../packages/sr-sdk/src/stage/runtime';
import type {Command, Target} from '../../../../packages/sr-sdk/src/stage-contract';

async function checkHooks() {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  const values = new Map([['global', 1], ['session', 2]]);
  const reads: string[] = [];
  const command = async (method: string, {target}: {target: Target}) => {
    if (method !== 'state.query') throw Error(method);
    const id = target.scope;
    reads.push(id);
    return [{path: 'coins', value: values.get(id)}];
  };
  const runtime = new SessionRuntime(command as Command);
  function Field({id}: {id:'global'|'session'}) {
    const {value} = useSRState('coins', {scope: id});
    return <output>{String(value)}</output>;
  }
  const root = createRoot(document.querySelector('#root')!);
  await act(async () => root.render(<RuntimeContext.Provider value={runtime}><Field id="global"/><Field id="session"/></RuntimeContext.Provider>));
  for (const [runId, value, expected] of [['global', 3, '3,2'], ['session', 4, '3,4']] as const) {
    reads.length = 0;
    values.set(runId, value);
    await act(async () => runtime.accept({event:'state.changed', data:{scope:runId, path:'coins', value}}));
    const shown = Array.from(document.querySelectorAll('output'), node => node.textContent).join(',');
    if (shown !== expected || reads.join(',') !== runId) throw Error('Values ' + shown + ', reads ' + reads);
  }
  await act(async () => root.unmount());
}
checkHooks().then(() => { document.title = 'passed'; }).catch(error => {
  document.title = 'failed';
  document.querySelector('#result')!.textContent = String(error);
});
