import type { WorldUpdateSource } from '../types.js';
import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import { z } from 'zod';
import { isReleaseVersion } from '@sillyrealms/sdk/release-version';
import { AppError } from '../../../platform/errors.js';
import { replaceWorld } from '../operations/replace-world.js';
import type { World } from '../service.js';
import { assertActive, sameSource, sourceOf, track, type WorldUpdatesContext } from './context.js';
import { parseReleaseIndex, requireRelease } from './protocol.js';
import { readIndex } from './read.js';
import type { ApplyWorldVersionInput } from './types.js';

const applySchema = z.object({
  version: z.string().refine(isReleaseVersion),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();

function assertWorld(world: World, source: WorldUpdateSource, input: ApplyWorldVersionInput): void {
  if (!sameSource(world, source)) throw new AppError('WORLD_UPDATE_SOURCE_CHANGED');
  if (world.revision !== input.expectedRevision) throw new AppError('WORLD_REVISION_CONFLICT');
  if (world.publication.release.version === input.version) throw new AppError('WORLD_RELEASE_ALREADY_INSTALLED');
}

/** Download and validate outside the lock; commit only after a fresh, locked preflight. */
export function applyWorldVersion(ctx: WorldUpdatesContext, worldId: string, input: ApplyWorldVersionInput): Promise<World> {
  assertActive(ctx);
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) throw new AppError('INVALID_REQUEST');
  const value = parsed.data;
  const world = ctx.worlds.require(worldId);
  const source = sourceOf(world);
  if (!source) throw new AppError('WORLD_UPDATE_NO_SOURCE');
  assertWorld(world, source, value);
  ctx.cache.assertWorldUpdateAvailable(worldId);
  const controller = new AbortController();
  return track(ctx, worldId, controller, (async () => {
    const cached = await readIndex(ctx, source);
    const release = requireRelease(cached.index, value.version);
    if (release.artifact.sha256 !== value.expectedSha256) throw new AppError('WORLD_UPDATE_CONFLICT');
    if (release.spec_version !== WORLD_CARD_VERSION) throw new AppError('WORLD_RELEASE_UNSUPPORTED');
    assertActive(ctx, controller.signal);
    const artifact = await ctx.downloads.getArtifact(release, controller.signal);
    assertActive(ctx, controller.signal);
    const stage = await ctx.worlds.prepareImport(artifact, worldId);
    try {
      assertActive(ctx, controller.signal);
      if (stage.content.specVersion !== release.spec_version || stage.content.id !== source.sourceId
        || stage.content.publication.release.version !== release.version) throw new AppError('WORLD_UPDATE_CONFLICT');
    } catch (error) {
      await ctx.worlds.discardImport(stage);
      throw error;
    }
    return replaceWorld(ctx, stage, current => {
      assertWorld(current, source, value);
      return {
        expectedRevision: value.expectedRevision, sourceId: source.sourceId, updateUrl: source.updateUrl,
        guard(snapshot) {
          assertActive(ctx, controller.signal);
          assertWorld(ctx.worlds.require(worldId), source, value);
          const latest = requireRelease(snapshot ? parseReleaseIndex(snapshot.text, source.sourceId) : null, value.version);
          if (latest.artifact.sha256 !== value.expectedSha256 || latest.spec_version !== release.spec_version) {
            throw new AppError('WORLD_UPDATE_CONFLICT');
          }
        },
      };
    });
  })());
}
