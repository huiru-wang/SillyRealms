import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import { escapeUTF8 } from 'entities';
import type { ContextActivation, LoadedMaterial } from '../../../sessions/index.js';
import type { PresetNode } from '../../../presets/index.js';
import type { SessionContext } from '../capture/index.js';
import type { ContextNodeDiagnostic, MessageSource } from '../../diagnostics.js';
import type { TemplateEnvironment } from './session-template.js';
import { renderPresetPrompts } from './preset-prompts.js';
import { narrativeMessage } from '../history/index.js';
import type { ContextMaterials } from '../activation/index.js';

export type RenderedMessage = {
  message: { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number } | AssistantMessage | ToolResultMessage;
  source: MessageSource;
  material?: Pick<LoadedMaterial, 'role' | 'materialId'>;
  entryId?: string;
  runId?: string;
  tokensBefore?: number;
};
export type RenderedNode = {
  id: string; kind: ContextNodeDiagnostic['kind']; name: string; enabled: boolean;
  role?: ContextNodeDiagnostic['role']; messages: RenderedMessage[];
};

export function summaryMessage(content: string, timestamp = 0): RenderedMessage {
  return { source: 'summary', message: { role: 'system', content, timestamp } };
}

function materialMessage({ role, materialId, text }: LoadedMaterial, timestamp: number): RenderedMessage {
  const content = `<material kind="${role}" id="${escapeUTF8(materialId)}">\n${escapeUTF8(text)}\n</material>`;
  return { source: 'material', material: { role, materialId }, message: { role: 'user', content, timestamp } };
}

type RenderInput = Pick<SessionContext, 'historyEntries' | 'summaryEntryId' | 'summaryTimestamp' | 'tokensBefore'> & {
  inputText: string;
  inputEntryId?: string;
};

export async function renderContext(snapshot: RenderInput, materials: ContextMaterials, loaded: LoadedMaterial[], presetNodes: readonly PresetNode[], environment: TemplateEnvironment, signal?: AbortSignal) {
  const texts = await renderPresetPrompts(presetNodes, environment, signal);

  const nodes = new Map<string, RenderedNode>();
  const residentMaterials: ContextActivation = { lorebook: [], characters: [] };
  for (const node of presetNodes) {
    const messages: RenderedMessage[] = [];
    if (node.kind === 'context') {
      if (materials.context.summary) messages.push({ ...summaryMessage(materials.context.summary, snapshot.summaryTimestamp), tokensBefore: snapshot.tokensBefore, entryId: snapshot.summaryEntryId ?? undefined });
      for (const entry of snapshot.historyEntries) {
        const native = entry.type === 'model_message' ? entry.payload.modelMessage : entry.extData.modelMessage;
        if (native && typeof native === 'object' && !Array.isArray(native) && native.role === entry.role
          && (native.role === 'assistant' || native.role === 'toolResult') && Array.isArray(native.content)) {
          messages.push({ source: 'history', entryId: entry.id, runId: entry.runId,
            message: native as unknown as AssistantMessage | ToolResultMessage });
          continue;
        }
        if (entry.type === 'material') {
          const material = { role: entry.role, materialId: entry.materialId, text: String(entry.payload.text) };
          messages.push({ ...materialMessage(material, entry.timestamp), entryId: entry.id, runId: entry.runId });
          continue;
        }
        const item = narrativeMessage(entry);
        if (item) messages.push({ source: item.id === snapshot.inputEntryId ? 'input' : 'history', entryId: item.id, runId: entry.runId,
          message: { role: item.role, content: item.text, timestamp: item.timestamp } });
      }
      if (snapshot.inputText && snapshot.inputEntryId === undefined) messages.push({
        source: 'input',
        message: { role: 'user', content: snapshot.inputText, timestamp: 0 },
      });
      for (const material of loaded) messages.push(materialMessage(material, 0));
      nodes.set(node.id, { id: node.id, kind: node.kind, name: '上下文', enabled: true, messages });
    } else {
      const content = texts.get(node.id);
      if (node.enabled && content?.trim()) {
        messages.push({ source: 'system', message: { role: node.role, content, timestamp: 0 } });
        if (node.id === 'characterInfo') residentMaterials.characters = materials.data.characters.map(item => item.id);
        if (node.id === 'worldInfo') residentMaterials.lorebook = materials.data.lorebook.entries.map(item => item.id);
      }
      nodes.set(node.id, { id: node.id, kind: node.kind, name: node.name, role: node.role, enabled: node.enabled, messages });
    }
  }
  return { nodes, residentMaterials, selection: materials.selection };
}
export type RenderedContext = Awaited<ReturnType<typeof renderContext>>;
