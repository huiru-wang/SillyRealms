import { readStatePath, type StateReference } from '@sillyrealms/sdk/state-reference';
import type { StateScope } from '@sillyrealms/sdk/state-validation';
import type { JsonObject } from '../../../infrastructure/database/connection.js';

export type StateRecords = Record<StateScope, readonly JsonObject[]>;

export function readStateVariable(reference: StateReference, records: StateRecords): string {
  const available = records[reference.scope];
  const rows = reference.ids === '*' ? available : reference.ids
    .map(id => available.find(row => row.id === id))
    .filter(row => row !== undefined);
  const values = rows.map(row => readStatePath(row, reference.parts));
  const result = reference.multiple ? values : values[0];
  return result === undefined ? '' : typeof result === 'string' ? result : JSON.stringify(result, null, 4);
}
