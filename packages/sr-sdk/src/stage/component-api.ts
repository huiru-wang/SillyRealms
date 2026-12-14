import type {Command,PluginView,PluginDataRow,PluginDataPage,Field,ReadOptions,Target,Write,WriteResult} from '../stage-contract.ts';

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

export function useSRPlugin(): PluginView {
  throw Error('API_NOT_ALLOWED');
}

export function boundPlugin(command: Command, token: string): PluginView {
  return {data: {
    async get(input) { return (await command<{item: PluginDataRow | null}>('plugin.data.get', {token, input})).item; },
    list(input) { return command<PluginDataPage>('plugin.data.list', {token, input}); },
    async set(input) { return (await command<{item: PluginDataRow}>('plugin.data.set', {token, input})).item; },
    async delete(input) { await command('plugin.data.delete', {token, input}); },
  }};
}
