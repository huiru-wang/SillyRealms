import { createContextReader } from '../../lib/context-variable.js';
import { readLorebookVariable } from '../../lib/lorebook-variable.js';
import { readCharacterVariable } from '../../lib/character-variable.js';
import { systemVariableNames } from '../../../../modules/presets/service.js';
import { parsePromptTemplate } from '../../../../lib/prompt-template.js';
import type { ModelInfo, ModelMessage, ModelParameters } from '../../../../infrastructure/model/client.js';
import type { ContextActivation } from '../../../../modules/sessions/service.js';
import type { ContextSnapshot } from '../../capture.js';
import type { CharacterSpriteCatalogItem } from '../../../../modules/worlds/service.js';
import { resolveContextCapabilities } from '../../capabilities.js';
import type { ContextDiagnostics, ContextNodeDiagnostic } from '../../diagnostics.js';
import { contextBudget } from '../../lib/budget.js';
import { estimateInputTokens } from '../../lib/estimate.js';
import { readStateVariable } from '../../lib/state-variable.js';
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
export function compileNarrativeContext(snapshot: ContextSnapshot, model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>): CompiledNarrativeContext {
  const config = snapshot.preset.config, messages: ModelMessage[] = [];
  const nodes: ContextNodeDiagnostic[] = [], composition = emptyComposition();
  const capabilities = resolveContextCapabilities(config, snapshot.materials, snapshot.characterSpriteCatalog);
  // Select the recent assistant entries before applying the candidate's history window.
  let modelNotes: ReturnType<typeof buildNarrativeNotes> | undefined;
  const readContext = createContextReader(snapshot.materials.context);
  for (const node of config.nodes) {
    const diagnostic: ContextNodeDiagnostic = {
      id: node.id, name: node.name, kind: node.kind, role: node.role, enabled: node.enabled, included: false,
      reason: node.enabled ? 'empty' : 'disabled', source: 'preset', messageIndexes: [],
    };
    nodes.push(diagnostic);
    if (!node.enabled) continue;
    if (node.id === 'worldState' && !capabilities.worldState) {
      diagnostic.reason = 'no_active_state';
      continue;
    }
    if (node.id === 'userInput' && snapshot.inputEntryId === null) continue;
    const start = messages.length;
    const modelNoteEntryIds: string[] = [];
    let pending = '', pendingComposition = emptyComposition();
    const append = (value: string, category: keyof ContextComposition) => {
      pending += value;
      pendingComposition[category] += byteLength(value);
    };
    const flush = () => {
      if (pending.trim()) {
        messages.push({ role: node.role === 'auto' ? 'system' : node.role, content: pending, timestamp: 0 });
        composition.systemBytes += pendingComposition.systemBytes + messageOverhead;
        composition.summaryBytes += pendingComposition.summaryBytes;
        composition.historyBytes += pendingComposition.historyBytes;
      }
      pending = '';
      pendingComposition = emptyComposition();
    };
    for (const segment of parsePromptTemplate(node.prompt, systemVariableNames)) {
      if (segment.type === 'text') { append(segment.value, 'systemBytes'); continue; }
      if (segment.type === 'state') {
        append(readStateVariable(segment, snapshot.materials.records), 'systemBytes');
        continue;
      }
      if (segment.type === 'characters') {
        append(readCharacterVariable(segment, snapshot.materials.characters), 'systemBytes');
        continue;
      }
      if (segment.type === 'lorebook') {
        append(readLorebookVariable(segment, snapshot.materials.lore), 'systemBytes');
        continue;
      }
      if (segment.type === 'variable') {
        append(snapshot.materials.variables[segment.name].value, segment.name === 'user.input' ? 'historyBytes' : 'systemBytes');
        continue;
      }
      const selected = readContext(segment, node.role === 'auto');
      if (selected.type === 'text') {
        append(selected.value, 'historyBytes');
        pendingComposition.historyBytes -= selected.summaryBytes;
        pendingComposition.summaryBytes += selected.summaryBytes;
      } else {
        flush();
        if (selected.summary) {
          messages.push({ role: 'system', content: selected.summary, timestamp: 0 });
          composition.summaryBytes += byteLength(selected.summary) + messageOverhead;
        }
        for (const item of selected.history) {
          modelNotes ??= buildNarrativeNotes(snapshot.historyEntries, capabilities);
          const notes = modelNotes.get(item.id);
          if (notes?.length) modelNoteEntryIds.push(item.id);
          const content = renderModelNotes(item.text, notes);
          messages.push({ role: item.role, content, timestamp: item.timestamp });
          composition.historyBytes += byteLength(content) + messageOverhead;
        }
      }
    }
    flush();
    diagnostic.messageIndexes = Array.from({ length: messages.length - start }, (_, i) => start + i);
    diagnostic.included = messages.length > start;
    diagnostic.reason = diagnostic.included ? 'included' : 'empty';
    if (modelNoteEntryIds.length) diagnostic.modelNoteEntryIds = modelNoteEntryIds;
  }
  const { maxTokens, inputBudget } = contextBudget(config, model);
  const estimatedInputTokens = estimateInputTokens(messages);
  return {
    messages, maxTokens, inputBudget, estimatedInputTokens,
    allowedStateUpdateRoots: capabilities.stateUpdate ? [...snapshot.materials.activeRoots] : [],
    characterSpriteCatalog: snapshot.characterSpriteCatalog,
    context: {
      apiModelConfigId: snapshot.modelConfig.id, contextWindowTokens: model.contextWindow,
      contextComposition: composition,
    },
    activation: snapshot.materials.activation,
    diagnostics: {
      nodes, characters: snapshot.materials.selection.characters, lore: snapshot.materials.selection.lore,
      activeRoots: [...snapshot.materials.activeRoots], messageCount: messages.length, estimatedInputTokens, inputBudget,
    },
    modelParameters: config.modelParameters,
  };
}
