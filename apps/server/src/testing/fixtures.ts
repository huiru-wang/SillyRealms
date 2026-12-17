import type { AgentDefinition, PromptNode } from '../module/agent/definitions.js';

export function promptNode(nodes: readonly PromptNode[], id: string) {
  const node = nodes.find(item => item.id === id);
  if (!node || node.type !== 'template') throw new Error('Expected prompt node: ' + id);
  return node;
}

export function narrativeAgent(name = 'Story'): AgentDefinition {
  return {
    id: 'story', name, contextProviders: ['world'], tools: ['read_materials'],
    nodes: [...(['main', 'characterInfo', 'worldInfo', 'worldResources'] as const).map(id => ({
        id, type: 'template' as const, enabled: true,
        role: 'system' as const,
        content: '',
      })),
      { id: 'context', type: 'context' }, { id: 'input', type: 'input' },
      ],
      contextStrategy: {
        strategy: 'rolling_summary', maxContextTokens: 30000,
        maxOutputTokens: 4096, summaryPrompt: 'Summarize earlier history',
      },
  };
}

export function worldPublication() {
  return {
    authors: [{ name: 'Test author' }],
    release: { version: '1.0.0', published_at: '2026-11-26T00:00:00Z', notes: '' },
  };
}
