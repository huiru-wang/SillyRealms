import {createPluginKV} from './plugin-kv.ts';
import type {Command,Field,ReadOptions,PluginView,PluginRunRecord,Target,Value,Write,WriteResult} from '../stage-contract.ts';

export function pluginView(command: Command,pluginId:string): PluginView {
    return {
      kv: createPluginKV({
        get: async key => (await command<{value?: Value}>('plugin.kv.get', {pluginId, key})).value,
        delete: key => command('plugin.kv.delete', {pluginId, key}),
        list: pattern => command('plugin.kv.list', {pluginId, pattern}),
        set: (key, value) => command('plugin.kv.set', {pluginId, key, value}),
      }),
      runData: {
        getRecord: (...args) => {
          if (args.length !== 1 || typeof args[0] !== 'string') return Promise.reject(Error('INVALID_REQUEST'));
          return command<PluginRunRecord[]>('plugin.runData.getRecord', {pluginId,runId:args[0]});
        },
        addRecord: (runId, data) =>
          command<PluginRunRecord>('plugin.runData.addRecord', {pluginId, runId, data}),
        updateRecord: (runId, id, data, expectedRevision) =>
          command<PluginRunRecord>('plugin.runData.updateRecord', {pluginId, runId, id, data, expectedRevision}),
        deleteRecord: async (runId, id, expectedRevision) => {
          await command('plugin.runData.deleteRecord', {pluginId, runId, id, expectedRevision});
        },
      },
    };
  }

export function stateAPI(command:Command, changed?:()=>void) {
  return {
    query: (target: Target, paths?: readonly string[], options?: ReadOptions) =>
      command<Field[]>('state.query', { target, paths }, options?.signal),
    update: async (target: Target, updates: readonly Write[]) => {
      const result = await command<WriteResult[]>('state.update', { target, updates });
      changed?.();
      return result;
    },
  };
}
