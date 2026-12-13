import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {componentLoader,componentStores} from '../../src/frame/component-loader';
import {ComponentScopes} from '../../src/stage-host/component-scopes';
import {sessionOperations} from '../../src/stage-host/commands';

async function run() {
  const life = new AbortController();
  const scopes = new ComponentScopes(null, life.signal);
  const source = (child: boolean) => `
    const {useSRAssets} = require('@sillyrealms/sdk');
    const Child = ${child ? "require('acme/audio/Player').default" : 'null'};
    exports.default = function Editor() {
      const assets = useSRAssets();
      return React.createElement('section',null,
        React.createElement('button',{onClick:() => assets.write('sample.wav',new Blob(['voice']))},'save'),
        Child && React.createElement(Child));
    }`;
  const modules = {code:{Setting:source(true),'acme/audio/Player':source(false)},errors:{},
    pluginOwners:{Setting:'acme/editor','acme/audio/Player':'acme/audio'}};
  const calls:string[] = [];
  const ops = sessionOperations(null,null,(async (path,options) => {
    calls.push(path);
    if (!(options.body instanceof Blob) || options.body.size !== 5) throw Error('invalid upload');
    return 'sr-asset://' + path;
  }) as typeof import('../../src/api').api,new Set(),scopes);
  const load = componentLoader(modules, (method,input,signal) => ops.dispatch(method,input,signal ?? life.signal),
    componentStores(),undefined,scopes.bind(modules));
  const Setting = load('Setting');
  const container = document.createElement('div');
  const frame = createRoot(container);
  flushSync(() => frame.render(<Setting/>));
  for (const button of container.querySelectorAll('button')) button.click();
  const expected = ['v1/assets/plugins/acme/editor/sample.wav','v1/assets/plugins/acme/audio/sample.wav'];
  if (JSON.stringify(calls) !== JSON.stringify(expected)) throw Error('wrong owners: ' + calls.join());
  frame.unmount();
  life.abort();
}
run().then(() => {document.title='passed';}, error => {
  document.title='failed';
  document.querySelector('#result')!.textContent=String(error.stack ?? error);
});
