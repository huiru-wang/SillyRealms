import {openingStateValues, validateStateSchema, type Json} from '@sillyrealms/sdk/state-validation';

export type Row = {name: string; value: Json; overridden: boolean};
export function openingStateRows(state: unknown, override: unknown): Row[] {
  const schema = state === undefined ? {} : state;
  validateStateSchema(schema);
  return openingStateValues(schema.message ?? [], override).map(({id, value, overridden}) => ({name: id, value, overridden}));
}
