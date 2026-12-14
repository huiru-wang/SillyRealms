import { WORLD_CARD_VERSION } from '@sillyrealms/sdk/world-card-version';
import type { StateSchema, StateScope } from '@sillyrealms/sdk/state-validation';
import { AppError } from '../../platform/errors.js';
import type { WorldContent } from './types.js';
import { validateCharacters, validateWorldStateDefinition } from './validation.js';

type ReplacementDefinition = Pick<WorldContent, 'name' | 'specVersion' | 'publication' | 'characters' | 'stateDefinition'> & { id: string };

function stateSchema(value: WorldContent['stateDefinition']): StateSchema {
  if (value === null) return {};
  validateWorldStateDefinition(value);
  return value;
}

/** Conservative checks for the data retained by an in-place world replacement. */
export function assertWorldReplacementCompatible(
  current: ReplacementDefinition,
  next: ReplacementDefinition,
  userCharacterIds: readonly string[],
  match: 'id' | 'name' = 'id',
): void {
  const fail = (detail: string): never => { throw new AppError('WORLD_UPDATE_INCOMPATIBLE', detail); };
  const identityMatches = match === 'name' ? current.name.trim() === next.name.trim()
    : current.id === next.id;
  if (next.specVersion !== WORLD_CARD_VERSION ||
    !identityMatches) fail('data.id 或卡片协议不匹配');
  const selectableCharacterIds = new Set(validateCharacters(next.characters).filter(character => character.user_selectable === true).map(character => character.id));
  for (const id of userCharacterIds) if (!selectableCharacterIds.has(id)) fail('会话玩家角色不可用：' + id);
  const before = stateSchema(current.stateDefinition), after = stateSchema(next.stateDefinition);
  const scopes: StateScope[] = userCharacterIds.length ? ['global', 'session', 'run'] : ['global'];
  for (const scope of scopes) {
    const left = new Map(before[scope]?.map(d => [d.id, d])), right = new Map(after[scope]?.map(d => [d.id, d]));
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const oldRoot = left.get(key), newRoot = right.get(key);
      const path = scope + '.' + key;
      if (!oldRoot || !newRoot) fail('保留状态的根集合不能改变：' + path);
      if (oldRoot!.type !== newRoot!.type) fail('保留状态的根类型不能改变：' + path);
      if (oldRoot!.type === 'number' &&
        ((newRoot!.min ?? -Infinity) > (oldRoot!.min ?? -Infinity) || (newRoot!.max ?? Infinity) < (oldRoot!.max ?? Infinity))) {
        fail('保留状态的数字范围不能收紧：' + path);
      }
    }
  }
}
