import type { PresetReader } from '../../domains/presets/index.js';
import { projectSession, type SessionReader } from '../../domains/sessions/index.js';
import { projectStage, type WorldService } from '../../domains/worlds/index.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import type { RuntimeConfig } from '../../platform/http/runtime-config.js';

type SessionDetailDependencies = {
  presets: Pick<PresetReader, 'requireSummary'>;
  sessions: Pick<SessionReader, 'require'>;
  worlds: Pick<WorldService, 'require' | 'contentKey'>;
  cache: Pick<RuntimeCache, 'assertWorldRead'>;
};

export function createSessionDetailQuery(
  { sessions, worlds, presets, cache }: SessionDetailDependencies,
  deploymentFor: (origin: string) => RuntimeConfig,
) {
  return (sessionId: string, requestOrigin?: string) => {
    const session = sessions.require(sessionId);
    if (requestOrigin !== undefined) cache.assertWorldRead(session.worldId);
    const world = worlds.require(session.worldId);
    const { narrativePresetId, apiModelConfigId, thinkingLevel, fontSize } = session.runtimeConfig;
    const { id, source, type, name, description, revision } = presets.requireSummary(narrativePresetId);
    const item = {
      ...projectSession(session, world),
      runtimeConfig: {
        narrativePresetId, apiModelConfigId, thinkingLevel, fontSize,
        narrativePreset: { id, source, type, name, description, revision },
      },
    };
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
