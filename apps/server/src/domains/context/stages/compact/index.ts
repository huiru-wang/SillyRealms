import type { ContextMaterials } from '../activation/index.js';
import { renderTemplates } from '../../../../infrastructure/template-runtime/index.js';
import { AppError } from '../../../../platform/errors.js';
import type { ModelInfo, ModelMessage } from '../../../../infrastructure/model/client.js';
import type { LoadedMaterial, RequestMetrics } from '../../../sessions/index.js';
import type { ContextSnapshot } from '../capture/index.js';
import { contextBudget, summaryBudget } from './budget.js';
import { summaryBoundaries } from './rolling-summary.js';
import { estimateInputTokens, messageOverheadTokens, messageTokens } from './estimate.js';
import { historyBoundaries, projectHistory } from '../history/index.js';
import { summaryMessage, type RenderedContext } from '../render/index.js';
import { sourceHash } from './saved-summary.js';
import { summaryRequest } from './summary-request.js';

export type SummaryRequest = { messages: ModelMessage[]; maxTokens: number };
export type SummaryOutcome = { ok: true; text: string; metrics: RequestMetrics | null } | { ok: false };
export type Summarize = (request: SummaryRequest) => Promise<SummaryOutcome>;
export type SummaryDraft = {
  text: string; previousSummaryEntryId?: string; coveredThroughEntryId: string; sourceHash: string; metrics: RequestMetrics | null;
};
type CompactResult = {
  initialInputTokens: number; fixedInputTokens: number; removedRuns: number;
  firstRunId: string | null; summaryEntryId: string | null; summaryDraft?: SummaryDraft;
  loadedMaterials?: LoadedMaterial[];
  failure?: 'summary_failed' | 'summary_capacity_exceeded';
};

/** Render a matched body only when its previous snapshot leaves the chosen window. */
function materialLoader(snapshot: ContextSnapshot, materials: ContextMaterials, signal: AbortSignal) {
  const last = new Map<string, number>();
  snapshot.historyEntries.forEach((entry,index) => {
    if (entry.type === 'material') last.set(entry.materialId,index);
  });
  const cache = new Map<string, LoadedMaterial | null>();
  return async (cut: number) => {
    const selected = snapshot.inputEntryId ? materials.dynamic.filter(m => (last.get(m.materialId) ?? -1) < cut) : [];
    const fresh = selected.filter(m => !cache.has(m.materialId));
    if (fresh.length) {
      const texts = await renderTemplates({
        materialOnly: true, data: {user: materials.data.user, state: materials.data.state}, bodies: [],
        nodes: fresh.map(m => ({id: m.role + '.' + m.materialId, prompt: m.prompt})),
      }, signal);
      fresh.forEach((m,i) => {
        const body = texts[i]!;
        cache.set(m.materialId, body.trim() ? {role:m.role, materialId:m.materialId,
          text:'【' + (m.role === 'character' ? '角色' : '世界书') + ' · ' + m.label + '】\n' + body} : null);
      });
    }
    return selected.flatMap(m => cache.get(m.materialId) ?? []);
  };
}

export async function compactHistory(snapshot: ContextSnapshot, rendered: RenderedContext,
  materials: ContextMaterials,
  model: Pick<ModelInfo, 'contextWindow' | 'maxTokens'>, summarize: Summarize, signal: AbortSignal, toolTokens = 0): Promise<CompactResult> {
  if (signal.aborted) throw new AppError('RUN_STOPPED');
  const input = rendered.input;
  const policy = snapshot.preset.config.contextStrategy;
  const rolling = policy.strategy === 'rolling_summary';
  const { inputBudget, target } = contextBudget(snapshot.preset.config, model);
  const entries = snapshot.historyEntries;
  const node = rendered.nodes.get('context')!;
  const history = node.messages.filter(m => m.source === 'history' || m.source === 'material');
  const oldSummary = rolling ? node.messages.find(m => m.source === 'summary') : undefined;
  const fixed = [...rendered.nodes.values()].filter(n => n !== node).flatMap(n => n.messages.map(m => m.message));
  if (input?.message.content) fixed.push(input.message);
  const fixedInputTokens = estimateInputTokens(fixed) + toolTokens;
  const costs = new Map(history.map(m => [m.entryId!,messageTokens(m.message)]));
  const prefix = [0];
  for (const entry of entries) prefix.push(prefix[prefix.length-1]! + (costs.get(entry.id) ?? 0));
  const load = materialLoader(snapshot,materials,signal);
  let cut = 0;
  let loadedMaterials = await load(0);
  const materialMessages = () => loadedMaterials.map(m => ({source:'material' as const,
    message:{role:'user' as const, content:m.text, timestamp:0}}));
  const materialCosts = new Map<string, number>();
  const materialCost = (material: LoadedMaterial) => {
    const known = materialCosts.get(material.materialId);
    if (known !== undefined) return known;
    const tokens = messageTokens({role: 'user', content: material.text, timestamp: 0});
    materialCosts.set(material.materialId, tokens);
    return tokens;
  };
  const remaining = () => fixedInputTokens + prefix[entries.length]! - prefix[cut]!
    + loadedMaterials.reduce((sum, material) => sum + materialCost(material), 0);
  const initialInputTokens = remaining() + (oldSummary ? messageTokens(oldSummary.message) : 0);
  let summary = oldSummary;
  let draft: SummaryDraft | undefined;
  if (initialInputTokens >= inputBudget) {
    const pending = snapshot.inputEntryId ? snapshot.runId ?? undefined : undefined;
    const limit = pending ? entries.findIndex(e => e.runId === pending) : entries.length;
    let boundaries = historyBoundaries(entries).filter(count => count > 0 && count <= limit);
    if (rolling) boundaries = summaryBoundaries(entries,boundaries,pending);
    if (!boundaries.length) throw new AppError(rolling ? 'SUMMARY_CAPACITY_EXCEEDED' : 'CONTEXT_BUDGET_EXCEEDED');
    const reserve = rolling ? messageOverheadTokens + summaryBudget(model).maxTokens : 0;
    let fittingCut: number | undefined;
    for (const boundary of boundaries) {
      cut = boundary;
      loadedMaterials = await load(cut);
      const tokens = remaining();
      if (tokens + reserve <= target) { fittingCut = cut; break; }
      if (!rolling && tokens < inputBudget && fittingCut === undefined) fittingCut = cut;
    }
    if (!rolling) {
      if (fittingCut === undefined) throw new AppError('CONTEXT_BUDGET_EXCEEDED');
      cut = fittingCut;
      loadedMaterials = await load(cut);
    } else {
      const covered = entries.slice(0,cut).filter(e => e.type === 'message');
      const request = summaryRequest(model,policy.summaryPrompt,snapshot.summary,projectHistory(covered));
      const result = await summarize(request);
      if (signal.aborted) throw new AppError('RUN_STOPPED');
      if (!result.ok || !result.text.trim()) return {initialInputTokens,fixedInputTokens,removedRuns:0,
        firstRunId:entries[0]?.runId ?? null,summaryEntryId:snapshot.summaryEntryId,failure:'summary_failed'};
      draft = { text:result.text,metrics:result.metrics,coveredThroughEntryId:covered.at(-1)!.id,sourceHash:sourceHash(covered),
        ...(snapshot.summaryEntryId ? {previousSummaryEntryId:snapshot.summaryEntryId} : {}) };
      summary = summaryMessage(result.text);
    }
  }
  const dropped = entries.slice(0,cut);
  const removed = new Set(dropped.map(e => e.id));
  node.messages = [...(summary ? [summary] : []), ...history.filter(m => !removed.has(m.entryId!)),
    ...(input?.message.content ? [input] : []), ...materialMessages()];
  return {initialInputTokens, fixedInputTokens, removedRuns:new Set(dropped.map(e => e.runId)).size,
    firstRunId:entries[cut]?.runId ?? null, summaryEntryId:rolling && !draft ? snapshot.summaryEntryId : null,
    loadedMaterials, summaryDraft:draft,
    ...(draft && summary && remaining() + messageTokens(summary.message) >= inputBudget ? {failure:'summary_capacity_exceeded' as const} : {})};
}
