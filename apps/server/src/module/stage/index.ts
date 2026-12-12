import { projectSession, type SessionReader } from '../../domains/sessions/index.js';
import { projectStage, type WorldService } from '../../domains/worlds/index.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import type { RuntimeConfig } from '../../platform/http/runtime-config.js';

type StageDependencies = {
  sessions: Pick<SessionReader, 'require'>;
  worlds: Pick<WorldService, 'require' | 'contentKey'>;
  cache: Pick<RuntimeCache, 'assertWorldRead'>;
};

export function createStageQuery(
  { sessions, worlds, cache }: StageDependencies,
  deploymentFor: (origin: string) => RuntimeConfig,
) {
  return (sessionId: string, origin: string) => {
    const session = sessions.require(sessionId);
    cache.assertWorldRead(session.worldId);
    const world = worlds.require(session.worldId);
    return {
      session: projectSession(session, world),
      world: projectStage(world, worlds.contentKey(world.id)),
      deployment: deploymentFor(origin),
    };
  };
}
