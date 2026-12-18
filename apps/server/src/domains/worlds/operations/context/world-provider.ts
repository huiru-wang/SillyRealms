import type { ContextProvider, MaterialCandidate } from '../../../context/index.js';
import type { JsonObject } from '../../../../platform/json.js';
import { materialSnapshot } from './materials.js';
import { selectContextMaterials } from './selection/index.js';
import type { SessionContext } from './capture/index.js';

export const worldVariables = [
  'system.language',
  'user.id',
  'user.name',
  'characters',
  'lorebook.entries',
  'openingId',
  'resources',
  'state.global',
  'state.session',
] as const;

function worldProvider(data: JsonObject): ContextProvider {
  return { id: 'world', variables: worldVariables, resolve: () => data };
}

// Only material selection sees scan text. Neither the provider nor its closure retains it.
export function prepareWorldContext(snapshot: SessionContext, scanMessages: readonly string[]) {
  const { data, narrativeVariables, dynamic, bodies } = selectContextMaterials({
    ...snapshot,
    userCharacterId: snapshot.session.userCharacterId,
    scanMessages,
  });
  const provider = worldProvider({
    openingId: snapshot.session.runtimeConfig.openingId,
    ...data,
    ...narrativeVariables,
  } as JsonObject);
  const candidates: MaterialCandidate[] = dynamic.map(({ kind, id, label, prompt }) => ({
    kind,
    id,
    prompt,
    format: (body) => materialSnapshot(kind, id, label, body),
  }));
  return { provider, bodies, candidates };
}
