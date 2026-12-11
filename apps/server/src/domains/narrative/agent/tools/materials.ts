import type { AgentTool } from '@earendil-works/pi-agent-core';

export const materialDeclaration = {
    name: 'search_materials', label: '查询世界资料',
    description: 'Search this world’s character and lore entries by name, ID or keyword.',
    parameters: { type: 'object', properties: { query: { type: 'string', minLength: 1 } },
      required: ['query'], additionalProperties: false },
};
export function materialTool(search: (query: string) => Promise<string>): AgentTool {
  return { ...materialDeclaration,
    async execute(_id, params) {
      const { query } = params as { query: string };
      return { content: [{ type: 'text', text: await search(query) }], details: undefined };
    },
  };
}
