import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DATABASE_APPLICATION_ID, DATABASE_VERSION, encodeJson, openDatabase } from './connection.js';
import { transaction } from './transaction.js';

describe('V2 database lifecycle and constraints', () => {
  let db: DatabaseSync;
  const directories: string[] = [];
  beforeEach(() => { db = openDatabase(':memory:'); });
  afterEach(() => {
    db.close();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });
  const file = () => {
    const directory = mkdtempSync(join(tmpdir(), 'sr-v2-database-'));
    directories.push(directory);
    return join(directory, 'nested', 'database.sqlite');
  };

  function seedSession() {
    db.prepare('INSERT INTO api_model_configs(id,name,provider_id,model_id,credential_ref,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('m', 'Model', 'provider', 'model', 'credential-ref', 1, 1);
    db.prepare('INSERT INTO presets(id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('p', 'narrative', 'Preset', null, '{}', 1, 1);
  }

  it('initializes the workspace tables without inserting business data', () => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    expect(tables.map(row => row.name)).toEqual(['api_model_configs', 'app_settings', 'entries', 'plugin_data', 'plugins', 'presets', 'runs', 'sessions', 'tags', 'world_tags', 'worlds']);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).toMatch(/spec_version\s+TEXT NOT NULL,/);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).not.toMatch(/CHECK\s*\([^;]*?\bspec_version\b/i);
    expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    expect(db.prepare('PRAGMA application_id').get()?.application_id).toBe(DATABASE_APPLICATION_ID);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger'").all()).toEqual([]);
    expect(db.prepare('SELECT * FROM app_settings').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM presets').all()).toEqual([]);
    expect(db.prepare('PRAGMA table_info(presets)').all()).toContainEqual(expect.objectContaining({name:'source', type:'TEXT', notnull:0}));
    expect(db.prepare('SELECT * FROM plugin_data').all()).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_list(plugin_data)').all()).toEqual([]);
  });

  it('stores one nullable UI object, rejecting invalid JSON and non-objects', () => {
    const columns = db.prepare('PRAGMA table_xinfo(worlds)').all();
    expect(columns.map(column => column.name)).toEqual([
      'id', 'spec_version', 'publication_json', 'revision', 'name', 'presentation_json', 'cover',
      'characters_json', 'openings_json', 'lorebook_json', 'state_definition_json', 'ui_json',
      'resources_json', 'update_source_id', 'extensions_json', 'default_preset_id', 'state', 'created_at', 'updated_at',
    ]);
    expect(columns.find(col => col.name === 'ui_json')).toMatchObject({type:'TEXT', notnull:0});
    const insert = db.prepare(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at,ui_json)
      VALUES(?, '0.8', '{}', 'Example', '[]', '[]', '{}', 1, 1, ?)`);
    insert.run('absent', null);
    insert.run('empty', '{}');
    insert.run('object', '{"components":[]}');
    for (const value of ['x', 'null', '[]', '1', 'true', '"text"']) expect(() => insert.run(value, value)).toThrow();
    expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('stores the world format as text without a database version allowlist', () => {
    db.prepare('INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('sample', 'future-format', '{}', 'Sample', '[]', '[]', '{}', 1, 1);
    expect(db.prepare('SELECT spec_version FROM worlds WHERE id=?').get('sample')?.spec_version).toBe('future-format');
  });

  it('reopens persisted values without reseeding or mutating application content', () => {
    const path = file();
    const first = openDatabase(path);
    first.prepare('INSERT INTO app_settings(id,default_preset_id,default_api_model_config_id,created_at,updated_at) VALUES(1,NULL,NULL,123,123)').run();
    first.close();
    const second = openDatabase(path);
    try { expect(second.prepare('SELECT updated_at FROM app_settings WHERE id=1').get()?.updated_at).toBe(123); }
    finally { second.close(); }
  });

  it.each(Array.from({ length: DATABASE_VERSION - 1 }, (_, index) => index + 1))('rejects previous V%s databases without modifying their data', version => {
    const path = file();
    const previous = openDatabase(path);
    previous.prepare('INSERT INTO app_settings(id,created_at,updated_at) VALUES(1,123,456)').run();
    previous.exec('PRAGMA user_version=' + version);
    previous.close();
    const bytes = readFileSync(path);
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_INCOMPATIBLE');
    expect(readFileSync(path)).toEqual(bytes);
    expect(readdirSync(join(path,'..'))).toEqual(['database.sqlite']);
    const untouched = new DatabaseSync(path, { readOnly: true });
    try {
      expect(untouched.prepare('PRAGMA user_version').get()?.user_version).toBe(version);
      expect(untouched.prepare('SELECT updated_at FROM app_settings').get()?.updated_at).toBe(456);
    } finally { untouched.close(); }
  });

  it.each([0, 1, 7, 99])('refuses an unrelated or old version %s database without altering it', version => {
    const path = join(mkdtempSync(join(tmpdir(), 'sr-old-database-')), 'old.sqlite');
    directories.push(join(path, '..'));
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE user_data(value TEXT); INSERT INTO user_data VALUES(\'keep me\'); PRAGMA user_version=' + version);
    old.close();
    const bytes = readFileSync(path);
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_INCOMPATIBLE');
    expect(readFileSync(path)).toEqual(bytes);
    expect(readdirSync(join(path,'..'))).toEqual(['old.sqlite']);
  });

  it('creates the active database beside bundled resources and untouched backups', () => {
    const root = mkdtempSync(join(tmpdir(), 'sr-workspace-backups-'));
    directories.push(root);
    mkdirSync(join(root, 'initial'));
    mkdirSync(join(root, 'backups'));
    const backup = join(root, 'backups', 'previous.sqlite');
    writeFileSync(backup, 'saved backup');
    const active = openDatabase(join(root, 'database.sqlite'), root);
    try { expect(active.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION); }
    finally { active.close(); }
    expect(readFileSync(backup, 'utf8')).toBe('saved backup');
  });

  it('rejects an occupied workspace before creating any database files',()=>{
    const root=mkdtempSync(join(tmpdir(),'sr-old-workspace-'));
    directories.push(root);
    writeFileSync(join(root,'old-resource'),'preserve');
    expect(()=>openDatabase(join(root,'database.sqlite'),root)).toThrow('SERVER_DATABASE_INCOMPATIBLE');
    expect(readdirSync(root)).toEqual(['old-resource']);
    expect(readFileSync(join(root,'old-resource'),'utf8')).toBe('preserve');
  });

  it.each(['DROP TABLE runs','DROP INDEX idx_runs_session_page'])('rejects damaged current storage after %s', removal => {
    const path = file(), current = openDatabase(path);
    current.exec(removal);
    current.close();
    const before = readFileSync(path);
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_SCHEMA_MISMATCH');
    expect(readFileSync(path)).toEqual(before);
  });

  it('refuses a damaged V2 schema instead of recreating missing tables', () => {
    const path = file();
    const first = openDatabase(path);
    first.exec('DROP INDEX idx_world_tags_tag');
    first.close();
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_SCHEMA_MISMATCH');
    const untouched = new DatabaseSync(path, { readOnly: true });
    try { expect(untouched.prepare("SELECT name FROM sqlite_schema WHERE name='idx_world_tags_tag'").get()).toBeUndefined(); }
    finally { untouched.close(); }
  });

  it('rolls back a nested operation without committing the surrounding transaction', () => {
    db.prepare('INSERT INTO app_settings(id,default_preset_id,default_api_model_config_id,created_at,updated_at) VALUES(1,NULL,NULL,1,1)').run();
    transaction(db, () => {
      db.prepare('UPDATE app_settings SET updated_at=10 WHERE id=1').run();
      expect(() => transaction(db, () => {
        db.prepare('UPDATE app_settings SET updated_at=20 WHERE id=1').run();
        throw new Error('inner failure');
      })).toThrow('inner failure');
      expect(db.prepare('SELECT updated_at FROM app_settings WHERE id=1').get()?.updated_at).toBe(10);
    });
    expect(() => transaction(db, () => {
      db.prepare('UPDATE app_settings SET updated_at=30 WHERE id=1').run();
      throw new Error('outer failure');
    })).toThrow('outer failure');
    expect(db.prepare('SELECT updated_at FROM app_settings WHERE id=1').get()?.updated_at).toBe(10);
  });

  it('enforces references, JSON shapes, unique names and message roles at the SQL boundary', () => {
    seedSession();
    expect(() => db.prepare('INSERT INTO presets(id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('p2', 'narrative', 'Preset', null, '{}', 1, 1)).toThrow();
    expect(() => db.prepare('INSERT INTO presets(id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('p2', 'narrative', 'Other', null, '[]', 1, 1)).toThrow();
    db.prepare("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES('w','0.8','{}','World','[]','[]','{}',1,1)").run();
    db.exec("INSERT INTO tags(id,type,name) VALUES(1,'world','adventure'); INSERT INTO world_tags VALUES('w',1,0)");
    db.prepare("INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at) VALUES('s','w',?,'traveler','{}',1,1)").run(
      JSON.stringify({ narrative_preset_id: 'p', api_model_config_id: 'm', thinking_level: null, font_size: 16 }));
    expect(() => db.prepare("DELETE FROM worlds WHERE id='w'").run()).toThrow();
    expect(() => db.prepare("DELETE FROM presets WHERE id='p'").run()).toThrow();
    db.exec("INSERT INTO runs(id,session_id,status,created_at,finished_at) VALUES('run','s','completed',1,1)");
    const insert = db.prepare("INSERT INTO entries(id,session_id,run_id,seq,type,role,timestamp,payload,created_at,updated_at,status) VALUES(?,?,?,?,?,?,?,?,?,?,'complete')");
    expect(() => insert.run('e', 'missing', 'run', 1, 'message', 'user', 1, '{}', 1, 1)).toThrow();
    expect(() => insert.run('e', 's', 'run', 1, 'message', null, 1, '{}', 1, 1)).toThrow();
    expect(() => insert.run('e', 's', 'run', 1, 'compaction', 'assistant', 1, '{}', 1, 1)).toThrow();
    insert.run('e', 's', 'run', 1, 'message', 'assistant', 1, '{}', 1, 1);
    insert.run('user', 's', 'run', 2, 'message', 'user', 1, '{}', 1, 1);
    expect(() => insert.run('duplicate', 's', 'run', 3, 'message', 'user', 1, '{}', 1, 1)).toThrow();
    const material = db.prepare("INSERT INTO entries(id,session_id,run_id,seq,type,role,material_id,timestamp,payload,created_at,updated_at) VALUES('material','s','run',3,'material',?,?,1,'{}',1,1)");
    for (const [role,id] of [[null,'tower'],['lorebook',null],['character','  '],['user','tower']] as const) {
      expect(() => material.run(role,id)).toThrow();
    }
    material.run('lorebook','tower');
    expect(db.prepare('PRAGMA table_xinfo(sessions)').all().map(c=>c.name)).not.toContain('reply_preset_ref');
    expect(() => insert.run('e2', 's', 'run', 1, 'compaction', null, 1, '{}', 1, 1)).toThrow();
    expect(db.prepare('PRAGMA table_info(entries)').all().map(column => column.name)).not.toContain('state');
    db.prepare("INSERT INTO runs(id,session_id,status,created_at) VALUES('r','s','running',1)").run();
    expect(() => db.prepare("UPDATE runs SET state='{}' WHERE id='r'").run()).toThrow();
    db.prepare("UPDATE runs SET state='[]' WHERE id='r'").run();
    db.prepare("DELETE FROM sessions WHERE id='s'").run();
    expect(db.prepare('SELECT id FROM entries').all()).toEqual([]);
    db.prepare("DELETE FROM worlds WHERE id='w'").run();
    expect(db.prepare('SELECT world_id FROM world_tags').all()).toEqual([]);
  });
});

describe('JSON persistence', () => {
  it('retains explicit null and zero and allows shared but non-cyclic values', () => {
    const shared = { value: 0 };
    expect(JSON.parse(encodeJson({ a: shared, b: shared, unknown: null }, 'object')))
      .toEqual({ a: { value: 0 }, b: { value: 0 }, unknown: null });
    const dictionary = Object.assign(Object.create(null), { values: [shared, null, false] });
    expect(JSON.parse(encodeJson(dictionary, 'object'))).toEqual({ values: [{ value: 0 }, null, false] });
  });

  it('rejects hidden toJSON hooks and other non-enumerable fields instead of losing data', () => {
    const transformed = Object.defineProperty({ keep: 1 }, 'toJSON', { value: () => ({ replaced: true }) });
    const hidden = Object.defineProperty({}, 'keep', { value: 1 });
    expect(() => encodeJson(transformed, 'object')).toThrow('INVALID_JSON_PROPERTY');
    expect(() => encodeJson(hidden, 'object')).toThrow('INVALID_JSON_PROPERTY');
  });

  it('rejects getters without reading them, including getters on array elements', () => {
    let reads = 0;
    const accessor = () => ++reads === 1 ? 1 : undefined;
    const object = Object.defineProperty({}, 'keep', { enumerable: true, get: accessor });
    const array = Object.defineProperty([1], '0', { enumerable: true, get: accessor });
    expect(() => encodeJson(object, 'object')).toThrow('INVALID_JSON_PROPERTY');
    expect(() => encodeJson(array, 'array')).toThrow('INVALID_JSON_PROPERTY');
    expect(reads).toBe(0);
  });

  it('rejects values that JSON.stringify would silently lose or replace', () => {
    for (const value of [undefined, { missing: undefined }, { value: NaN }, [Infinity], new Date(), [1n], Array(2)]) {
      expect(() => encodeJson(value)).toThrow();
    }
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => encodeJson(cyclic)).toThrow('CYCLIC_JSON_VALUE');
    expect(() => encodeJson({}, 'array')).toThrow('JSON_ARRAY_REQUIRED');
    expect(() => encodeJson([], 'object')).toThrow('JSON_OBJECT_REQUIRED');
  });
});
