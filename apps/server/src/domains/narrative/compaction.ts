import { randomUUID } from 'node:crypto';
import type { Agent, AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import { DEFAULT_COMPACTION_SETTINGS, estimateTokens, findCutPoint, type SessionMessageEntry } from '@earendil-works/pi-coding-agent';
import { AppError } from '../../platform/errors.js';
import type { RunWritePermit } from '../../infrastructure/cache/index.js';
import type { RequestMetrics, SessionService } from '../sessions/index.js';
import type { Preset } from '../presets/index.js';
import type { InputMeter } from './input-budget.js';
import type { PublishProgress } from './record-run.js';
import { measuredStream } from './usage.js';
import { summarize } from './summarize.js';

const TRIGGER_RATIO = 0.9;
const HISTORY_TARGET_RATIO = 0.6;

type Policy = Preset['config']['contextStrategy'];
export function requestBudget(model: Agent['state']['model'], policy: Policy) {
  const output = Math.min(policy.maxOutputTokens, model.maxTokens);
  const input = Math.min(policy.maxContextTokens, model.contextWindow - output);
  if (input < 1) throw new AppError('INVALID_MODEL_BUDGET');
  return { input, output };
}

type Compaction = {
  agent: Agent; stream: StreamFn; sessions: SessionService; permit: RunWritePermit;
  entries: Map<AgentMessage, string>; userEntryId: string; policy: Policy; meter: InputMeter;
  metrics: RequestMetrics; publish: PublishProgress; signal: AbortSignal;
  presetNodes: () => { name: string; tokens: number }[];
};

// Pi chooses the message boundary. The pending input stays verbatim even if
// earlier tool exchanges in the same turn need to move into the summary.
function selectCut(path: SessionMessageEntry[], inputIndex: number, messages: AgentMessage[],
  meter: InputMeter, target: number, keepRecent: number, prior?: AgentMessage) {
  const input = path[inputIndex]!.message;
  const tailWithoutOldest = path.slice(1).reduce((sum, row) => sum + estimateTokens(row.message), 0);
  let keep = Math.max(1, Math.min(DEFAULT_COMPACTION_SETTINGS.keepRecentTokens, tailWithoutOldest, keepRecent));
  for (;;) {
    const { firstKeptEntryIndex: cut } = findCutPoint(path, 0, path.length, keep);
    // A cut before any result would strand the corresponding assistant in the summary.
    if (path[cut]?.message.role === 'toolResult') throw new AppError('INVALID_NARRATIVE_HISTORY');
    const history = path.slice(0, cut).map(row => row.message).filter(message => message !== input);
    if (history.length) {
      const omitted = new Set(history);
      const tail = messages.filter(message => !omitted.has(message) && message !== prior);
      if (meter.estimate(tail) <= target) {
        return { firstKeptEntryId: path[cut]!.id, retainedInputEntryId: cut > inputIndex ? path[inputIndex]!.id : undefined,
          history, tail };
      }
    }
    if (keep === 1) return undefined;
    keep = Math.max(1, Math.floor(keep / 2));
  }
}

export function createCompactor({ agent, stream, sessions, permit, entries, userEntryId, policy, meter,
  metrics, publish, signal, presetNodes }: Compaction) {
  const budget = requestBudget(agent.state.model, policy);
  return async (messages: AgentMessage[], estimated: number, force = false) => {
    const rolling = policy.strategy === 'rolling_summary';
    if (!force && (rolling ? estimated < Math.ceil(budget.input * TRIGGER_RATIO) : estimated <= budget.input)) return messages;
    const path: SessionMessageEntry[] = [];
    for (const message of messages) {
      const id = entries.get(message);
      if (id) path.push({ type: 'message', id, parentId: path.at(-1)?.id ?? null,
        timestamp: new Date(message.timestamp).toISOString(), message });
    }
    const inputIndex = path.findIndex(row => row.id === userEntryId);
    if (inputIndex < 0) throw new AppError('INVALID_NARRATIVE_HISTORY');
    const input = path[inputIndex]!;
    // A continuation must retain the assistant invocation and its whole result batch.
    // Fresh keyword material remains protected through the first main request.
    let lastBoundary = inputIndex;
    for (let index = inputIndex + 1; index < path.length; index++) {
      const message = path[index]!.message;
      if (message.role === 'assistant' && message.content.some(block => block.type === 'toolCall')) lastBoundary = index;
    }
    const eligible = path.slice(0, lastBoundary + 1);
    const older = new Set(eligible.slice(0, -1).filter(row => row !== input).map(row => row.message));
    const prior = rolling ? messages.find(message => message.role === 'compactionSummary') : undefined;
    const fixed = messages.filter(message => !older.has(message) && message !== prior);
    const fixedTokens = meter.estimate(fixed);
    function fail(kind: 'fixed' | 'boundary' | 'summary', tokens: number): never {
      metrics.budgetFailure = { kind, estimatedInput: tokens, inputLimit: budget.input, fixedTokens, nodes: presetNodes() };
      throw new AppError(kind === 'summary' ? 'SUMMARY_CAPACITY_EXCEEDED' : 'CONTEXT_BUDGET_EXCEEDED');
    }
    if (fixedTokens > budget.input) fail('fixed', fixedTokens);

    // Prefer a cut before this turn. Move into closed tool exchanges only when needed.
    const beforeTurn = path.slice(0, inputIndex + 1);
    const room = budget.input - fixedTokens;
    const historyTarget = Math.floor(room * HISTORY_TARGET_RATIO);
    const summary: AgentMessage = { role: 'compactionSummary', summary: '', tokensBefore: estimated, timestamp: Date.now() };
    const envelope = rolling ? meter.size(summary) : 0;
    const summaryReserve = Math.min(budget.output, Math.ceil(historyTarget / 2)) + envelope;
    const keepRecent = rolling ? Math.max(0, historyTarget - summaryReserve) : room;
    const choose = (target: number) => {
      const select = (candidates: SessionMessageEntry[]) =>
        selectCut(candidates, inputIndex, messages, meter, target, keepRecent, prior);
      return select(beforeTurn) ?? (lastBoundary > inputIndex ? select(eligible) : undefined);
    };
    const rawBefore = meter.estimate(messages);
    // Leave space for at least one output token and require the rebuilt input to shrink.
    const summaryLimit = Math.min(budget.input, rawBefore - 1) - envelope;
    const hardTailLimit = summaryLimit - 1;
    const cut = rolling ? choose(Math.min(fixedTokens + keepRecent, hardTailLimit)) ?? choose(hardTailLimit) : choose(budget.input);
    if (!cut) {
      if (estimated <= budget.input) {
        if (force) throw new AppError('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
        return messages;
      }
      return fail('boundary', estimated);
    }
    if (!rolling) return cut.tail;

    const id = randomUUID(), summaryMetrics: RequestMetrics = { requests: [] };
    publish('run.summarizing', {});
    try {
      signal.throwIfAborted();
      const apiKey = await agent.getApiKey?.(agent.state.model.provider);
      const tailTokens = meter.estimate(cut.tail);
      const available = summaryLimit - tailTokens;
      const preferred = fixedTokens + historyTarget - tailTokens - envelope;
      const maxTokens = Math.min(budget.output, available, preferred > 0 ? preferred : available);
      const text = await summarize({ model: agent.state.model, stream: measuredStream(stream, summaryMetrics),
        apiKey, signal, sessionId: permit.sessionId, prompt: policy.summaryPrompt, history: cut.history,
        previousSummary: prior?.summary, maxTokens });
      signal.throwIfAborted();
      const checkpoint = { ...summary, summary: text };
      const first = prior ?? path[0]!.message;
      const kept = new Set(cut.tail);
      const next = messages.flatMap(message => {
        if (message === first) return kept.has(message) ? [checkpoint, message] : [checkpoint];
        return kept.has(message) ? [message] : [];
      });
      const after = meter.estimate(next);
      if (after > budget.input) fail('summary', after);
      if (after >= rawBefore) {
        if (force) throw new AppError('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
        fail('summary', after);
      }
      const parentId = sessions.require(permit.sessionId).tipEntryId;
      if (!parentId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      try {
        sessions.saveCompaction(permit, { id, text, firstKeptEntryId: cut.firstKeptEntryId,
          retainedInputEntryId: cut.retainedInputEntryId, parentId, tokensBefore: estimated, metrics: summaryMetrics });
      } catch (cause) {
        throw cause instanceof AppError ? cause : new AppError('MESSAGE_PERSIST_FAILED');
      }
      publish('run.summarized', { entryId: id });
      return next;
    } catch (error) {
      if (summaryMetrics.requests.length) sessions.recordSummaryAttempt(permit, id, summaryMetrics);
      throw error;
    }
  };
}
