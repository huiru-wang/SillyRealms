import { migrateV36Runs, V36_ENTRIES_SQL, V36_PAGE_INDEX_SQL, V36_RUNS_SQL } from './migrate-v36.js';
import { migrateV37, V37_ENTRIES_SQL } from './migrate-v37.js';
import { migrateV38, V38_RUNS_SQL } from './migrate-v38.js';
import { migrateV39, V39_WORLDS_SQL, V39_WORLD_MODEL_INDEX_SQL } from './migrate-v39.js';
import { migrateV40, V40_TAGS_SQL } from './migrate-v40.js';
import { migrateV41, V41_PLUGIN_RUN_DATA_SQL } from './migrate-v41.js';
import { migrateV42, V42_SCHEMA_SQL } from './migrate-v42.js';
import { SCHEMA_SQL, TAGS_SQL, PLUGIN_RUN_DATA_SQL } from './schema.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../platform/errors.js';

import {assertWorkspace,DATABASE_APPLICATION_ID,DATABASE_VERSION} from './workspace.js';
export {DATABASE_APPLICATION_ID,DATABASE_VERSION};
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
const normalizeSql = (sql: string) => sql.replace(/"worlds"/g, 'worlds').replace(/\s+/g, ' ').trim().toLowerCase();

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

export function openDatabase(path: string, workspace?: string): DatabaseSync {
  if (typeof path !== 'string' || !path.trim()) throw new Error('SERVER_DATABASE_PATH_REQUIRED');
  if (path !== ':memory:') {
    assertWorkspace(path,workspace);
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = new DatabaseSync(path);
  try {
    // Rebuilding runs with foreign keys enabled would cascade into plugin_run_data.
    // This connection is private until the transaction and the foreign key check succeed.
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    const initial = inspectDatabase(db);
    if (isEmpty(initial)) {
      db.exec(SCHEMA_SQL);
      db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID);
      db.exec('PRAGMA user_version=' + DATABASE_VERSION);
    }
    if ([36, 37, 38, 39, 40, 41, 42].includes(initial.version)) {
      const schemaV41 = V42_SCHEMA_SQL.replace(PLUGIN_RUN_DATA_SQL, V41_PLUGIN_RUN_DATA_SQL);
      const expected = expectedObjects(initial.version < 41 ? schemaV41.replace(TAGS_SQL, V40_TAGS_SQL) : initial.version === 41 ? schemaV41 : V42_SCHEMA_SQL);
      if (initial.version < 40) expected.set('worlds', V39_WORLDS_SQL).set('idx_world_model', V39_WORLD_MODEL_INDEX_SQL);
      if (initial.version < 39) expected.set('runs', V38_RUNS_SQL.split(';')[0]!);
      if (initial.version < 38) expected.set('entries', V37_ENTRIES_SQL);
      if (initial.version === 36) {
        expected.set('runs', V36_RUNS_SQL).set('entries', V36_ENTRIES_SQL).set('idx_runs_session_page', V36_PAGE_INDEX_SQL);
      }
      assertCompatible(initial, initial.version, expected);
      if (initial.version === 36) migrateV36Runs(db);
      if (initial.version < 38) migrateV37(db);
      if (initial.version < 39) migrateV38(db);
      if (initial.version < 40) migrateV39(db);
      if (initial.version < 41) migrateV40(db);
      if (initial.version < 42) migrateV41(db);
      migrateV42(db);
      db.exec('PRAGMA user_version=' + DATABASE_VERSION);
    }
    assertCompatible(inspectDatabase(db));
    db.exec('COMMIT; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL');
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
