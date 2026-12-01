import { SCHEMA_SQL } from './schema-v22.js';
import { SCHEMA_SQL as V21, ADD_WORLD_RESOURCES } from './schema-v21.js';
import { SCHEMA_SQL as V20, ADD_CONTEXT_ACTIVATION } from './schema-v20.js';
import { SCHEMA_SQL as V19 } from './schema-v19.js';
import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../errors.js';

export const DATABASE_VERSION = 23;
export const DATABASE_APPLICATION_ID = 0x53525632; // SRV2; distinct from the old Server database.
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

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

/** Explicit offline upgrade. Opening a workspace never calls this function. */
export function upgradeContextActivationDatabase(path: string): void {
  upgradeDatabase(path, 19, V19, V20, ADD_CONTEXT_ACTIVATION);
}

export function upgradeWorldResourcesDatabase(path: string): void {
  upgradeDatabase(path, 20, V20, V21, ADD_WORLD_RESOURCES);
}

/** Parent table replacement and converted JSON are committed as one offline operation. */
export function upgradeWorldPromptsDatabase(path: string, convert: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(realpathSync(path));
  try {
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    const info = inspectDatabase(db);
    if (info.version !== 22) {
      assertCompatible(info, 21, expectedObjects(V21));
      db.exec('CREATE TEMP TABLE world_conversion AS SELECT * FROM worlds');
      convert(db);
      const indexes = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND tbl_name='worlds' AND sql IS NOT NULL").all();
      db.exec('DROP TABLE worlds');
      db.exec(expectedSchema.get('worlds')!);
      db.exec('INSERT INTO worlds SELECT * FROM temp.world_conversion');
      for (const index of indexes) db.exec(String(index.sql));
      db.exec('PRAGMA user_version=22');
    }
    assertCompatible(inspectDatabase(db), 22);
    if (db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw new Error('World migration integrity check failed');
    db.exec('COMMIT');
  } finally { db.close(); }
}

function upgradeDatabase(path: string, from: number, before: string, after: string, migration: string): void {
  const db = new DatabaseSync(realpathSync(path));
  try {
    db.exec('BEGIN IMMEDIATE');
    const info = inspectDatabase(db);
    if (info.version !== from + 1) {
      assertCompatible(info, from, expectedObjects(before));
      db.exec(migration);
      db.exec('PRAGMA user_version=' + (from + 1));
    }
    assertCompatible(inspectDatabase(db), from + 1, expectedObjects(after));
    db.exec('COMMIT');
  } finally { db.close(); }
}

/** Create the current schema or reopen that exact schema. The caller owns close(). */
export function openDatabase(path: string): DatabaseSync {
  if (typeof path !== 'string' || !path.trim()) throw new Error('SERVER_DATABASE_PATH_REQUIRED');
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
    const initial = inspectDatabase(db);
    // v23 changes a stored capability value only. Validate the full v22 schema before writing.
    if (initial.version === 22 || isEmpty(initial)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = inspectDatabase(db);
        if (isEmpty(current)) {
          db.exec(SCHEMA_SQL);
          db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID);
        } else if (current.version === 22) {
          assertCompatible(current, 22);
          db.exec(`UPDATE runs SET capabilities_json = json_set(capabilities_json, '$.vn.status', 'success')
            WHERE json_extract(capabilities_json, '$.vn.status') = 'captured'`);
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
    } else {
      assertCompatible(initial);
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
