import { PLUGIN_RUNTIME_TABLES } from './schema-v31.js';
import { migrateV29 } from './migrate-v29.js';
import { SCHEMA_SQL as schemaV27, PLUGIN_CONFIG_TABLES, PLUGIN_TABLES } from './schema-v27.js';
import { SCHEMA_SQL as schemaV26 } from './schema-v26.js';
import { SCHEMA_SQL as schemaV25 } from './schema-v25.js';
import { migrateV25 } from './migrate-v25.js';
import { migrateV27 } from './migrate-v27.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../platform/errors.js';

export const DATABASE_VERSION = 33;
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
const schemaV29 = schemaV26 + PLUGIN_TABLES;
const workspaceSchema = schemaV26.replace("CHECK(spec_version = '0.5')", "CHECK(spec_version IN ('0.5','0.6'))")
  .replace('stage_component             TEXT,', "stage_component             TEXT,\n    stage_extensions_json TEXT CHECK(stage_extensions_json IS NULL OR (json_valid(stage_extensions_json) AND json_type(stage_extensions_json) = 'array')),");
export const schemaV30 = workspaceSchema + PLUGIN_TABLES;
export const schemaV31 = workspaceSchema + PLUGIN_CONFIG_TABLES + PLUGIN_RUNTIME_TABLES;
const addUpdateSource = 'ALTER TABLE worlds ADD COLUMN update_source_id TEXT;';
export const schemaV32 = schemaV31 + addUpdateSource;
const tagOrderTable = 'CREATE TABLE world_tag_order (name TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL);';
const currentSchema = schemaV32 + tagOrderTable;
const expectedSchema = expectedObjects(currentSchema);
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

/** Create, upgrade a supported workspace, or reopen the current schema. The caller owns close(). */
export function openDatabase(path: string): DatabaseSync {
  if (typeof path !== 'string' || !path.trim()) throw new Error('SERVER_DATABASE_PATH_REQUIRED');
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
    const initial = inspectDatabase(db);
    if (isEmpty(initial) || [25, 26, 27, 28, 29, 30, 31, 32].includes(initial.version)) {
      db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
      try {
        const current = inspectDatabase(db);
        if (isEmpty(current)) {
          db.exec(currentSchema);
          db.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID);
        } else if (current.version === 25) {
          assertCompatible(current, 25, expectedObjects(schemaV25));
          migrateV25(db);
          db.exec(PLUGIN_TABLES);
        } else if (current.version === 26) {
          assertCompatible(current, 26, expectedObjects(schemaV26));
          db.exec(PLUGIN_TABLES);
        } else if (current.version === 27 || current.version === 28) {
          assertCompatible(current, current.version, expectedObjects(schemaV27));
          db.exec('ALTER TABLE worlds DROP COLUMN required_plugins_json');
        } else if (current.version === 29) {
          assertCompatible(current, 29, expectedObjects(schemaV29));
        } else if (current.version === 30) {
          assertCompatible(current, 30, expectedObjects(schemaV30));
        } else if (current.version === 31) {
          assertCompatible(current, 31, expectedObjects(schemaV31));
        } else if (current.version === 32) {
          assertCompatible(current, 32, expectedObjects(schemaV32));
        } else {
          assertCompatible(current);
        }
        if ([25, 26, 27].includes(current.version)) migrateV27(db);
        if (!isEmpty(current) && current.version < 30) {
          migrateV29(db, expectedObjects(schemaV31).get('worlds')!);
        }
        if (!isEmpty(current) && current.version < 31) {
          db.exec('DROP TABLE plugin_hook_audit; DROP TABLE plugin_run_data;');
          db.exec(PLUGIN_RUNTIME_TABLES);
        }
        if (!isEmpty(current) && current.version < 32) {
          db.exec(addUpdateSource);
          db.exec(`UPDATE worlds SET update_source_id = CASE WHEN json_extract(publication_json,'$.update_url') IS NOT NULL
            THEN nullif(json_extract(publication_json,'$.package_id'), id) END,
            publication_json = json_remove(publication_json,'$.package_id')
            WHERE json_type(publication_json,'$.package_id') IS NOT NULL`);
        }
        if (!isEmpty(current) && current.version < 33) db.exec(tagOrderTable);
        db.exec('PRAGMA user_version=' + DATABASE_VERSION);
        assertCompatible(inspectDatabase(db));
        db.exec('COMMIT; PRAGMA foreign_keys=ON');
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
