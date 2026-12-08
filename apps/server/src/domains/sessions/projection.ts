import type { Session } from './service.js';
import type { World, WorldReader } from '../worlds/index.js';

export type SessionSummary = Pick<Session, 'id' | 'worldId' | 'runtimeConfig' | 'title' | 'updatedAt'>
  & { worldName: string; cover: string | null };
export type SessionView = SessionSummary & Pick<Session, 'userCharacterId' | 'tipEntryId' | 'createdAt'>;

export function projectSessions(items: readonly Session[], worlds: Pick<WorldReader, 'require'>): SessionSummary[] {
  const cache = new Map<string, Pick<SessionSummary, 'worldName' | 'cover'>>();
  return items.map(item => {
    let world = cache.get(item.worldId);
    if (!world) {
      const current = worlds.require(item.worldId);
      world = { worldName: current.name, cover: current.cover };
      cache.set(item.worldId, world);
    }
    return {
      id: item.id, worldId: item.worldId, runtimeConfig: item.runtimeConfig,
      title: item.title, updatedAt: item.updatedAt, ...world,
    };
  });
}

export function projectSession(item: Session, world: Pick<World, 'name' | 'cover'>): SessionView {
  const {id, worldId, runtimeConfig, title, updatedAt, userCharacterId, tipEntryId, createdAt} = item;
  return {id, worldId, runtimeConfig, title, updatedAt, userCharacterId, tipEntryId, createdAt,
    worldName: world.name, cover: world.cover};
}
