import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { AgentDefinition, AgentRegistry, ToolDisplays } from '../agent/index.js';
import type { Session } from '../sessions/index.js';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../platform/json.js';
import { worldTools } from './tools/context.js';
import { loadMatchedMaterials } from './materials.js';
import { selectContextMaterials } from './stages/selection/index.js';
import { readSessionSources, type SessionContextReaders } from './stages/capture/index.js';
import { sessionTemplateEnvironment, type TemplateEnvironment } from './stages/render/session-template.js';
import { buildMessages, preview } from './build-messages.js';

const worldVariables = [
  'system.language',
  'user.id',
  'user.name',
  'user.input',
  'characters',
  'lorebook.entries',
  'openingId',
  'resources',
  'state.global',
  'state.session',
] as const;

export const contextExtensions = {
  providers: [{ id: 'world', variables: worldVariables }],
  tools: [{ id: 'read_materials' }],
} as const;

type Prepare = {
  session: Omit<Session, 'tipEntryId'> | null;
  threadId?: string;
  throughEntryId?: string | null;
  definition: AgentDefinition;
  input: string;
  pluginId?: string;
  runId?: string;
  signal: AbortSignal;
};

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

export function createContextService(readers: SessionContextReaders & { agents: AgentRegistry }) {
  async function prepareTurn({
    session,
    threadId,
    throughEntryId,
    definition,
    input,
    pluginId,
    signal,
    runId,
  }: Prepare) {
    signal.throwIfAborted();
    if (threadId !== undefined && (!session || !threadId || throughEntryId === undefined))
      throw new AppError('INVALID_REQUEST');
    const history =
      session && threadId && throughEntryId
        ? readers.threads.getContextHistory({ sessionId: session.id, threadId }, throughEntryId)
        : undefined;
    const snapshot =
      session && definition.contextProviders.includes('world') ? readSessionSources(readers, session) : undefined;
    const materials =
      snapshot &&
      selectContextMaterials({
        ...snapshot,
        userCharacterId: snapshot.session.userCharacterId,
        scanMessages: [...(history?.scanMessages ?? []), input],
      });
    const world = materials && sessionTemplateEnvironment(materials, input, session!.runtimeConfig.openingId);
    const scope = { sessionId: session?.id, pluginId, signal };
    const data = await readers.agents.resolveProviders(
      definition,
      scope,
      world ? [{ id: 'world', resolve: () => world.data as JsonObject }] : [],
    );
    const environment = { data, bodies: world?.bodies ?? [] };
    const instructions = await renderInstructions({ definition, variables: environment, signal });
    const loadedMaterials = materials?.dynamic.length
      ? await loadMatchedMaterials(history?.materials ?? [], materials, environment, signal)
      : [];
    const local =
      snapshot && definition.tools.includes('read_materials')
        ? worldTools({ snapshot, environment }, signal, runId)
        : undefined;
    const displays: ToolDisplays = local?.displays ?? new Map();
    const tools = readers.agents.bindTools(definition, scope, local?.tools ?? [], displays);
    for (const id of definition.tools) {
      if (id === 'read_materials' && local && !local.tools.length) continue;
      if (!tools.some((tool) => tool.name === id)) throw new AppError('INVALID_REQUEST', 'Unavailable tool: ' + id);
    }
    signal.throwIfAborted();
    return { definition, input, history, instructions, environment, tools, displays, loadedMaterials, signal };
  }
  return { prepareTurn, renderInstructions, buildMessages, preview };
}

export type ContextService = ReturnType<typeof createContextService>;
export type PreparedContext = Awaited<ReturnType<ContextService['prepareTurn']>>;
