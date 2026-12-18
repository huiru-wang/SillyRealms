import { randomUUID } from 'node:crypto';
import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core';
import { convertToLlm } from '@earendil-works/pi-coding-agent';
import type { GenerationOptions } from '@sillyrealms/sdk/agent-contract';
import { AppError } from '../../platform/errors.js';
import { raceAbort } from '../../platform/race-abort.js';
import { emptyUsage, measuredStream, summarize, toPiMessage, type ExecutionStats } from '../agent/index.js';
import type { Checkpoint } from '../threads/index.js';
import type { PreparedContext } from './prepare.js';
import { historyUnits, type Unit } from './stages/history/index.js';
import { materialMessage } from './stages/render/index.js';
import { measureContext, type MessageSource } from './diagnostics.js';
import { createInputMeter, requestBudget, selectCompaction } from './input-budget.js';

type Cut = {
  id: string;
  text: string;
  tokensBefore: number;
  coveredThroughEntryId: string;
  firstKeptEntryId: string;
  retainedInputEntryId?: string;
};
type Build = {
  agent: Agent;
  signal: AbortSignal;
  stats: ExecutionStats;
  options?: GenerationOptions;
  userEntryId?: string;
  materialIds?: readonly string[];
  onSummary?: () => void;
  onCut?: (summary: Cut) => void;
};
type GroupName = 'instructions' | 'summary' | 'history' | 'materials' | 'input';
const groups: readonly GroupName[] = ['instructions', 'summary', 'history', 'materials', 'input'];
function createAssembly(prepared: PreparedContext, request: Build) {
  const { definition, history, toolDeclarations } = prepared;
  const { agent, stats, options, signal, onSummary, onCut } = request;
  const model = agent.state.model;
  const stream = agent.streamFunction;
  const budget = requestBudget(model, definition.context, options);
  const meter = createInputMeter();
  const toolTokens = meter.declarations(toolDeclarations);
  const entries = new Map<AgentMessage, string>();
  const instructions: AgentMessage[] = prepared.instructions
    .filter((x) => x.text.trim())
    .map(({ text }) => ({ role: 'system', content: text, timestamp: 0 }));
  const materials = prepared.loadedMaterials.map((item) => toPiMessage(materialMessage(item, 0).message));
  if (request.materialIds && request.materialIds.length !== materials.length)
    throw new AppError('INVALID_NARRATIVE_HISTORY');
  for (const [i, msg] of materials.entries()) entries.set(msg, request.materialIds?.[i] ?? randomUUID());
  const input: AgentMessage = { role: 'user', content: prepared.input, timestamp: 0 };
  const inputId = request.userEntryId ?? randomUUID();
  entries.set(input, inputId);
  const currentStart = entries.get(materials[0] ?? input)!;
  const units: Unit[] = [];
  let unitTokens = 0;
  const batches: Unit[] = [];
  const previous = history?.summary;
  let summaryId = previous?.id ?? null;
  let summary: AgentMessage | undefined = previous
    ? {
        role: 'compactionSummary',
        summary: previous.payload.summary,
        tokensBefore: Number(previous.extData.tokensBefore ?? 0),
        timestamp: previous.timestamp,
      }
    : undefined;
  const fixed = [
    { name: 'instructions', tokens: meter.estimate(instructions) },
    { name: 'tools', tokens: toolTokens },
    { name: 'materials', tokens: meter.estimate(materials) },
    { name: 'input', tokens: meter.size(input) },
  ];
  const required = fixed.reduce((sum, x) => sum + x.tokens, 0);
  let fixedTokens = required;
  let fixedBatches = 0;
  let needsSummary = false;
  let phase: 'initial' | 'continuation' = 'initial';

  function total() {
    return fixedTokens + unitTokens + (summary ? meter.size(summary) : 0);
  }
  function fail(kind: NonNullable<ExecutionStats['budgetFailure']>['kind'], estimatedInput = total()): never {
    stats.maxOutputTokens = budget.output;
    stats.budgetFailure = {
      kind,
      phase,
      excessTokens: Math.max(0, estimatedInput - budget.input),
      estimatedInput,
      inputLimit: budget.input,
      fixedTokens,
      nodes: [...fixed, { name: 'requiredTools', tokens: fixedBatches }],
    };
    throw new AppError(
      kind === 'summary' ? 'SUMMARY_CAPACITY_EXCEEDED' : 'CONTEXT_BUDGET_EXCEEDED',
      JSON.stringify(stats.budgetFailure),
    );
  }

  // The first group not covered by a cut can belong to a page we have not
  // consumed yet. Never use the current input as its boundary until EOF.
  async function reduce(next: Unit | undefined, force: boolean, previewOnly: boolean) {
    if (fixedTokens > budget.input && !previewOnly) fail('fixed', fixedTokens);
    const room = budget.input - fixedTokens;
    const threshold = Math.ceil(budget.input * 0.9);
    const trigger = () => total() >= threshold;
    while (force || trigger()) {
      signal.throwIfAborted();
      if (!units.length) {
        if (force) throw new AppError('PROVIDER_CONTEXT_WINDOW_EXCEEDED');
        if (!next && total() > budget.input && !previewOnly) fail('boundary');
        return;
      }
      if (previewOnly) {
        needsSummary = true;
        return;
      }
      const before = total();
      const cut = selectCompaction({
        units,
        unitTokens,
        room,
        meter,
        output: budget.output,
        contextWindow: model.contextWindow,
        prompt: definition.context.summaryPrompt,
        previousSummary: summary?.role === 'compactionSummary' ? summary.summary : undefined,
      });
      if (!cut) fail('summary');
      const { count, covered, messages, maxTokens } = cut;
      if (maxTokens < 1) {
        if (before <= budget.input && !force) return;
        fail('summary');
      }
      onSummary?.();
      const apiKey = await raceAbort(Promise.resolve(agent.getApiKey?.(model.provider)), signal);
      const text = await summarize({
        model,
        stream: measuredStream(stream, stats),
        apiKey,
        signal,
        sessionId: inputId,
        messages,
        maxTokens,
      });
      signal.throwIfAborted();
      if (stats.persistenceError) throw new AppError('MESSAGE_PERSIST_FAILED');
      const compacted: AgentMessage = {
        role: 'compactionSummary',
        summary: text,
        timestamp: Date.now(),
        tokensBefore: before,
      };
      const after = before - covered - (summary ? meter.size(summary) : 0) + meter.size(compacted);
      if (after >= before || meter.size(compacted) > room) fail('summary', after);
      const last = units[count - 1]!;
      const coversCurrent = batches.includes(last);
      const nextUncovered = units[count] ?? next;
      const firstKept = coversCurrent
        ? (nextUncovered ?? batches.at(-1)!).firstId
        : nextUncovered && !batches.includes(nextUncovered)
          ? nextUncovered.firstId
          : currentStart;
      const id = randomUUID();
      onCut?.({
        id,
        text,
        tokensBefore: before,
        firstKeptEntryId: firstKept,
        coveredThroughEntryId: last.lastId,
        ...(coversCurrent ? { retainedInputEntryId: inputId } : {}),
      });
      summary = compacted;
      summaryId = id;
      unitTokens -= covered;
      units.splice(0, count);
      if (coversCurrent) {
        for (const batch of batches.splice(0, batches.indexOf(last) + 1)) {
          for (const message of batch.messages) entries.delete(message);
        }
      }
      force = false;
    }
  }

  function grouped(): Record<GroupName, AgentMessage[]> {
    return {
      instructions,
      summary: summary ? [summary] : [],
      history: units.filter((unit) => !batches.includes(unit)).flatMap((unit) => unit.messages),
      materials,
      input: [input],
    };
  }
  function messages() {
    const parts = grouped();
    return [...groups.flatMap((name) => parts[name]), ...batches.flatMap((batch) => batch.messages)];
  }
  function composition() {
    const parts = grouped();
    const sources: Record<GroupName, MessageSource> = {
      instructions: 'system',
      summary: 'summary',
      history: 'history',
      materials: 'material',
      input: 'input',
    };
    parts.history.push(...batches.flatMap((batch) => batch.messages));
    return measureContext(
      groups.flatMap((name) =>
        convertToLlm(parts[name]).map((item) => ({ source: sources[name], content: item.content })),
      ),
    );
  }
  function checkpoint(): Checkpoint {
    return {
      compactionId: summaryId,
      throughEntryId: batches.at(-1)?.lastId ?? inputId,
      diagnostics: {
        inputTokens: stats.latest?.inputTokens ?? null,
        maxContextTokens: budget.input,
        maxOutputTokens: budget.output,
        budgetFailure: stats.budgetFailure ?? null,
      },
    };
  }
  function append(unit: Unit) {
    units.push(unit);
    unitTokens += meter.estimate(unit.messages);
  }
  async function initialize(previewOnly: boolean) {
    signal.throwIfAborted();
    if (fixedTokens > budget.input && !previewOnly) fail('fixed', fixedTokens);
    if (history) {
      for (const unit of historyUnits(
        history.pages,
        typeof previous?.extData.retainedInputEntryId === 'string' ? previous.extData.retainedInputEntryId : undefined,
      )) {
        if (total() >= Math.ceil(budget.input * 0.9)) await reduce(unit, false, previewOnly);
        if (needsSummary) return;
        append(unit);
      }
    }
    await reduce(undefined, false, previewOnly);
  }

  async function prepareNext(batch: AgentMessage[], overflow: boolean) {
    phase = 'continuation';
    if (batch.length) {
      const first = batch[0]!;
      if (first.role !== 'assistant') throw new AppError('MODEL_OUTPUT_INVALID');
      const calls = new Set(first.content.filter((item) => item.type === 'toolCall').map((item) => item.id));
      for (const result of batch.slice(1)) {
        if (result.role !== 'toolResult' || !calls.delete(result.toolCallId))
          throw new AppError('MODEL_OUTPUT_INVALID');
      }
      if (calls.size) throw new AppError('MODEL_OUTPUT_INVALID');
      const firstId = entries.get(first);
      const lastId = entries.get(batch.at(-1)!);
      if (!firstId || !lastId) throw new AppError('INVALID_NARRATIVE_HISTORY');
      const prior = batches.at(-1);
      if (prior) append(prior);
      batches.push({ messages: batch, firstId, lastId });
      fixedBatches = meter.estimate(batch);
      fixedTokens = required + fixedBatches;
    }
    await reduce(undefined, overflow, false);
    return messages();
  }
  function report() {
    const parts = grouped();
    return {
      groups: groups.map((name) => ({
        name,
        tokens: meter.estimate(parts[name]),
        messages: convertToLlm(parts[name]).map((item) => ({
          role: item.role,
          content: typeof item.content === 'string' ? item.content : JSON.stringify(item.content),
        })),
      })),
      totalTokens: total(),
      toolTokens,
      inputLimit: budget.input,
      needsSummary,
    };
  }
  return { initialize, report, messages, entries, prepareNext, composition, budget, checkpoint };
}

export async function buildMessages(prepared: PreparedContext, request: Build) {
  const { initialize, messages, entries, prepareNext, composition, budget, checkpoint } = createAssembly(
    prepared,
    request,
  );
  await initialize(false);
  return { entries, prepareNext, composition, budget, checkpoint, messages: messages() };
}

export async function preview(prepared: PreparedContext, { agent, options }: Pick<Build, 'agent' | 'options'>) {
  const assembly = createAssembly(prepared, {
    agent,
    options,
    signal: prepared.signal,
    stats: { usage: emptyUsage() },
  });
  await assembly.initialize(true);
  return assembly.report();
}
