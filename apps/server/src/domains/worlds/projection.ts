import type { World, WorldCard } from './service.js';

export function projectStage(world: World, contentKey: string) {
  const characters = world.characters as unknown as WorldCard['data']['characters'];
  return {
    id: world.id, contentKey, version: world.publication.release.version,
    specVersion: world.specVersion, ui: world.ui,
    info: {
      id: world.id, name: world.name, characters: characters.map(({id,name,avatar}) => ({id,name,avatar})),
      resources: (world.resources ?? []).map(({type,items}) => ({type,items:items.map(({id,asset}) => ({id,asset}))})),
    },
  };
}
