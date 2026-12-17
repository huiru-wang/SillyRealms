import { projectSession, type SessionReader } from '../../domains/sessions/index.js';
import { projectStage, type WorldService } from '../../domains/worlds/index.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import type { RuntimeConfig } from '../../platform/http/runtime-config.js';

type SessionDetailDependencies = {
  sessions: Pick<SessionReader, 'require'>;
  worlds: Pick<WorldService, 'require' | 'contentKey'>;
  cache: Pick<RuntimeCache, 'assertWorldRead'|'hasActiveRun'>;
};

export function createSessionDetailQuery(
  { sessions, worlds, cache }: SessionDetailDependencies,
  deploymentFor: (origin: string) => RuntimeConfig,
) {
  return (sessionId: string, requestOrigin?: string) => {
    const session = sessions.require(sessionId);
    if (requestOrigin !== undefined) cache.assertWorldRead(session.worldId);
    const world = worlds.require(session.worldId);
    const item = {busy:cache.hasActiveRun(sessionId), ...projectSession(session, world), runtimeConfig: session.runtimeConfig };
    if (requestOrigin === undefined) return { item };
    return {
      item,
      stage: {
        world: projectStage(world, worlds.contentKey(world.id)),
        deployment: deploymentFor(requestOrigin),
      },
    };
  };
}
