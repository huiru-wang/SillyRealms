import type { AssistantMessage, ToolResultMessage, UserMessage } from '@earendil-works/pi-ai';
import { escapeUTF8 } from 'entities';
import type { LoadedMaterial } from '../../../sessions/index.js';
import type { PromptNode } from '../../../../module/agent/definitions.js';
import type { SessionEntry } from '../../../sessions/index.js';
import type { ContextNodeDiagnostic, MessageSource } from '../../diagnostics.js';
import type { TemplateEnvironment } from './session-template.js';
import { renderTemplates } from '../../../../infrastructure/template-runtime/index.js';
import { AppError } from '../../../../platform/errors.js';
import type { ContextMaterials } from '../selection/index.js';

export type RenderedMessage = {
  message: { role: 'system' | 'user' | 'assistant'; content: string; timestamp: number } | AssistantMessage | ToolResultMessage | UserMessage;
  source: MessageSource;
  material?: Pick<LoadedMaterial, 'kind' | 'id'>;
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

function materialMessage({ kind, id, text }: LoadedMaterial, timestamp: number): RenderedMessage {
  const content = `<material kind="${kind}" id="${escapeUTF8(id)}">\n${escapeUTF8(text)}\n</material>`;
  return { source: 'material', material: { kind, id }, message: { role: 'user', content, timestamp } };
}

export function renderHistory(entries: readonly SessionEntry[]): RenderedMessage[] {
  const messages: RenderedMessage[] = [];
  const excluded = new Set<string>();
  for (const entry of entries) {
    if (entry.type === 'material') {
      const material = { ...entry.payload.details[0], text: entry.payload.text };
      messages.push({ ...materialMessage(material, entry.timestamp), entryId: entry.id, runId: entry.runId });
      continue;
    }
    if (entry.type !== 'message') continue;
    if (entry.role === 'assistant') {
      const { content, stopReason } = entry.payload.message;
      if (entry.extData.invalidCalls || (content.some(b => b.type === 'toolCall') &&
          (entry.extData.unfinalized || stopReason === 'error' || stopReason === 'aborted'))) {
        excluded.add(entry.id);
        continue;
      }
    }
    if (entry.role === 'toolResult' && excluded.has(entry.extData.tool.assistantEntryId)) continue;
    messages.push({ source: 'history',
      entryId: entry.id, runId: entry.runId,
      message: entry.payload.message as UserMessage | AssistantMessage | ToolResultMessage });
  }
  return messages;
}

type Slots = {
  summary?: RenderedMessage[];
  history?: RenderedMessage[];
  messages?: RenderedMessage[];
  input?: RenderedMessage[];
};

export async function renderContext(slots: Slots, materials: ContextMaterials | undefined, loaded: LoadedMaterial[],
  declarations: readonly PromptNode[], environment: TemplateEnvironment, signal?: AbortSignal) {
  const selected = declarations.filter(node => node.enabled !== false);
  const prompts = selected.flatMap(node => node.type === 'template' ? [{ id: node.id, prompt: node.content }] : []);
  const output = await renderTemplates({ nodes: prompts, ...environment }, signal);
  const texts = new Map(prompts.map((node, i) => [node.id, output[i]!]));
  const nodes = new Map<string, RenderedNode>();
  if (slots.messages?.length && !selected.some(n => n.type === 'messages' || n.type === 'context'))
    throw new AppError('INVALID_REQUEST', 'Provided context has no insertion point');
  for (const node of declarations) {
    const messages: RenderedMessage[] = [];
    const enabled = node.enabled !== false;
    if (enabled) {
      if (node.type === 'template') {
        const content = texts.get(node.id);
        if (content?.trim()) {
          messages.push({ source: 'system', message: { role: node.role, content, timestamp: 0 } });
        }
      } else if (node.type === 'context') {
        messages.push(...(slots.summary ?? []), ...(slots.history ?? []), ...(slots.messages ?? []));
      } else {
        messages.push(...(slots[node.type] ?? []));
        if (node.type === 'input') for (const item of loaded) messages.push(materialMessage(item, 0));
      }
    }
    nodes.set(node.id, { id: node.id, kind: node.type, name: node.id, enabled, messages,
      ...(node.type === 'template' ? { role: node.role } : {}) });
  }
  return { nodes, selection: materials?.selection ?? { characters: [], lore: [] } };
}

export type RenderedContext = Awaited<ReturnType<typeof renderContext>>;
