import { SCHEMA_SQL } from './schema.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
export { encodeJson, type JsonObject, type JsonValue } from '../../platform/json.js';

import {assertWorkspace,DATABASE_APPLICATION_ID,DATABASE_VERSION} from './workspace.js';
export {DATABASE_APPLICATION_ID,DATABASE_VERSION};

function expectedObjects(schema: string) {
  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(schema);
    return new Map(reference.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")
      .all().map(row => [String(row.name), String(row.sql)]));
  } finally { reference.close(); }
}
const expectedSchema = expectedObjects(SCHEMA_SQL);
const normalizeSql = (sql: string) => sql.replace(/\s+/g, ' ').trim().toLowerCase();

function inspectDatabase(db: DatabaseSync) {
  return {
    version: Number(db.prepare('PRAGMA user_version').get()?.user_version),
    applicationId: Number(db.prepare('PRAGMA application_id').get()?.application_id),
    objects: db.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all(),
  };
}

function isEmpty(info: ReturnType<typeof inspectDatabase>) {
  return info.version === 0 && info.applicationId === 0 && info.objects.length === 0;
}

function assertCompatible(info: ReturnType<typeof inspectDatabase>) {
  const version = DATABASE_VERSION, schema = expectedSchema;
  if (info.version !== version || info.applicationId !== DATABASE_APPLICATION_ID) {
    throw new Error('SERVER_DATABASE_INCOMPATIBLE: expected an Agent Runtime database at version '
      + version + ', found version ' + info.version + ' (application_id=' + info.applicationId
      + '). Choose an empty data directory; the existing database was not migrated or reset.');
  }
  if (info.objects.length !== schema.size || info.objects.some(row =>
    !schema.has(String(row.name))
    || normalizeSql(String(row.sql)) !== normalizeSql(schema.get(String(row.name))!))) {
    throw new Error('SERVER_DATABASE_SCHEMA_MISMATCH: the runtime schema is incomplete or different; no automatic repair was performed');
  }
}

export function openDatabase(path: string, workspace?: string): DatabaseSync {
  if (typeof path !== 'string' || !path.trim()) throw new Error('SERVER_DATABASE_PATH_REQUIRED');
  if (path !== ':memory:') {
    assertWorkspace(path,workspace);
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    const initial = inspectDatabase(db);
    if (isEmpty(initial)) {
      db.exec(SCHEMA_SQL);
      db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID);
      db.exec('PRAGMA user_version=' + DATABASE_VERSION);
    }
    assertCompatible(inspectDatabase(db));
    db.exec('COMMIT; PRAGMA journal_mode=WAL');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
