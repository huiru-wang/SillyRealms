import { SCHEMA_SQL as V19 } from './schema-v19.js';

export const ADD_CONTEXT_ACTIVATION = `
ALTER TABLE sessions ADD COLUMN context_activation_json TEXT
  CHECK (context_activation_json IS NULL OR
    (json_valid(context_activation_json) AND json_type(context_activation_json) = 'object'));
`;
export const SCHEMA_SQL = V19 + ADD_CONTEXT_ACTIVATION;
