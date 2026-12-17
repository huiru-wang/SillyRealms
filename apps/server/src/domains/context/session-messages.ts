import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { AgentDefinition, AgentRegistry } from '../../module/agent/definitions.js';
import { AppError } from '../../platform/errors.js';
import type { JsonObject } from '../../platform/json.js';
import type { LoadedMaterial } from '../sessions/index.js';
import { worldTools } from './tools/context.js';
import type { Session } from '../sessions/index.js';
import type { ToolDisplays } from '../../module/agent/definitions.js';
import { loadMatchedMaterials } from './materials.js';
import { selectContextMaterials, type ContextMaterials } from './stages/selection/index.js';
import {
  getSessionContext as captureSessionContext,
  readSessionSources,
  type SessionContext,
  type SessionContextReaders,
} from './stages/capture/index.js';
import { assembleContext } from './stages/assemble/index.js';
import { renderContext, renderHistory, summaryMessage, type RenderedMessage } from './stages/render/index.js';
import { sessionTemplateEnvironment } from './stages/render/session-template.js';

export type SessionInput = { entryId: string; text?: never } | { text: string; entryId?: never };
export type SessionMessageOptions = {
  definition?: AgentDefinition;
  input?: SessionInput;
  signal?: AbortSignal;
  strategyKey?: string;
  pluginId?: string;
};

function inputRow(text: string): RenderedMessage {
  return { source: 'input', message: { role: 'user', content: text, timestamp: 0 } };
}

export function createContextService(readers: SessionContextReaders & { agents: AgentRegistry }) {
  function getSessionContext(sessionId: string, options?: { throughEntryId?: string; strategyKey?: string }) {
    return captureSessionContext(readers, sessionId, options);
  }

  function worldVariables(session: string | SessionContext, input: string) {
    const snapshot =
      typeof session === 'string' ? readSessionSources(readers, readers.sessions.require(session)) : session;
    const materials = selectContextMaterials({
      ...snapshot,
      scanMessages: [],
      userCharacterId: snapshot.session.userCharacterId,
    });
    return sessionTemplateEnvironment(materials, input, snapshot.session.runtimeConfig.openingId);
  }

  async function renderTemplate(
    session: string | SessionContext,
    template: string,
    {
      input = template,
      signal,
    }: {
      input?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    signal?.throwIfAborted();
    if (!template.includes('<%')) return template;
    const [text] = await renderTemplates(
      { ...worldVariables(session, input), nodes: [{ id: 'input', prompt: template }] },
      signal,
    );
    return text!;
  }

  async function environmentFor(
    definition: AgentDefinition,
    sessionId?: string,
    signal?: AbortSignal,
    world?: ReturnType<typeof sessionTemplateEnvironment>,
    pluginId?: string,
  ) {
    const data = await readers.agents.resolveProviders(
      definition,
      { sessionId, pluginId, signal },
      world ? [{ id: 'world', resolve: () => world.data as JsonObject }] : [],
    );
    return { data, bodies: world?.bodies ?? [] };
  }

  /** Supplied context is immutable data. Only the receiving definition's templates execute. */
  async function prepareMessages(
    definition: AgentDefinition,
    input: string,
    rows: readonly RenderedMessage[],
    signal?: AbortSignal,
    sessionId?: string,
    pluginId?: string,
    source: 'caller' | 'thread' = 'caller',
  ) {
    signal?.throwIfAborted();
    const world =
      sessionId && definition.contextProviders.includes('world') ? worldVariables(sessionId, input) : undefined;
    const environment = await environmentFor(definition, sessionId, signal, world, pluginId);
    const messages = rows.map((row) => (row.source === 'input' ? { ...row, source: 'history' as const } : row));
    const loadedMaterials: LoadedMaterial[] = [];
    const slots =
      source === 'thread'
        ? {
            summary: messages.filter((m) => m.source === 'summary'),
            history: messages.filter((m) => m.source !== 'summary'),
          }
        : { messages };
    const rendered = await renderContext(
      { ...slots, input: [inputRow(input)] },
      undefined,
      loadedMaterials,
      definition.nodes,
      environment,
      signal,
    );
    signal?.throwIfAborted();
    return { ...assembleContext(rendered), loadedMaterials, environment };
  }

  async function prepareSessionMessages(session: string | SessionContext, options: SessionMessageOptions = {}) {
    const { input, signal, strategyKey } = options;
    signal?.throwIfAborted();
    if (input && (!(input.entryId ?? input.text)?.trim() || (input.entryId !== undefined && input.text !== undefined)))
      throw new AppError('INVALID_REQUEST');
    const snapshot =
      typeof session === 'string'
        ? getSessionContext(session, { throughEntryId: input?.entryId, strategyKey })
        : session;
    const definition =
      options.definition ?? readers.agents.require(snapshot.agentId, snapshot.world.extensions?.agents);
    const history = renderHistory(snapshot.historyEntries);
    let inputText = input?.text ?? '';
    const current: RenderedMessage[] = [];
    if (input?.entryId !== undefined) {
      const saved = history.pop();
      if (
        snapshot.throughEntryId !== input.entryId ||
        saved?.entryId !== input.entryId ||
        saved.message.role !== 'user' ||
        typeof saved.message.content !== 'string'
      )
        throw new AppError('INVALID_NARRATIVE_HISTORY');
      inputText = saved.message.content;
      current.push({ ...saved, source: 'input' });
    } else if (inputText) current.push(inputRow(inputText));

    let materials: ContextMaterials | undefined;
    if (definition.contextProviders.includes('world')) {
      materials = selectContextMaterials({
        ...snapshot,
        scanMessages: input?.text === undefined ? snapshot.scanMessages : [...snapshot.scanMessages, input.text],
        userCharacterId: snapshot.session.userCharacterId,
      });
    }
    const environment = await environmentFor(
      definition,
      snapshot.session.id,
      signal,
      materials && sessionTemplateEnvironment(materials, inputText, snapshot.session.runtimeConfig.openingId),
      options.pluginId,
    );
    const loadedMaterials = materials ? await loadMatchedMaterials(snapshot, materials, environment, signal) : [];
    const summary = snapshot.summary
      ? [
          {
            ...summaryMessage(snapshot.summary, snapshot.summaryTimestamp),
            tokensBefore: snapshot.tokensBefore,
            entryId: snapshot.summaryEntryId ?? undefined,
          },
        ]
      : [];
    const rendered = await renderContext(
      { summary, history, input: current },
      materials,
      loadedMaterials,
      definition.nodes,
      environment,
      signal,
    );
    signal?.throwIfAborted();
    return { ...assembleContext(rendered), loadedMaterials, snapshot, environment };
  }

  async function buildSessionMessages(session: string | SessionContext, options?: SessionMessageOptions) {
    return (await prepareSessionMessages(session, options)).rows.map((row) => row.message);
  }

  function usesSessionContext(definition: AgentDefinition) {
    return definition.contextProviders.includes('world');
  }

  function bindTools(
    definition: AgentDefinition,
    prepared: Pick<Awaited<ReturnType<typeof prepareSessionMessages>>, 'environment'> & { snapshot?: SessionContext },
    session: Session | null,
    pluginId: string | undefined,
    signal: AbortSignal,
    runId?: string,
  ) {
    const scope = { sessionId: session?.id, pluginId, signal };
    const displays: ToolDisplays = new Map();
    if (!session || !usesSessionContext(definition) || !definition.tools.includes('read_materials')) {
      return { tools: readers.agents.bindTools(definition, scope, [], displays), displays };
    }
    const snapshot = prepared.snapshot ?? { session, world: readers.worlds.require(session.worldId) };
    const local = worldTools({ snapshot, environment: prepared.environment }, signal, runId);
    return {
      tools: readers.agents.bindTools(definition, scope, local.tools, local.displays),
      displays: local.displays,
    };
  }

  return {
    usesSessionContext,
    bindTools,
    getSessionContext,
    renderTemplate,
    prepareMessages,
    prepareSessionMessages,
    buildSessionMessages,
  };
}

export type ContextService = ReturnType<typeof createContextService>;
export type PreparedSessionMessages = Awaited<ReturnType<ContextService['prepareSessionMessages']>>;
export type SessionMessage = PreparedSessionMessages['rows'][number]['message'];
