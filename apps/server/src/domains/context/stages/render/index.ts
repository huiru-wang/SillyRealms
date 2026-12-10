import type { ModelMessage } from '../../../../infrastructure/model/client.js';
import type { ContextSnapshot } from '../capture/index.js';
import type { ContextNodeDiagnostic } from '../../diagnostics.js';
import { renderPresetPrompts } from './preset-prompts.js';
import { narrativeMessage } from '../history/index.js';
import type { ContextMaterials } from '../activation/index.js';

export type RenderedMessage = {
  message: ModelMessage;
  source: 'system' | 'input' | 'history' | 'summary' | 'material';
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
    { input: snapshot.inputText }, signal);

  const nodes = new Map<string, RenderedNode>();
  for (const node of config.nodes) {
    const messages: RenderedMessage[] = [];
    if (node.kind === 'context') {
      if (materials.context.summary) messages.push({ ...summaryMessage(materials.context.summary), entryId: snapshot.summaryEntryId ?? undefined });
      for (const entry of snapshot.historyEntries) {
        if (entry.id === snapshot.inputEntryId) continue;
        if (entry.type === 'material') {
          messages.push({ source: 'material', entryId: entry.id, runId: entry.runId,
            message: { role: 'user', content: String(entry.payload.text), timestamp: entry.timestamp } });
          continue;
        }
        const item = narrativeMessage(entry);
        if (item) messages.push({ source: 'history', entryId: item.id, runId: entry.runId,
          message: { role: item.role, content: item.text, timestamp: item.timestamp } });
      }
      nodes.set(node.id, { id: node.id, kind: node.kind, name: '上下文', enabled: true, messages });
    } else {
      const content = texts.get(node.id);
      if (node.enabled && content?.trim()) messages.push({ source: 'system',
        message: { role: node.role, content, timestamp: 0 } });
      nodes.set(node.id, { id: node.id, kind: node.kind, name: node.name, role: node.role, enabled: node.enabled, messages });
    }
  }
  const input: RenderedMessage | undefined = snapshot.inputEntryId ? {
    source: 'input', entryId: snapshot.inputEntryId, runId: snapshot.runId ?? undefined,
    message: { role: 'user', content: snapshot.inputText, timestamp: 0 },
  } : undefined;
  return { nodes, input, activation: materials.activation,
    selection: materials.selection };
}
export type RenderedContext = Awaited<ReturnType<typeof renderContext>>;
