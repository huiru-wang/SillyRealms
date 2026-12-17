import { validateStateSchema } from '@sillyrealms/sdk/state-validation';
import type { JsonValue } from '../../infrastructure/database/connection.js';

export function prepareSessionState(definition: JsonValue | null) {
  const schema = definition ?? {};
  validateStateSchema(schema, 'stored');
  return Object.fromEntries((schema.session ?? []).map(({ id, value }) => [id, structuredClone(value)]));
}
