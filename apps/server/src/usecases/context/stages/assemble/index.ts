import type { RenderedContext } from '../render/index.js';
import type { ModelInfo, ModelMessage, ModelParameters } from '../../../../infrastructure/model/client.js';
import type { ContextActivation } from '../../../../modules/sessions/service.js';
import type { ContextSnapshot } from '../capture/index.js';
import type { CharacterSpriteCatalogItem } from '../../../../modules/worlds/service.js';
import type { ContextDiagnostics, ContextNodeDiagnostic } from '../../diagnostics.js';
import { contextBudget } from '../compact/budget.js';
import { estimateInputTokens } from '../compact/estimate.js';

export type ContextComposition = { systemBytes: number; summaryBytes: number; historyBytes: number };
const emptyComposition = (): ContextComposition => ({ systemBytes: 0, summaryBytes: 0, historyBytes: 0 });
const byteLength = (value: string) => Buffer.byteLength(value, 'utf8');
// Keep composition comparable across runs; this framing is a convention, not billed tokens.
const messageOverhead = 16;

export type CompiledNarrativeContext = {
  messages: ModelMessage[];
  maxTokens: number;
  modelParameters: ModelParameters;
  estimatedInputTokens: number;
  inputBudget: number;
  allowedStateUpdateRoots: string[];
  characterSpriteCatalog: readonly CharacterSpriteCatalogItem[];
  context: {
    apiModelConfigId: string;
    contextWindowTokens: number;
    contextComposition: ContextComposition;
  };
  diagnostics: Omit<ContextDiagnostics, 'compaction'>;
  activation: ContextActivation;
};

export function assembleContext(snapshot: ContextSnapshot, rendered: RenderedContext,
  model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>): CompiledNarrativeContext {
  const nodes: ContextNodeDiagnostic[] = [], messages: ModelMessage[] = [];
  const composition = emptyComposition();
  for (const { messages: rows, ...node } of rendered.nodes.values()) {
    const indexes: number[] = [], modelNoteEntryIds: string[] = [];
    for (const row of rows) {
      indexes.push(messages.length);
      messages.push(row.message);
      const bytes = byteLength(row.message.content);
      if (row.source === 'summary') composition.summaryBytes += bytes + messageOverhead;
      else if (row.source === 'history') composition.historyBytes += bytes + messageOverhead;
      else if (row.source === 'input') {
        composition.historyBytes += bytes;
        composition.systemBytes += messageOverhead;
      } else composition.systemBytes += bytes + messageOverhead;
      if (row.hasNotes && row.entryId) modelNoteEntryIds.push(row.entryId);
    }
    nodes.push({ ...node, included: Boolean(indexes.length), reason: !node.enabled ? 'disabled' : indexes.length ? 'included' : 'empty',
      source: 'preset', messageIndexes: indexes, ...(modelNoteEntryIds.length ? { modelNoteEntryIds } : {}) });
  }
  const { maxTokens, inputBudget } = contextBudget(snapshot.preset.config, model);
  const estimatedInputTokens = estimateInputTokens(messages);
  const { activation, allowedStateUpdateRoots, selection } = rendered;
  return {
    messages, maxTokens, modelParameters: snapshot.preset.config.modelParameters, estimatedInputTokens, inputBudget,
    allowedStateUpdateRoots, characterSpriteCatalog: snapshot.characterSpriteCatalog, activation,
    context: { apiModelConfigId: snapshot.modelConfig.id, contextWindowTokens: model.contextWindow, contextComposition: composition },
    diagnostics: { nodes, ...selection, allowedStateUpdateRoots, messageCount: messages.length, estimatedInputTokens, inputBudget },
  };
}
