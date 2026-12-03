import {i18n} from '../../i18n/instance.ts';
import { samplingError, samplingFields, samplingValues } from './sampling.ts';
import type { WebPreset, PresetDetail, PresetInput, PresetSummary } from './types.js';

import { expectedSystemOrder, expectedPromptKind, systemNodeCanDisable } from '@sillyrealms/sdk/preset-nodes';

export function presetsByLastUpdate(narrative: readonly PresetSummary[], replyAssist: readonly PresetSummary[]) {
  return [...narrative, ...replyAssist].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export function fromServer(raw: PresetDetail): WebPreset {
  return {
    id: raw.id, type: raw.type,
    apiModelConfigId: raw.apiModelConfigId ?? null,
    name: raw.name,
    description: raw.description ?? '',
    contextStrategy: raw.config.contextStrategy.strategy,
    ...(raw.type === 'narrative' ? { maxContextTokens: raw.config.contextStrategy.maxContextTokens } : {}),
    maxOutputTokens: raw.config.contextStrategy.maxOutputTokens,
    ...raw.config.modelParameters,
    summaryPrompt: raw.config.contextStrategy.summaryPrompt,
    nodes: structuredClone(raw.config.nodes),
    revision: raw.revision,
  };
}

export function getPresetValidationError(preset: WebPreset): string | null {
  if (preset.contextStrategy === 'rolling_summary' && !preset.summaryPrompt.trim()) return i18n.t('presets:theSummaryPromptCannotBeEmpty');
  if (!preset.name.trim()) return i18n.t('presets:enterAPresetName');
  if (!['rolling_summary', 'sliding_window'].includes(preset.contextStrategy)) return i18n.t('presets:selectAContextStrategy');
  if (preset.type === 'narrative' && (!Number.isSafeInteger(preset.maxContextTokens) || (preset.maxContextTokens ?? 0) < 2)) return i18n.t('presets:enterValidInputAndOutputTokenBudgets');
  if (!Number.isSafeInteger(preset.maxOutputTokens) || preset.maxOutputTokens < 1) return i18n.t('presets:enterValidOutputTokenBudget');
  for (const field of samplingFields) {
    const error = samplingError(field, preset[field.key]);
    if (error) return error;
  }
  if (typeof preset.thinkingEnabled !== 'boolean') return i18n.t('presets:chooseWhetherToEnableReasoning');
  if (preset.thinkingLevel !== undefined && !['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(preset.thinkingLevel)) return i18n.t('presets:selectAValidReasoningLevel');
  const systemIds = expectedSystemOrder(preset.type, preset.nodes);
  const ids = new Set<string>();
  for (const node of preset.nodes) {
    if (!node.id || ids.has(node.id)) return i18n.t('presets:checkTheNodeNamePromptAndId');
    ids.add(node.id);
    if (node.kind === 'context') {
      if (node.id !== 'context' || Object.keys(node).length !== 2) return i18n.t('presets:systemNodeRolesAndEnablementRulesCannot');
      continue;
    }
    if (['context', 'chatHistory', 'personaInfo'].includes(node.id) || !node.name?.trim() || typeof node.prompt !== 'string' || typeof node.enabled !== 'boolean') return i18n.t('presets:checkTheNodeNamePromptAndId');
    const kind = expectedPromptKind(preset.type, node.id, node.kind);
    if (kind === 'system' || kind === 'postprocess') {
      const role = node.id === 'userInput' ? 'user' : 'system';
      if (node.kind !== kind || node.role !== role || (kind === 'system' && !systemNodeCanDisable(preset.type, node.id) && !node.enabled)) return i18n.t('presets:systemNodeRolesAndEnablementRulesCannot');
    } else if (kind !== 'custom' || node.kind !== 'custom' || !['system', 'user', 'assistant'].includes(node.role)) {
      return i18n.t('presets:checkTheMessageRoleOfTheCustom');
    }
  }
  if (systemIds.some(id => !ids.has(id))) return i18n.t('presets:thePresetIsMissingRequiredSystemNodes');
  const builtinOrder = preset.nodes.filter(node => node.kind === 'system' || node.kind === 'context').map(node => node.id);
  if (builtinOrder.join(',') !== systemIds.join(',')) return i18n.t('presets:keepSystemNodesInTheirRequiredOrder');
  return null;
}

export function presetInput(preset: WebPreset):PresetInput {
  return {
    type:preset.type,apiModelConfigId:preset.apiModelConfigId??null,name:preset.name.trim(),description:preset.description,
    config:{
      schemaVersion:5,nodes:structuredClone(preset.nodes),
      contextStrategy:{strategy:preset.contextStrategy,...(preset.type==='narrative'?{maxContextTokens:preset.maxContextTokens}:{}),maxOutputTokens:preset.maxOutputTokens,summaryPrompt:preset.summaryPrompt},
      modelParameters:{...samplingValues(preset),thinkingEnabled:preset.thinkingEnabled,...(preset.thinkingLevel===undefined?{}:{thinkingLevel:preset.thinkingLevel})},
    },
  };
}
