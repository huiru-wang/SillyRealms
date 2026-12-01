export const narrativeSystemOrder: readonly string[] = ['main', 'characterInfo', 'worldInfo', 'worldResources', 'worldState', 'context', 'userInput'];
export const replySystemOrder: readonly string[] = ['main', 'sessionGoal', 'characterInfo', 'worldInfo', 'currentState', 'context'];
export const postprocessNodeIds = ['stateUpdate', 'actionSuggestions', 'vn', 'characterSprite'] as const;

export function systemNodeCanDisable(type: 'narrative' | 'reply_assist', id: string) {
  return type === 'reply_assist' ? id !== 'main' && id !== 'context' : id === 'worldResources';
}

// A saved v4 preset may omit the optional world resources node.
export function expectedSystemOrder(type: 'narrative' | 'reply_assist', nodes: readonly {id: string; kind: string}[]) {
  if (type === 'reply_assist') return replySystemOrder;
  return narrativeSystemOrder.filter(id => id !== 'worldResources' || nodes.some(n => n.kind === 'system' && n.id === id));
}

export function expectedPromptKind(type: 'narrative' | 'reply_assist', id: string, kind: string) {
  // v4 authors could already use these IDs for their own custom nodes.
  if (kind === 'custom' && (id === 'vn' || id === 'worldResources')) return 'custom';
  if (type === 'reply_assist' && replySystemOrder.includes(id)) return 'system';
  if (narrativeSystemOrder.includes(id)) return type === 'narrative' ? 'system' : undefined;
  if ((postprocessNodeIds as readonly string[]).includes(id)) return type === 'narrative' ? 'postprocess' : undefined;
  return 'custom';
}
