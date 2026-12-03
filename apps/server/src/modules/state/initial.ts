import { openingStateValues, validateStateSchema } from '@sillyrealms/sdk/state-validation';
import type { JsonValue } from '../../infrastructure/database/connection.js';

export function prepareInitialSnapshots(definition: JsonValue | null, overrides: unknown) {
  const schema = definition ?? {};
  validateStateSchema(schema, 'stored');
  return {
    session: Object.fromEntries((schema.session ?? []).map(({ id, value }) => [id, structuredClone(value)])),
    run: openingStateValues(schema.run ?? [], overrides).map(({ id, value }) => ({ id, value })),
  };
}
