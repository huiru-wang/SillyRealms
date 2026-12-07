import { prepareStateMaterial } from './stages/capture/state-material.js';
import { DEFAULT_LOCALE } from '@sillyrealms/sdk/locale';
import { AppError } from '../../errors.js';
import type { ModelClient, ModelMessage } from '../../infrastructure/model/client.js';
import type { SessionService } from '../../modules/sessions/service.js';
import type { ContextSources } from './stages/capture/index.js';
import { contextBudget } from './stages/compact/budget.js';
import { estimateInputTokens } from './stages/compact/estimate.js';
import { readSummary } from './stages/compact/saved-summary.js';
import { historyBoundaries, narrativeMessage, projectHistory } from './stages/history/index.js';
import { renderPresetPrompts } from './stages/render/preset-prompts.js';
import { selectContextMaterials } from './stages/activation/index.js';

export type ReplyAssistSources = Omit<ContextSources, 'worlds' | 'sessions'> & {
  sessions: Pick<SessionService, 'require' | 'getHistory'>;
  worlds: Pick<ContextSources['worlds'], 'require'>;
  modelClient: Pick<ModelClient, 'resolve' | 'assertMessageOrder'>;
};
export type ReplyAssistInput = { sessionId: string; presetId: string; draftText: string; signal: AbortSignal };

/** Capture synchronously and render under the session lock. No persistence or event ports. */
export async function prepareReplyAssistContext(deps: ReplyAssistSources, input: ReplyAssistInput) {
  if (input.signal.aborted) throw new AppError('RUN_STOPPED');
  const session = deps.sessions.require(input.sessionId);
  const preset = deps.presets.require(input.presetId, 'reply_assist');
  if (preset.type !== 'reply_assist') throw new AppError('PRESET_TYPE_MISMATCH');
  if (!preset.apiModelConfigId) throw new AppError('REPLY_ASSIST_MODEL_NOT_CONFIGURED');
  const binding = deps.models.require(preset.apiModelConfigId, 'text-generation');
  const model = deps.modelClient.resolve(binding.providerId, binding.modelId);
  const { inputBudget, maxTokens } = contextBudget(preset.config, model);
  const world = deps.worlds.require(session.worldId);
  const locale = deps.settings.getOptional()?.locale ?? DEFAULT_LOCALE;
  const views = deps.state.getViews({ worldId: world.id, sessionId: session.id });
  const state = prepareStateMaterial(world, views, session.userCharacterId);
  const nodes = preset.config.nodes;
  const entries = deps.sessions.getHistory(session.id);
  const messages = entries.filter(entry => entry.type === 'message');
  const boundaries = historyBoundaries(messages);
  // An interrupted, reasoning-only tail may have no visible prose. Keep the last usable scene.
  let lastVisible = messages.length - 1;
  while (lastVisible >= 0 && !narrativeMessage(messages[lastVisible]!)) lastVisible--;
  const protectedStart = boundaries.filter(start => start <= lastVisible).at(-1) ?? 0;
  const saved = readSummary(entries, messages, protectedStart);
  const task = input.draftText.trim() ? '根据以下尚未发送的草稿，保留玩家意图并输出完整的新草稿。\n\n' + input.draftText
    : '请以当前玩家身份生成下一条可直接发送的输入。';

  const compile = async (start: number, summary: string) => {
    const history = projectHistory(messages.slice(start));
    const materials = selectContextMaterials({ locale, world, state, userCharacterId: session.userCharacterId,
      history, summary, inputText: input.draftText }, deps.state);
    const texts = await renderPresetPrompts(nodes, materials, { goal: session.runtimeConfig.replyAssistGoal }, input.signal);
    const result: ModelMessage[] = [];
    for (const node of nodes) {
      if (node.kind === 'context') {
        if (summary) result.push({ role: 'system', content: summary });
        for (const item of history) result.push({ role: item.role, content: item.text, timestamp: item.timestamp });
        continue;
      }
      const text = texts.get(node.id) ?? '';
      if (text.trim()) result.push({ role: node.role, content: text });
    }
    result.push({ role: 'user', content: task });
    return result;
  };
  for (const start of boundaries) {
    if (start < (saved?.coveredCount ?? 0) || start > protectedStart) continue;
    for (const summary of saved ? [saved.text, ''] : ['']) {
      const candidate = await compile(start, summary);
      if (estimateInputTokens(candidate) > inputBudget) continue;
      deps.modelClient.assertMessageOrder(model, candidate);
      return { messages: candidate, model, maxTokens, credentialRef: binding.credentialRef, modelParameters: preset.config.modelParameters };
    }
  }
  throw new AppError('CONTEXT_BUDGET_EXCEEDED');
}
