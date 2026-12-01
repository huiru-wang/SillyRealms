import type { CreatePresetInput, PresetNode } from '../modules/presets/service.js';

export function promptNode(nodes: readonly PresetNode[], id: string) {
  const node = nodes.find(item => item.id === id);
  if (!node || node.kind === 'context') throw new Error('Expected prompt node: ' + id);
  return node;
}

export function narrativePreset(name = 'Story'): Extract<CreatePresetInput, { type: 'narrative' }> {
  return {
    type: 'narrative', name, description: 'Narrative preset',
    config: {
      schemaVersion: 4,
      nodes: [...(['main', 'characterInfo', 'worldInfo', 'worldState'] as const).map(id => ({
        id, name: id, kind: 'system' as const, enabled: true,
        role: 'system' as const,
        prompt: '',
      })),
      { id: 'context', kind: 'context' },
      { id: 'userInput', name: 'userInput', kind: 'system', role: 'user', enabled: true, prompt: '<%- user.input %>' },
      ...(['stateUpdate', 'actionSuggestions', 'characterSprite'] as const).map(id => ({
        id, name: id, kind: 'postprocess' as const, role: 'system' as const, enabled: true,
        prompt: id === 'stateUpdate' ? '按协议更新本轮消息状态。'
          : id === 'characterSprite' ? '输出完整立绘快照。' : '生成下一步行动建议。',
      }))],
      contextStrategy: {
        strategy: 'rolling_summary', maxContextTokens: 30000,
        maxOutputTokens: 4096, summaryPrompt: 'Summarize earlier history',
      },
      modelParameters: { thinkingEnabled: false, temperature: 1 },
    },
  };
}

export function withEmptyModelNotes(body: string): string {
  return body + '\n\n<action_suggestions>[]</action_suggestions>';
}

export function worldPublication() {
  return {
    package_id: '8da0e392-2ea6-4ac1-a93a-b94abf6828a1',
    authors: [{ name: 'Test author' }],
    release: { version: '1.0.0', published_at: '2026-11-26T00:00:00Z', notes: '' },
  };
}
