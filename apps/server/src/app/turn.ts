import { buildMessages, prepareContext, readHistory, renderInstructions, preview } from '../domains/context/index.js';
import type { TurnRequest } from '../domains/threads/index.js';
import { readSessionSources, prepareWorldContext, worldToolSource } from '../domains/worlds/index.js';
import type { Services } from './services.js';

type TurnServices = Pick<Services, 'providers' | 'agents' | 'worlds' | 'state' | 'settings' | 'threads'>;

export function createTurnService(services: TurnServices) {
  async function prepareTurn({
    session,
    threadId,
    throughEntryId,
    definition,
    input,
    pluginId,
    signal,
    runId,
  }: TurnRequest) {
    signal.throwIfAborted();
    const scope = { sessionId: session?.id, threadId, signal };
    const history = readHistory(services.threads, scope, throughEntryId);
    const snapshot = session ? readSessionSources(services, session) : undefined;
    const world = snapshot ? prepareWorldContext(snapshot, [...(history?.scanMessages ?? []), input]) : undefined;
    const data = await services.providers.resolve(scope, world ? [world.provider] : []);
    const environment = { data, bodies: world?.bodies ?? [] };
    const prepared = await prepareContext({
      definition,
      input,
      signal,
      history,
      environment,
      candidates: world?.candidates ?? [],
    });
    const binding = services.agents.prepareTools(
      definition,
      { sessionId: session?.id, signal, pluginId },
      snapshot ? [worldToolSource(snapshot, environment, runId)] : [],
    );
    return { prepared: { ...prepared, toolDeclarations: binding.declarations }, binding };
  }
  return { prepareTurn, buildMessages, preview, renderInstructions };
}
