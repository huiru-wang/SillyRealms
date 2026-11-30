import { createContextReader } from './lib/context-variable.js';
import { readLorebookVariable } from './lib/lorebook-variable.js';
import { readCharacterVariable } from './lib/character-variable.js';
import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import { AppError } from '../../errors.js';
import { parsePromptTemplate } from '../../lib/prompt-template.js';
import { replyVariableNames } from '../../modules/presets/service.js';
import type { ModelClient, ModelMessage } from '../../infrastructure/model/client.js';
import type { ContextSources } from './capture.js';
import { contextBudget } from './lib/budget.js';
import { estimateInputTokens } from './lib/estimate.js';
import { readStateVariable } from './lib/state-variable.js';
import { readSummary } from './stages/compact/saved-summary.js';
import { historyBoundaries, narrativeMessage, projectHistory } from './stages/history/index.js';
import { selectNarrativeMaterials } from './stages/materials/index.js';

export type ReplyAssistSources = Omit<ContextSources, 'worlds' | 'sessions'> & {
  sessions: Pick<ContextSources['sessions'], 'require' | 'getHistory'>;
  worlds: Pick<ContextSources['worlds'], 'require'>;
  modelClient: Pick<ModelClient, 'resolve' | 'assertMessageOrder'>;
};
export type ReplyAssistInput = { sessionId: string; presetId: string; draftText: string; signal: AbortSignal };

/** Capture and compile synchronously under the session lock. No persistence or event ports. */
export function prepareReplyAssistContext(deps: ReplyAssistSources, input: ReplyAssistInput) {
  if (input.signal.aborted) throw new AppError('RUN_STOPPED');
  const session = deps.sessions.require(input.sessionId);
  const preset = deps.presets.require(input.presetId, 'reply_assist');
  if (preset.type !== 'reply_assist') throw new AppError('PRESET_TYPE_MISMATCH');
  if (!preset.apiModelConfigId) throw new AppError('REPLY_ASSIST_MODEL_NOT_CONFIGURED');
  const binding = deps.models.require(preset.apiModelConfigId);
  const model = deps.modelClient.resolve(binding.providerId, binding.modelId);
  const { inputBudget, maxTokens } = contextBudget(preset.config, model);
  const world = deps.worlds.require(session.worldId);
  const locale = deps.settings.getOptional()?.locale ?? DEFAULT_LOCALE;
  const views = deps.state.getViews({ worldId: world.id, sessionId: session.id, entryId: session.tipEntryId });
  const nodes = preset.config.nodes
    .filter(node => node.enabled && (node.id !== 'sessionGoal' || session.runtimeConfig.replyAssistGoal.trim()))
    .map(node => ({ role: node.role, segments: parsePromptTemplate(node.prompt, replyVariableNames) }));
  const includeHistory = nodes.some(node => node.segments.some(part => part.type === 'context'));
  const entries = includeHistory ? deps.sessions.getHistory(session.id) : [];
  const messages = entries.filter(entry => entry.type === 'message');
  const boundaries = historyBoundaries(messages);
  // An interrupted, reasoning-only tail may have no visible prose. Keep the last usable scene.
  let lastVisible = messages.length - 1;
  while (lastVisible >= 0 && !narrativeMessage(messages[lastVisible]!)) lastVisible--;
  const protectedStart = boundaries.filter(start => start <= lastVisible).at(-1) ?? 0;
  const saved = readSummary(entries, messages, protectedStart);
  const task = input.draftText.trim() ? '根据以下尚未发送的草稿，保留玩家意图并输出完整的新草稿。\n\n' + input.draftText
    : '请以当前玩家身份生成下一条可直接发送的输入。';

  const compile = (start: number, summary: string) => {
    const history = projectHistory(messages.slice(start));
    const materials = selectNarrativeMaterials({ locale, world, views, userCharacterId: session.userCharacterId,
      history, summary, inputText: input.draftText }, deps.state);
    const readContext = createContextReader(materials.context);
    const result: ModelMessage[] = [];
    for (const node of nodes) {
      let text = '';
      const flush = () => {
        if (text.trim()) result.push({ role: node.role === 'auto' ? 'system' : node.role, content: text });
        text = '';
      };
      for (const part of node.segments) {
        if (part.type === 'text') text += part.value;
        else if (part.type === 'characters') text += readCharacterVariable(part, materials.characters);
        else if (part.type === 'state') text += readStateVariable(part, materials.records);
        else if (part.type === 'lorebook') text += readLorebookVariable(part, materials.lore);
        else if (part.type === 'variable') {
          text += part.name === 'session.reply.assist.goal' ? session.runtimeConfig.replyAssistGoal : materials.variables[part.name].value;
        } else {
          const selected = readContext(part, node.role === 'auto');
          if (selected.type === 'text') text += selected.value;
          else {
            flush();
            if (selected.summary) result.push({ role: 'system', content: selected.summary });
            for (const item of selected.history) result.push({ role: item.role, content: item.text, timestamp: item.timestamp });
          }
        }
      }
      flush();
    }
    result.push({ role: 'user', content: task });
    return result;
  };
  for (const start of boundaries) {
    if (start < (saved?.coveredCount ?? 0) || start > protectedStart) continue;
    for (const summary of saved ? [saved.text, ''] : ['']) {
      const candidate = compile(start, summary);
      if (estimateInputTokens(candidate) > inputBudget) continue;
      deps.modelClient.assertMessageOrder(model, candidate);
      return { messages: candidate, model, maxTokens, credentialRef: binding.credentialRef, modelParameters: preset.config.modelParameters };
    }
  }
  throw new AppError('CONTEXT_BUDGET_EXCEEDED');
}
