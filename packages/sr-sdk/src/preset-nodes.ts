export const narrativeSystemOrder: readonly string[] = ['main', 'characterInfo', 'worldInfo', 'worldResources', 'context', 'worldState'];

export function systemNodeCanDisable(_type: 'narrative', id: string) {
  return id === 'worldResources';
}

export function expectedSystemOrder(_type: 'narrative', _nodes: readonly {id: string; kind: string}[]) {
  return narrativeSystemOrder;
}

export function expectedPromptKind(_type: 'narrative', id: string, _kind: string) {
  return narrativeSystemOrder.includes(id) ? 'system' : 'custom';
}
