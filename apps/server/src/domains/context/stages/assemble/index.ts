import type { RenderedContext, RenderedMessage } from '../render/index.js';
import { measureContext, type ContextDiagnostics, type ContextNodeDiagnostic } from '../../diagnostics.js';

export function assembleContext(rendered: RenderedContext) {
  const nodes: ContextNodeDiagnostic[] = [], messages: RenderedMessage[] = [];
  for (const { messages: rows, ...node } of rendered.nodes.values()) {
    const indexes: number[] = [];
    for (const row of rows) {
      indexes.push(messages.length);
      messages.push(row);
    }
    nodes.push({ ...node, included: Boolean(indexes.length), reason: !node.enabled ? 'disabled' : indexes.length ? 'included' : 'empty',
      source: 'preset', messageIndexes: indexes });
  }
  const { residentMaterials, selection } = rendered;
  return {
    rows: messages, composition: measureContext(messages.map(row => ({ source: row.source, content: row.message.content }))), residentMaterials,
    diagnostics: { nodes, ...selection, messageCount: messages.length } satisfies ContextDiagnostics,
  };
}
