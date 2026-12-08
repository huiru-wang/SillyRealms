import type { ModelMessage } from '../../../../infrastructure/model/client.js';
import type { ContextSnapshot } from '../capture/index.js';
import type { ContextNodeDiagnostic } from '../../diagnostics.js';
import { renderPresetPrompts } from './preset-prompts.js';
import type { ContextMaterials } from '../activation/index.js';

export type RenderedMessage = {
  message: ModelMessage;
  source: 'system' | 'input' | 'history' | 'summary';
  entryId?: string;
  runId?: string;
};
export type RenderedNode = {
  id: string; kind: ContextNodeDiagnostic['kind']; name: string; enabled: boolean;
  role?: ContextNodeDiagnostic['role']; messages: RenderedMessage[];
};

export function summaryMessage(content: string): RenderedMessage {
  return { source: 'summary', message: { role: 'system', content, timestamp: 0 } };
}

export async function renderContext(snapshot: ContextSnapshot, materials: ContextMaterials, signal?: AbortSignal) {
  const config = snapshot.preset.config;
  const texts = await renderPresetPrompts(config.nodes, materials,
    { input: snapshot.inputText, hasUserInput: snapshot.inputEntryId !== null }, signal);
  const owners = new Map(snapshot.historyEntries.map(entry => [entry.id, entry.runId]));
  const nodes = new Map<string, RenderedNode>();
  for (const node of config.nodes) {
    const messages: RenderedMessage[] = [];
    if (node.kind === 'context') {
      if (materials.context.summary) messages.push({ ...summaryMessage(materials.context.summary), entryId: snapshot.summaryEntryId ?? undefined });
      for (const item of materials.context.history) {
        messages.push({ source: 'history', entryId: item.id, runId: owners.get(item.id),
          message: { role: item.role, content: item.text, timestamp: item.timestamp } });
      }
      nodes.set(node.id, { id: node.id, kind: node.kind, name: '上下文', enabled: true, messages });
    } else {
      const content = texts.get(node.id);
      if (node.enabled && content?.trim()) messages.push({ source: node.id === 'userInput' ? 'input' : 'system',
        ...(node.id === 'userInput' && snapshot.inputEntryId && snapshot.runId ? { entryId: snapshot.inputEntryId, runId: snapshot.runId } : {}),
        message: { role: node.role, content, timestamp: 0 } });
      nodes.set(node.id, { id: node.id, kind: node.kind, name: node.name, role: node.role, enabled: node.enabled, messages });
    }
  }
  return { nodes, activation: materials.activation,
    selection: materials.selection };
}
export type RenderedContext = Awaited<ReturnType<typeof renderContext>>;
