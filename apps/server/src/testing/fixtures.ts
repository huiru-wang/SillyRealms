import type { AgentDefinition } from '../domains/agent/index.js';

export function instruction(items: AgentDefinition['instructions'], id:string) {
  const item=items.find(i=>i.id===id);
  if(!item) throw Error('Missing instruction '+id);
  return item;
}

export function narrativeAgent(name = 'Story'): AgentDefinition {
  return {
    id: 'story', name, contextProviders: ['world'], tools: ['read_materials'],
    instructions: ['main', 'characterInfo', 'worldInfo', 'worldResources'].map(id => ({id, enabled: true, content:''})),
    context: { maxContextTokens:30000, maxOutputTokens:4096, summaryPrompt:'Summarize earlier history' }
  };
}

export function worldPublication() {
  return {
    authors: [{ name: 'Test author' }],
    release: { version: '1.0.0', published_at: '2026-11-26T00:00:00Z', notes: '' },
  };
}
