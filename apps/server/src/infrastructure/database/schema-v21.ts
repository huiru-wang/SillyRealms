import { SCHEMA_SQL as V20 } from './schema-v20.js';

export const ADD_WORLD_RESOURCES = `
ALTER TABLE worlds ADD COLUMN resources_json TEXT
  CHECK (resources_json IS NULL OR
    (json_valid(resources_json) AND json_type(resources_json) = 'array'));
`;
export const SCHEMA_SQL = V20 + ADD_WORLD_RESOURCES;
