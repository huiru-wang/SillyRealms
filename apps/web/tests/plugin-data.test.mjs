import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {sessionOperations} from '../src/stage-host/commands.ts';
import {ComponentScopes} from '../src/stage-host/component-scopes.ts';
import {boundPlugin,useSRPlugin} from '../../../packages/sr-sdk/src/stage/component-api.ts';
import {startPluginDataServer,testDistribution} from './fixtures/plugin-data-server.mjs';

test('bound setting and session share private rows through HTTP, independent of Run and component lifetimes', async () => {
  const host = await startPluginDataServer(testDistribution());
  try {
    const plugin = 'example/builtin', component = plugin+'/Panel';
    const life = new AbortController();
    const scopes = new ComponentScopes('w',life.signal);
    const modules = {code:{[component]:'',World:''}, pluginOwners:{[component]:plugin},
      instances:{[plugin]:host.services.plugins.requirePlugin(plugin).instance}};
    const tokens = scopes.bind(modules);
    let deny = false;
    const request = async (path, options) => {
      const headers = {'Content-Type':'application/json',...(deny ? {'x-test-deny':'1'} : {})};
      const res = await fetch(host.origin+'/api/'+path,{...options, headers});
      const result = await res.json();
      if (!res.ok) throw Error(result.errorCode);
      return result.data;
    };
    const dispatch = sessionId => {
      const ops = sessionOperations(sessionId, 'w', request, scopes);
      return (method, input) => ops.dispatch(method, input, life.signal);
    };
    const setting = boundPlugin(dispatch(null), tokens[component]).data;
    const stage = boundPlugin(dispatch('s'), tokens[component]).data;
    const addr = {scope:'run', scopeId:'r', key:'test'};
    const row = await setting.set({...addr,value:null});
    assert.deepEqual(await stage.get(addr),row);
    const updated = await stage.set({...addr,value:42,ifMatch:{id:row.id,version:1}});
    host.db.exec("DELETE FROM runs WHERE id='r'");
    assert.deepEqual((await setting.list({scope:'run',scopeId:'r'})).items,[updated]);
    const reopened = new DatabaseSync(join(host.root,'database.sqlite'), {readOnly:true});
    try { assert.equal(reopened.prepare('SELECT value_json FROM plugin_data').get().value_json,'42'); }
    finally { reopened.close(); }
    deny = true;
    await assert.rejects(stage.delete(addr), /SESSION_NOT_FOUND/);
    deny = false;
    assert.throws(useSRPlugin,/API_NOT_ALLOWED/);
    await assert.rejects(boundPlugin(dispatch(null),tokens.World).data.get(addr),/API_NOT_ALLOWED/);
    await assert.rejects(dispatch('s')('plugin.data.delete',{token:tokens[component],input:addr,sessionId:'else'}),/INVALID_REQUEST/);
    // A mismatched install revision must be rejected even when the package is still enabled.
    modules.instances[plugin] = 'stale';
    const stale = scopes.bind(modules)[component];
    await assert.rejects(stage.get(addr),/API_NOT_ALLOWED/);
    await assert.rejects(boundPlugin(dispatch('s'),stale).data.get(addr),/STAGE_PLUGIN_UNAVAILABLE/);
    const fresh = boundPlugin(dispatch(null),stale).data;
    await fresh.delete(addr);
    assert.equal(await fresh.get(addr),null);
    life.abort();
    await assert.rejects(fresh.get(addr),/API_NOT_ALLOWED/);
  } finally { await host.close(); }
});
