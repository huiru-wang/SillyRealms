import type { RuntimeCache } from '../../../infrastructure/cache/index.js';
import type { EventHub } from '../../../infrastructure/events/event-hub.js';
import type { SessionService } from '../../sessions/index.js';
import type { PreparedWorldImport, World, WorldReplacementOptions, WorldService } from '../service.js';

type Dependencies = {
  worlds: Pick<WorldService, 'require' | 'applyPreparedReplacement' | 'discardImport'>;
  sessions: Pick<SessionService, 'listIdsByWorld' | 'require'>;
  cache: RuntimeCache;
  events: Pick<EventHub, 'publish'>;
};
type Replacement = Omit<WorldReplacementOptions, 'userCharacterIds' | 'agentIds' | 'permit'>;

/** Own the staged package until commit or compensation. Source-specific guards run under the write lock. */
export async function replaceWorld(
  { worlds, sessions, cache, events }: Dependencies,
  stage: PreparedWorldImport,
  preflight: (current: World) => Replacement,
  cancelUpdates?: (worldId: string) => void,
): Promise<World> {
  const worldId = stage.id;
  let installed: World;
  try {
    const permit = cache.acquireWorldUpdate(worldId);
    try {
      const options = preflight(worlds.require(worldId));
      const bindings = sessions.listIdsByWorld(worldId).map(id => sessions.require(id));
      const userCharacterIds = bindings.map(session => session.userCharacterId);
      const agentIds = bindings.map(session => session.runtimeConfig.agentId);
      installed = await worlds.applyPreparedReplacement(stage, { ...options, userCharacterIds, agentIds, permit });
      if (stage.content.id !== options.sourceId) cancelUpdates?.(worldId);
    } finally { cache.releaseWorldUpdate(permit); }
  } finally { await worlds.discardImport(stage); }

  const timestamp = Date.now();
  for (const sessionId of sessions.listIdsByWorld(worldId)) {
    events.publish(sessionId, { event: 'world.updated', data: {
      sessionId, worldId, version: installed.publication.release.version, revision: installed.revision, timestamp,
    } });
  }
  return installed;
}
