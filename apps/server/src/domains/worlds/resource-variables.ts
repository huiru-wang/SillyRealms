import type { WorldContent } from './types.js';

export function narrativeResourceVariables(world: Pick<WorldContent, 'resources'>) {
  return {
    resources: (world.resources ?? []).map(({ type, prompt, items }) => ({
      type, ...(prompt === undefined ? {} : { prompt }),
      items: items.map(({ id, prompt }) => ({ id, prompt })),
    })),
  };
}
