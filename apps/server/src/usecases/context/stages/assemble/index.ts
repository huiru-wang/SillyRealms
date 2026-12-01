import { renderPresetPrompts } from '../../lib/preset-prompts.js';
import type { NarrativeMaterials } from '../materials/index.js';
import type { ModelInfo, ModelMessage, ModelParameters } from '../../../../infrastructure/model/client.js';
import type { ContextActivation } from '../../../../modules/sessions/service.js';
import type { ContextSnapshot } from '../../capture.js';
import type { CharacterSpriteCatalogItem } from '../../../../modules/worlds/service.js';
import { resolveContextCapabilities } from '../../capabilities.js';
import type { ContextDiagnostics, ContextNodeDiagnostic } from '../../diagnostics.js';
import { contextBudget } from '../../lib/budget.js';
import { estimateInputTokens } from '../../lib/estimate.js';
import { buildNarrativeNotes, renderModelNotes } from '../model-notes/index.js';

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
  diagnostics: ContextDiagnostics;
  activation: ContextActivation;
};

/** Pure compilation of the selected history; budget enforcement belongs to context preparation. */
export async function compileNarrativeContext(snapshot: ContextSnapshot & { materials: NarrativeMaterials }, model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>, signal?: AbortSignal): Promise<CompiledNarrativeContext> {
  const config = snapshot.preset.config, messages: ModelMessage[] = [];
  const nodes: ContextNodeDiagnostic[] = [], composition = emptyComposition();
  const capabilities = resolveContextCapabilities(config, snapshot.state, snapshot.characterSpriteCatalog);
  // Select the recent assistant entries before applying the candidate's history window.
  let modelNotes: ReturnType<typeof buildNarrativeNotes> | undefined;
  const { history, summary } = snapshot.materials.context;
  const rendered = await renderPresetPrompts(config.nodes, snapshot.materials,
    { input: snapshot.inputText, hasUserInput: snapshot.inputEntryId !== null }, signal);
  for (const node of config.nodes) {
    const diagnostic: ContextNodeDiagnostic = {
      id: node.id, kind: node.kind,
      ...(node.kind === 'context' ? { name: '上下文', enabled: true } : { name: node.name, role: node.role, enabled: node.enabled }),
      included: false, reason: 'empty', source: 'preset', messageIndexes: [],
    };
    nodes.push(diagnostic);
    if (!diagnostic.enabled) { diagnostic.reason = 'disabled'; continue; }
    const start = messages.length;
    const modelNoteEntryIds: string[] = [];
    if (node.kind === 'context') {
      if (summary) {
        messages.push({ role: 'system', content: summary, timestamp: 0 });
        composition.summaryBytes += byteLength(summary) + messageOverhead;
      }
      for (const item of history) {
        modelNotes ??= buildNarrativeNotes(snapshot.historyEntries, capabilities, snapshot.characterSpriteCatalog);
        const notes = modelNotes.get(item.id);
        if (notes?.length) modelNoteEntryIds.push(item.id);
        const content = renderModelNotes(item.text, notes);
        messages.push({ role: item.role, content, timestamp: item.timestamp });
        composition.historyBytes += byteLength(content) + messageOverhead;
      }
    } else {
      const content = rendered.get(node.id) ?? '';
      const historyBytes = node.id === 'userInput' ? byteLength(content) : 0;
      if (content.trim()) {
        messages.push({ role: node.role, content, timestamp: 0 });
        composition.historyBytes += historyBytes;
        composition.systemBytes += byteLength(content) - historyBytes + messageOverhead;
      }
    }
    diagnostic.messageIndexes = Array.from({ length: messages.length - start }, (_, i) => start + i);
    diagnostic.included = messages.length > start;
    diagnostic.reason = diagnostic.included ? 'included' : 'empty';
    if (modelNoteEntryIds.length) diagnostic.modelNoteEntryIds = modelNoteEntryIds;
  }
  const { maxTokens, inputBudget } = contextBudget(config, model);
  const estimatedInputTokens = estimateInputTokens(messages);
  return {
    messages, maxTokens, inputBudget, estimatedInputTokens,
    allowedStateUpdateRoots: capabilities.allowedStateUpdateRoots,
    characterSpriteCatalog: snapshot.characterSpriteCatalog,
    context: {
      apiModelConfigId: snapshot.modelConfig.id, contextWindowTokens: model.contextWindow,
      contextComposition: composition,
    },
    activation: snapshot.materials.activation,
    diagnostics: {
      nodes, characters: snapshot.materials.selection.characters, lore: snapshot.materials.selection.lore,
      allowedStateUpdateRoots: capabilities.allowedStateUpdateRoots, messageCount: messages.length, estimatedInputTokens, inputBudget,
    },
    modelParameters: config.modelParameters,
  };
}
