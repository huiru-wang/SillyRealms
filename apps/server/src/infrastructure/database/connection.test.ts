import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { V42_SCHEMA_SQL } from './migrate-v42.js';
import { DATABASE_APPLICATION_ID, DATABASE_VERSION, encodeJson, openDatabase } from './connection.js';
import { V41_PLUGIN_RUN_DATA_SQL } from './migrate-v41.js';
import { V40_TAGS_SQL } from './migrate-v40.js';
import { V39_WORLDS_SQL, V39_WORLD_MODEL_INDEX_SQL } from './migrate-v39.js';
import { ENTRY_INDEXES_SQL, PLUGIN_RUN_DATA_SQL, TAGS_SQL, WORLDS_SQL } from './schema.js';
import { V38_RUNS_SQL } from './migrate-v38.js';
import { V37_ENTRIES_SQL } from './migrate-v37.js';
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

  function openV39Fixture(path: string) {
    mkdirSync(join(path, '..'), { recursive: true });
    const old = new DatabaseSync(path);
    old.exec(V42_SCHEMA_SQL.replace(PLUGIN_RUN_DATA_SQL, V41_PLUGIN_RUN_DATA_SQL).replace(TAGS_SQL, V40_TAGS_SQL).replace(WORLDS_SQL, V39_WORLDS_SQL));
    old.exec(V39_WORLD_MODEL_INDEX_SQL);
    old.exec(`PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=39`);
    return old;
  }

  it('upgrades v42 settings and model references with proxies disabled and reopens cleanly', () => {
    const path = file();
    mkdirSync(join(path, '..'), {recursive:true});
    const old = new DatabaseSync(path);
    old.exec(V42_SCHEMA_SQL);
    old.exec("INSERT INTO api_model_configs VALUES('saved','Model','[]','provider','model','ref',1,1)");
    old.exec("INSERT INTO app_settings VALUES('en',24,1,null,'saved',1,1)");
    old.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID + '; PRAGMA user_version=42');
    old.close();
    const upgraded = openDatabase(path);
    try {
      expect(upgraded.prepare('SELECT proxy_url,default_api_model_config_id FROM app_settings').get())
        .toEqual({proxy_url:null,default_api_model_config_id:'saved'});
      expect(upgraded.prepare('SELECT use_proxy,credential_ref FROM api_model_configs').get()).toEqual({use_proxy:0,credential_ref:'ref'});
      expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { upgraded.close(); }
    openDatabase(path).close();
  });

  function seedSession() {
    db.prepare('INSERT INTO api_model_configs(id,name,provider_id,model_id,credential_ref,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('m', 'Model', 'provider', 'model', 'credential-ref', 1, 1);
    db.prepare('INSERT INTO presets(id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('p', 'narrative', 'Preset', null, '{}', 1, 1);
  }

  it('initializes the workspace tables without inserting business data', () => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    expect(tables.map(row => row.name)).toEqual(['api_model_configs', 'app_settings', 'entries', 'plugin_kv', 'plugin_run_data', 'plugins', 'presets', 'runs', 'sessions', 'tags', 'world_tags', 'worlds']);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).toMatch(/spec_version\s+TEXT NOT NULL,/);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).not.toMatch(/CHECK\s*\([^;]*?\bspec_version\b/i);
    expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    expect(db.prepare('PRAGMA application_id').get()?.application_id).toBe(DATABASE_APPLICATION_ID);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger'").all()).toEqual([]);
    expect(db.prepare('SELECT * FROM app_settings').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM presets').all()).toEqual([]);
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

  it('migrates v41 plugin data to independently editable records and preserves ids on reopen', () => {
    const path = file();
    mkdirSync(join(path, '..'), {recursive:true});
    const old = new DatabaseSync(path);
    old.exec(V42_SCHEMA_SQL.replace(PLUGIN_RUN_DATA_SQL, V41_PLUGIN_RUN_DATA_SQL));
    old.exec(`PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=41;
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
        VALUES('w','0.7','{}','Inn','[]','[]','{}',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','Preset','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
        VALUES('s','w','{"narrative_preset_id":"p"}','player','{}',1,1);
      INSERT INTO runs(id,session_id,status,created_at,finished_at) VALUES('r','s','completed',1,1);
      INSERT INTO plugin_run_data VALUES('s','r','one',5,'null',11),('s','r','two',3,'[1,2]',12);`);
    old.close();
    const expected = [
      {id:1, plugin_id:'one', revision:1, data_json:'null', created_at:11},
      {id:2, plugin_id:'two', revision:1, data_json:'[1,2]', created_at:12},
    ];
    for (let i = 0; i < 2; i++) {
      const upgraded = openDatabase(path);
      try {
        expect(upgraded.prepare('SELECT id,plugin_id,revision,data_json,created_at FROM plugin_run_data ORDER BY id').all())
          .toEqual(expected);
        expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      } finally { upgraded.close(); }
    }
  });

  it('migrates v40 bindings, card order and saved library positions', () => {
    const path = file();
    mkdirSync(join(path, '..'), { recursive: true });
    const old = new DatabaseSync(path);
    old.exec(V42_SCHEMA_SQL.replace(PLUGIN_RUN_DATA_SQL, V41_PLUGIN_RUN_DATA_SQL).replace(TAGS_SQL, V40_TAGS_SQL));
    old.exec(`PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=40;
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
        VALUES('one','0.7','{}','One','[]','[]','{}',1,1), ('two','0.7','{}','Two','[]','[]','{}',1,1);
      INSERT INTO world_tags VALUES('one','B',0), ('one','A',1), ('two','A',0), ('two','B',1), ('two','C',2);
      INSERT INTO world_tag_order VALUES('B',4), ('unused',5), ('A',6);`);
    old.close();

    const upgraded = openDatabase(path);
    try {
      expect(upgraded.prepare("SELECT name, position FROM tags WHERE type='world' ORDER BY name").all()).toEqual([
        {name:'A', position:6}, {name:'B', position:4}, {name:'C', position:null}, {name:'unused', position:5},
      ]);
      const labels = upgraded.prepare(`SELECT t.name FROM world_tags w JOIN tags t ON t.id=w.tag_id
        WHERE w.world_id=? ORDER BY w.sort_order`);
      expect(labels.all('one').map(row => row.name)).toEqual(['B','A']);
      expect(labels.all('two').map(row => row.name)).toEqual(['A','B','C']);
      expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { upgraded.close(); }
    openDatabase(path).close();
  });

  it('drops the world model in v39 while retaining app and session model references', () => {
    const path = file(), old = openV39Fixture(path);
    old.exec(`INSERT INTO api_model_configs(id,name,provider_id,model_id,credential_ref,created_at,updated_at)
        VALUES ('a','A','test','a','ref',1,1), ('b','B','test','b','ref',1,1);
      INSERT INTO app_settings(id,default_api_model_config_id,created_at,updated_at) VALUES(1,'a',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','P','{}',1,1);
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,default_preset_id,default_api_model_config_id,created_at,updated_at)
        VALUES('w','0.7','{}','World','[]','[]','{}','p','b',1,1);
      INSERT INTO sessions(id,world_id,user_character_id,runtime_config,state,created_at,updated_at)
        VALUES('s','w','player','{"narrative_preset_id":"p","api_model_config_id":"b"}','{}',1,1);`);
    old.close();
    const upgraded = openDatabase(path);
    try {
      expect(upgraded.prepare('SELECT * FROM worlds').get()).not.toHaveProperty('default_api_model_config_id');
      expect(upgraded.prepare('SELECT default_preset_id FROM worlds').get()?.default_preset_id).toBe('p');
      expect(upgraded.prepare('SELECT default_api_model_config_id FROM app_settings').get()?.default_api_model_config_id).toBe('a');
      expect(upgraded.prepare('SELECT model_ref FROM sessions').get()?.model_ref).toBe('b');
      expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { upgraded.close(); }
  });

  it('upgrades an authentic v37 entries table and preserves the session tip and payloads', () => {
    const path = file(), old = openV39Fixture(path);
    old.exec('DROP TABLE entries; DROP TABLE runs');
    old.exec(V38_RUNS_SQL);
    old.exec(V37_ENTRIES_SQL);
    old.exec(ENTRY_INDEXES_SQL);
    old.exec("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) " +
      "VALUES('world','0.7','{}','World','[]','[]','{}',1,1)");
    old.exec("INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','P','{}',1,1)");
    old.prepare("INSERT INTO sessions(id,world_id,user_character_id,runtime_config,state,tip_entry_id,created_at,updated_at) " +
      "VALUES('session','world','player',?,'{}','entry',1,1)").run(JSON.stringify({ narrative_preset_id: 'p' }));
    old.exec("INSERT INTO runs(id,session_id,status,created_at,finished_at) VALUES('run','session','completed',1,1)");
    old.exec("INSERT INTO entries(id,session_id,run_id,seq,type,role,timestamp,payload,status,created_at,updated_at) " +
      "VALUES('entry','session','run',1,'message','assistant',1,'{}','complete',1,1)");
    old.exec('PRAGMA user_version=37');
    const prior = old.prepare('SELECT * FROM entries').all();
    old.close();
    const upgraded = openDatabase(path);
    try {
      expect(upgraded.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
      expect(upgraded.prepare('SELECT * FROM entries').all()).toEqual(prior);
      expect(upgraded.prepare('SELECT tip_entry_id FROM sessions').get()?.tip_entry_id).toBe('entry');
    } finally { upgraded.close(); }
  });

  it('migrates the historical input limit only for actual requests and removes the Run config snapshot', () => {
    const path = file(), old = openV39Fixture(path);
    old.exec('DROP TABLE runs');
    old.exec(V38_RUNS_SQL);
    old.exec(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
        VALUES('world','0.7','{}','World','[]','[]','{}',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','P','{}',1,1);
      INSERT INTO sessions(id,world_id,user_character_id,runtime_config,state,created_at,updated_at)
        VALUES('s','world','p','{"narrative_preset_id":"p"}','{}',1,1);`);
    const config = JSON.stringify({contextStrategy:{maxContextTokens:7000,maxOutputTokens:4096,summaryPrompt:'Old prompt'}});
    const add = old.prepare('INSERT INTO runs(id,session_id,status,created_at,finished_at,context_config_json,metrics_json) ' +
      "VALUES(?,'s','completed',1,2,?,?)");
    const main = {requests:[{requestId:'request',modelId:'model',provider:'test',usage:null}]};
    add.run('with-request',config,JSON.stringify({main,summaries:{}}));
    add.run('without-request',config,JSON.stringify({main:null,summaries:{}}));
    old.exec('PRAGMA user_version=38');
    old.close();
    const migrated = openDatabase(path);
    try {
      expect(migrated.prepare("SELECT name FROM pragma_table_info('runs') WHERE name='context_config_json'").get()).toBeUndefined();
      const result = migrated.prepare('SELECT metrics_json FROM runs ORDER BY seq').all().map(row => JSON.parse(String(row.metrics_json)));
      expect(result).toEqual([{main:{...main,legacyMaxInputTokens:7000},summaries:{}},{main:null,summaries:{}}]);
    } finally { migrated.close(); }
  });

  it.each(Array.from({ length: 35 }, (_, index) => index + 1))('rejects previous V%s databases without modifying their data', version => {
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
    db.prepare("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES('w','0.7','{}','World','[]','[]','{}',1,1)").run();
    db.exec("INSERT INTO tags(id,type,name) VALUES(1,'world','adventure'); INSERT INTO world_tags VALUES('w',1,0)");
    db.prepare("INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at) VALUES('s','w',?,'traveler','{}',1,1)").run(
      JSON.stringify({ narrative_preset_id: 'p', api_model_config_id: 'm', reply_assist_goal: '', font_size: 16 }));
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
