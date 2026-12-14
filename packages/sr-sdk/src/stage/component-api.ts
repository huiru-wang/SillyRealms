import type {Command,Field,ReadOptions,Target,Write,WriteResult} from '../stage-contract.ts';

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
