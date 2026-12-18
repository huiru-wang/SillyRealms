import { renderTemplates, type MaterialBody } from '../../infrastructure/template-runtime/index.js';
import type { AgentDefinition } from '../agent/index.js';
import type { ThreadHistoryReader } from '../threads/index.js';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../platform/json.js';
import { loadMatchedMaterials, type MaterialCandidate } from './materials.js';
import type { ContextScope } from './providers.js';
import type { ToolDeclaration } from './input-budget.js';

export type TemplateEnvironment = { data: JsonObject; bodies: MaterialBody[] };

export function readHistory(
  threads: ThreadHistoryReader,
  { sessionId, threadId }: ContextScope,
  throughEntryId?: string | null,
) {
  if (threadId === undefined) return;
  if (!sessionId || !threadId || throughEntryId === undefined) throw new AppError('INVALID_REQUEST');
  if (throughEntryId) return threads.getContextHistory({ sessionId, threadId }, throughEntryId);
}

export async function renderInstructions({
  definition,
  instructionIds,
  variables,
  signal,
}: {
  definition: AgentDefinition;
  instructionIds?: readonly string[];
  variables: TemplateEnvironment;
  signal?: AbortSignal;
}) {
  signal?.throwIfAborted();
  const selected = instructionIds && new Set(instructionIds);
  if (selected && instructionIds?.some((id) => !definition.instructions.some((item) => item.id === id)))
    throw new AppError('INVALID_REQUEST', 'Unknown instruction');
  const nodes = definition.instructions
    .filter((item) => item.enabled !== false && (!selected || selected.has(item.id)))
    .map((item) => ({ id: item.id, prompt: item.content }));
  if (!nodes.length) return [];
  const texts = await renderTemplates({ ...variables, nodes, scope: 'isolated' }, signal);
  return nodes.map(({ id }, i) => ({ id, text: texts[i]! }));
}

export async function prepareContext({
  definition,
  input,
  signal,
  history,
  environment,
  candidates,
}: {
  definition: AgentDefinition;
  input: string;
  signal: AbortSignal;
  history: ReturnType<typeof readHistory>;
  environment: TemplateEnvironment;
  candidates: readonly MaterialCandidate[];
}) {
  const instructions = await renderInstructions({ definition, variables: environment, signal });
  const loadedMaterials = await loadMatchedMaterials(history?.materials ?? [], candidates, environment, signal);
  signal.throwIfAborted();
  return { definition, input, signal, history, environment, instructions, loadedMaterials };
}

export type PreparedContext = Awaited<ReturnType<typeof prepareContext>> & {
  toolDeclarations: readonly ToolDeclaration[];
};
