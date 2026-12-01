import { SCHEMA_SQL as V21 } from './schema-v21.js';

// All existing columns and indexes are retained. Only the author format constraint changes.
export const SCHEMA_SQL = V21.replace("CHECK(spec_version = '0.3')", "CHECK(spec_version = '0.4')");
