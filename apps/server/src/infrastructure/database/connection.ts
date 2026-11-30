import { V16_SCHEMA_SQL } from './schema-v16.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../errors.js';

export const DATABASE_VERSION = 18;
export const DATABASE_APPLICATION_ID = 0x53525632; // SRV2; distinct from the old Server database.
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const V17_ADD_TAGS = `ALTER TABLE api_model_configs ADD COLUMN task_tags_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(task_tags_json) AND json_type(task_tags_json) = 'array')`;
const V17_SCHEMA_SQL = V16_SCHEMA_SQL + V17_ADD_TAGS;
const V18_SESSION_MODEL = `
  DROP INDEX idx_session_model;
  ALTER TABLE sessions DROP COLUMN model_ref;
  ALTER TABLE sessions ADD COLUMN model_ref TEXT GENERATED ALWAYS AS
    (json_extract(runtime_config,'$.api_model_config_id')) VIRTUAL REFERENCES api_model_configs(id) ON DELETE RESTRICT;
  CREATE INDEX idx_session_model ON sessions(model_ref);
`;
const SCHEMA_SQL = V17_SCHEMA_SQL + ';' + V18_SESSION_MODEL;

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

function assertCompatible(info: ReturnType<typeof inspectDatabase>, version = DATABASE_VERSION, schema = expectedSchema) {
  if (info.version !== version || info.applicationId !== DATABASE_APPLICATION_ID) {
    throw new Error('SERVER_DATABASE_INCOMPATIBLE: expected an independent V2 database at version '
      + version + ', found version ' + info.version + ' (application_id=' + info.applicationId
      + '). Choose a V2 data directory; the existing database was not migrated or reset.');
  }
  if (info.objects.length !== schema.size || info.objects.some(row =>
    !schema.has(String(row.name))
    || normalizeSql(String(row.sql)) !== normalizeSql(schema.get(String(row.name))!))) {
    throw new Error('SERVER_DATABASE_SCHEMA_MISMATCH: the V2 schema is incomplete or different; no automatic repair was performed');
  }
}

/** Explicit offline upgrade. Snapshot source data, tags and schema version commit together. */
export function upgradeModelConfigTags(db: DatabaseSync, resolveTags: (providerId: string, modelId: string) => readonly string[] | null): number {
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  try {
    const info = inspectDatabase(db);
    let updated = 0;
    if (info.version === 16) {
      assertCompatible(info, 16, expectedObjects(V16_SCHEMA_SQL));
      db.exec(V17_ADD_TAGS);
      const update = db.prepare('UPDATE api_model_configs SET task_tags_json=? WHERE id=?');
      for (const row of db.prepare('SELECT id,provider_id,model_id FROM api_model_configs').all()) {
        const tags = resolveTags(String(row.provider_id), String(row.model_id)) ?? [];
        update.run(JSON.stringify(tags), String(row.id));
        updated++;
      }
      if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
      db.exec('PRAGMA user_version=17');
    }
    assertCompatible(inspectDatabase(db), 17, expectedObjects(V17_SCHEMA_SQL));
    db.exec('COMMIT');
    return updated;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function upgradeSessionModelBinding(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  try {
    const info = inspectDatabase(db);
    if (info.version === 17) {
      assertCompatible(info, 17, expectedObjects(V17_SCHEMA_SQL));
      db.exec(V18_SESSION_MODEL);
      if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
      db.exec('PRAGMA user_version=18');
    }
    assertCompatible(inspectDatabase(db));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Create the current schema or reopen that exact schema. The caller owns close(). */
export function openDatabase(path: string): DatabaseSync {
  if (typeof path !== 'string' || !path.trim()) throw new Error('SERVER_DATABASE_PATH_REQUIRED');
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
    const initial = inspectDatabase(db);
    if (!isEmpty(initial)) assertCompatible(initial);
    if (isEmpty(initial)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = inspectDatabase(db);
        if (isEmpty(current)) {
          db.exec(SCHEMA_SQL);
          db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID);
        } else {
          assertCompatible(current);
        }
        db.exec('PRAGMA user_version=' + DATABASE_VERSION);
        assertCompatible(inspectDatabase(db));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    db.exec('PRAGMA journal_mode=WAL');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Serialize a validated data snapshot, never getters or a caller's toJSON hook. */
export function encodeJson(value: unknown, kind?: 'object' | 'array'): string {
  const ancestors = new Set<object>();
  const snapshot = (item: unknown): JsonValue => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (typeof item !== 'object' || item === null) throw new AppError('INVALID_JSON_VALUE');
    if (ancestors.has(item)) throw new AppError('CYCLIC_JSON_VALUE');
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item);
    if (prototype !== null && prototype !== (array ? Array.prototype : Object.prototype))
      throw new AppError('INVALID_JSON_OBJECT');

    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Object.getOwnPropertySymbols(descriptors).length) throw new AppError('INVALID_JSON_KEY');
    ancestors.add(item);
    try {
      if (array) {
        const length = descriptors.length!.value as number;
        if (Object.keys(descriptors).length !== length + 1) throw new AppError('INVALID_JSON_ARRAY');
        const copy: JsonValue[] = [];
        Object.setPrototypeOf(copy, null);
        for (let index = 0; index < length; index++) {
          const descriptor = descriptors[String(index)];
          if (!descriptor) throw new AppError('INVALID_JSON_ARRAY');
          if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new AppError('INVALID_JSON_PROPERTY');
          copy[index] = snapshot(descriptor.value);
        }
        return copy;
      }

      const copy: JsonObject = Object.create(null);
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new AppError('INVALID_JSON_PROPERTY');
        copy[key] = snapshot(descriptor.value);
      }
      return copy;
    } finally {
      ancestors.delete(item);
    }
  };
  if (kind === 'array' && !Array.isArray(value)) throw new AppError('JSON_ARRAY_REQUIRED');
  if (kind === 'object' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
    throw new AppError('JSON_OBJECT_REQUIRED');
  }
  return JSON.stringify(snapshot(value));
}
