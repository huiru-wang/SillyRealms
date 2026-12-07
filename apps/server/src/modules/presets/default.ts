import { resourceError, type InitialData } from '../../infrastructure/initial-data/catalog.js';
import type { Preset } from './types.js';
import { presetDocumentSchema, type PresetDocument } from './schema.js';

export function builtinPresets(catalog: InitialData) {
  return new Map(catalog.presets.map(({ id, file, document }) => {
    try {
      return [id, { file, value: presetDocumentSchema.parse(document) }] as const;
    } catch (error) {
      throw resourceError('presets/' + file + ' (' + id + ')', error);
    }
  }));
}

const previousNarrativeMain = "你是当前世界的叙事者。依据世界与人物设定、历史、当前状态和用户输入，连贯完成本轮叙事。\n\n用户扮演「<%- user.name %>」（角色 ID：<%- user.id %>）。尊重用户对自身角色重要行动与对白的决定权。保持人物、场景与事实一致，遵守人物的在场情况和知情范围。叙述自然具体，避免重复总结。\n\n正文使用 <%- system.language %>。保留专有名称及明确要求原文的引用。";

/** Refresh only the factory text from the previous edition of the standard preset. */
export function upgradeStandardNarrativeMain(installed: Preset, template: PresetDocument) {
  if (installed.id !== 'sr-default-preset' || installed.type !== 'narrative' || template.type !== 'narrative') return false;
  const main = installed.config.nodes.find(node => node.id === 'main');
  if (main?.kind !== 'system' || main.name !== '主提示' || main.prompt !== previousNarrativeMain) return false;
  const replacement = template.config.nodes.find(node => node.id === 'main');
  if (replacement?.kind !== 'system' || (main.prompt === replacement.prompt && main.name === replacement.name)) return false;
  main.name = replacement.name;
  main.prompt = replacement.prompt;
  return true;
}
