import { createHash, randomUUID } from 'node:crypto';
import { AppError } from '../../errors.js';
import type { EventHub } from '../../infrastructure/events/event-hub.js';
import type { World, WorldImportInput, WorldService } from '../../modules/worlds/service.js';
import type { SettingsReader } from '../../modules/settings/service.js';
import type { SessionService } from '../../modules/sessions/service.js';
import type { RuntimeCache } from '../../infrastructure/cache/index.js';
import { publishNewWorld } from './import-world.js';

type Decision = { action: 'copy'; token: string } | { action: 'replace'; token: string; targetId: string };
type Dependencies = {
  worlds: WorldService; settings: SettingsReader; cache: RuntimeCache;
  sessions: Pick<SessionService, 'countByWorldIds' | 'listIdsByWorld' | 'require'>;
  events: Pick<EventHub, 'publish'>;
  cancelUpdates: (worldId: string) => void;
};

export class WorldImportConfirmation extends AppError {
  constructor(readonly conflict: {
    id: string; name: string; version: string; token: string;
    candidates: { id: string; name: string; version: string; createdAt: number; sessionCount: number }[];
  }) { super('WORLD_IMPORT_CONFIRMATION'); }
}

export function createManualWorldImport({ worlds, settings, sessions, cache, events, cancelUpdates }: Dependencies) {
  return async (input: WorldImportInput, decision?: Decision): Promise<World> => {
    const stage = await worlds.prepareImport(input, decision?.action === 'replace' ? decision.targetId : decision?.action === 'copy' ? randomUUID() : undefined);
    const { id, name, publication } = stage.content;
    const fileHash = createHash('sha256').update(input.bytes).digest('hex');
    // Repeat the match in the synchronous commit callback, including first-time creates.
    function check() {
      const candidates = worlds.importCandidates(id, name);
      if (!candidates.length) {
        if (decision) throw new AppError('WORLD_REVISION_CONFLICT');
        return;
      }
      const token = createHash('sha256').update(JSON.stringify([input.format, fileHash, candidates])).digest('hex');
      const target = decision?.action === 'replace' ? candidates.find(item => item.id === decision.targetId) : undefined;
      if (decision?.token !== token || (decision.action === 'replace' && !target)) {
        const counts = sessions.countByWorldIds(candidates.map(item => item.id));
        throw new WorldImportConfirmation({
          id, name, version: publication.release.version, token,
          candidates: candidates.map(item => ({ ...item, sessionCount: counts[item.id] ?? 0 })),
        });
      }
      return target;
    }

    let replacement: ReturnType<typeof check>;
    try { replacement = check(); }
    catch (error) { await worlds.discardImport(stage); throw error; }
    if (!replacement) {
      try { return await publishNewWorld({ worlds, settings }, stage, false, check); }
      catch (error) {
        // Another first import can publish the identical ID while this upload is staging.
        if (error instanceof AppError && error.code === 'RESOURCE_CONFLICT') check();
        throw error;
      }
    }

    const target = replacement;
    const match = target.id === id ? 'id' : 'name';
    let installed: World;
    try {
      const permit = cache.acquireWorldUpdate(target.id);
      try {
        const current = worlds.require(target.id);
        const userCharacterIds = sessions.listIdsByWorld(target.id).map(id => sessions.require(id).userCharacterId);
        installed = await worlds.applyPreparedReplacement(stage, {
          manualMatch: match, sourceId: current.updateSourceId ?? current.id, updateUrl: current.publication.update_url,
          expectedRevision: target.revision, userCharacterIds, permit, guard: check,
        });
        if (id !== (current.updateSourceId ?? current.id)) cancelUpdates(target.id);
      } finally { cache.releaseWorldUpdate(permit); }
    } finally { await worlds.discardImport(stage); }

    const timestamp = Date.now();
    for (const sessionId of sessions.listIdsByWorld(target.id)) {
      events.publish(sessionId, { event: 'world.updated', data: {
        sessionId, worldId: installed.id, version: publication.release.version, revision: installed.revision, timestamp,
      } });
    }
    return installed;
  };
}
export type ManualWorldImport = ReturnType<typeof createManualWorldImport>;
