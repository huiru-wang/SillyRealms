import { AppError } from '../../../../errors.js';
import type { World, WorldCard } from '../../../../modules/worlds/service.js';
import { renderUserName } from '../../../../lib/prompt-template.js';
import { StateValidationError, validateStateSchema, type StateScope, type StateDefinition } from '@sillyrealms/sdk/state-validation';
import type { StateViews } from '../../../../modules/state/service.js';

function stateRecord(field: StateDefinition, snapshot: StateViews[keyof StateViews], userName: string) {
  return {
    id: field.id,
    type: field.type,
    ...(Object.hasOwn(snapshot, field.id) ? { value: snapshot[field.id]! } : {}),
    description: renderUserName(field.description, userName),
    ...(field.rules ? { rules: Object.fromEntries(Object.entries(field.rules).map(([key, text]) =>
      [key, renderUserName(text, userName)])) } : {}),
  };
}

export type PreparedState = ReturnType<typeof prepareStateMaterial>;

/** Project declared roots once at the captured tip, before evaluating history candidates. */
export function prepareStateMaterial(world: World, snapshots: StateViews, userCharacterId: string) {
  const characters = world.characters as unknown as WorldCard['data']['characters'];
  const user = characters.find(character => character.id === userCharacterId && character.user_selectable);
  if (!user) throw new AppError('INVALID_SESSION_CHARACTER');
  const definition = world.stateDefinition;
  if (definition !== null) {
    try { validateStateSchema(definition, 'stored'); }
    catch (error) {
      throw new AppError('INVALID_NARRATIVE_STATE', error instanceof StateValidationError ? error.message : undefined);
    }
  }
  const project = (scope: StateScope) => (definition?.[scope] ?? []).map(field =>
    stateRecord(field, snapshots[scope], user.name));
  const records = { global: project('global'), session: project('session'), message: project('message') };
  const values = (scope: StateScope) => Object.fromEntries(records[scope]
    .flatMap(row => row.value === undefined ? [] : [[row.id, row.value] as const]));
  const views: StateViews = { global: values('global'), session: values('session'), message: values('message') };
  const messageRootsWithValue = records.message.filter(row => row.value !== undefined).map(row => row.id);
  return { userName: user.name, views, records, messageRootsWithValue };
}
