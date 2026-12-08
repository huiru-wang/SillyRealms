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

const previousReplyAssistMain = "你为当前玩家「<%- user.name %>」（角色 ID：<%- user.id %>）拟写下一条可直接发送的输入，使用<%- system.language %>。\n\n依据当前情境、已有对话、玩家身份与可见状态，生成一段自然、具体、便于继续互动的行动或话语。优先回应眼前事件，并在合理时推进当前目标。目标表示希望实现的方向，不代表已经发生的事实。\n\n如果本次提供了已有草稿，保留其中明确的玩家意图，整理为完整的新草稿。通常写一至三句；不得替其他角色决定反应，不得预先宣布行动结果或目标完成。\n\n只输出草稿正文，不加标题、解释、候选列表或外层代码块。<% if (session.reply.assist.goal.trim()) { %>\n\n当前目标：<%- session.reply.assist.goal %><% } %>";

/** Refresh only the factory text from the previous edition of the standard preset. */
export function upgradeStandardMain(installed: Preset, template: PresetDocument) {
  if (installed.type !== template.type) return false;
  const main = installed.config.nodes.find(node => node.id === 'main');
  if (main?.kind !== 'system') return false;
  const matchesPrevious = installed.type === 'narrative'
    ? installed.id === 'sr-default-preset' && main.name === '主提示' && main.prompt === previousNarrativeMain
    : installed.id === 'sr-default-reply-assist-preset' && main.name === '主提示词' && main.prompt === previousReplyAssistMain;
  if (!matchesPrevious) return false;
  const replacement = template.config.nodes.find(node => node.id === 'main');
  if (replacement?.kind !== 'system' || (main.prompt === replacement.prompt && main.name === replacement.name)) return false;
  main.name = replacement.name;
  main.prompt = replacement.prompt;
  return true;
}
