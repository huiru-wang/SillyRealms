import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DATABASE_APPLICATION_ID, DATABASE_VERSION, encodeJson, openDatabase, schemaV30, schemaV31, schemaV32 } from './connection.js';
import { PLUGIN_TABLES, SCHEMA_SQL as v27 } from './schema-v27.js';
import { SCHEMA_SQL as v26 } from './schema-v26.js';
import { SCHEMA_SQL as v25 } from './schema-v25.js';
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
    expect(tables.map(row => row.name)).toEqual(['api_model_configs', 'app_settings', 'entries', 'plugin_hook_audit', 'plugin_kv', 'plugin_run_data', 'plugins', 'presets', 'runs', 'sessions', 'world_tag_order', 'world_tags', 'worlds']);
    expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    expect(db.prepare('PRAGMA application_id').get()?.application_id).toBe(DATABASE_APPLICATION_ID);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger'").all()).toEqual([]);
    expect(db.prepare('SELECT * FROM app_settings').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM presets').all()).toEqual([]);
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

  it.each(Array.from({ length: 24 }, (_, index) => index + 1))('rejects previous V%s databases without modifying their data', version => {
    const path = file();
    const previous = openDatabase(path);
    previous.prepare('INSERT INTO app_settings(id,created_at,updated_at) VALUES(1,123,456)').run();
    previous.exec('PRAGMA user_version=' + version);
    previous.close();
    const bytes = readFileSync(path);
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_INCOMPATIBLE');
    expect(readFileSync(path)).toEqual(bytes);
    const untouched = new DatabaseSync(path, { readOnly: true });
    try {
      expect(untouched.prepare('PRAGMA user_version').get()?.user_version).toBe(version);
      expect(untouched.prepare('SELECT updated_at FROM app_settings').get()?.updated_at).toBe(456);
    } finally { untouched.close(); }
  });

  it('adds workspace tag ordering to v32 while preserving per-world tag order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-v32-'));
    directories.push(dir);
    const path = join(dir, 'workspace.sqlite');
    const old = new DatabaseSync(path);
    old.exec(schemaV32);
    old.exec(`PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=32;
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
      VALUES('w','0.5','{}','World','[]','[]','{}',1,1);
      INSERT INTO world_tags VALUES('w','b',0),('w','a',1);`);
    old.close();
    const migrated = openDatabase(path);
    try {
      expect(migrated.prepare('SELECT name FROM world_tags ORDER BY sort_order').all()).toEqual([{name:'b'},{name:'a'}]);
      migrated.exec("INSERT INTO world_tag_order VALUES('a',0),('b',1)");
    } finally { migrated.close(); }
    const reopened = openDatabase(path);
    try {
      expect(reopened.prepare('SELECT name FROM world_tag_order ORDER BY position').all()).toEqual([{name:'a'},{name:'b'}]);
    } finally { reopened.close(); }
  });

  it('upgrades v31 without changing local world IDs and retains the remote identity only for online updates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-v31-'));
    directories.push(dir);
    const path = join(dir, 'workspace.sqlite');
    const old = new DatabaseSync(path);
    old.exec(schemaV31);
    old.exec('PRAGMA application_id='+DATABASE_APPLICATION_ID+'; PRAGMA user_version=31');
    const insert = old.prepare("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES(?,'0.5',?,'Local','[]','[]','{}',1,1)");
    for (const id of ['online','offline']) insert.run(id, JSON.stringify({package_id:'old-id',...(id==='online'?{update_url:'https://example.org/index'}:{})}));
    old.close();
    const migrated = openDatabase(path);
    try {
      expect(migrated.prepare("SELECT id,update_source_id,json_type(publication_json,'$.package_id') AS old FROM worlds ORDER BY id").all())
        .toEqual([{id:'offline',update_source_id:null,old:null},{id:'online',update_source_id:'old-id',old:null}]);
    } finally { migrated.close(); }
  });

  it('rebuilds only the two plugin runtime tables once when opening v30', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-v30-'));
    directories.push(dir);
    const path = join(dir, 'workspace.sqlite');
    const old = new DatabaseSync(path);
    old.exec(schemaV30);
    old.exec(`PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=30;
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
        VALUES('w','0.5','{}','World','[]','[]','{}',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','P','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
        VALUES('s','w','{"narrative_preset_id":"p"}','u','{}',1,1);
      INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at,finished_at) VALUES('r','s','a','completed',1,2);
      INSERT INTO plugins(id,version,enabled) VALUES('acme/test','1',0);
      INSERT INTO plugin_kv VALUES('acme/test','units','"cm"',1,1);
      INSERT INTO plugin_run_data VALUES('r','acme/test',1,'null',1);
      INSERT INTO plugin_hook_audit VALUES('i','a','s','r','acme/test','run:afterGenerate','accepted',NULL,NULL,1);`);
    old.close();
    const next = openDatabase(path);
    try {
      expect(next.prepare('SELECT * FROM plugin_run_data').all()).toEqual([]);
      expect(next.prepare('SELECT * FROM plugin_hook_audit').all()).toEqual([]);
      expect(next.prepare("SELECT enabled FROM plugins WHERE id='acme/test'").get()?.enabled).toBe(0);
      expect(next.prepare("SELECT value_json FROM plugin_kv WHERE key='units'").get()?.value_json).toBe('"cm"');
      const insert = next.prepare("INSERT INTO plugin_run_data(session_id,run_id,plugin_id,data_version,data_json,created_at) VALUES(?,'r','acme/test',1,'null',2)");
      expect(() => insert.run('other')).toThrow(/FOREIGN KEY/);
      insert.run('s');
      next.exec("INSERT INTO plugin_hook_audit VALUES('new','a','s','r','acme/test','output.afterGenerate','accepted',NULL,NULL,2)");
    } finally { next.close(); }
    const reopened = openDatabase(path);
    try {
      expect(reopened.prepare('SELECT session_id FROM plugin_run_data').get()?.session_id).toBe('s');
      expect(reopened.prepare('SELECT hook FROM plugin_hook_audit').get()?.hook).toBe('output.afterGenerate');
      expect(reopened.prepare("EXPLAIN QUERY PLAN SELECT data_json FROM plugin_run_data WHERE session_id='s' AND plugin_id='acme/test'").get()?.detail).toContain('idx_plugin_run_data_session_plugin');
      reopened.exec("DELETE FROM runs WHERE id='r'");
      expect(reopened.prepare('SELECT * FROM plugin_run_data').all()).toEqual([]);
    } finally { reopened.close(); }
  });

  it('preserves edited legacy plugin prompts as disabled custom nodes once, including ID collisions', () => {
    const dir = mkdtempSync(join(tmpdir(),'sr-v27-'));
    directories.push(dir);
    const path = join(dir,'db.sqlite');
    const old = new DatabaseSync(path);
    old.exec(v27);
    old.exec('PRAGMA application_id='+DATABASE_APPLICATION_ID);
    const plugin = {id:'plugin:demo/tools/action',name:'Edited',role:'assistant',prompt:'An authored prompt',kind:'plugin',enabled:true};
    const custom = {...plugin, id:'custom-retired-on-'+plugin.id,kind:'custom'};
    const insert = old.prepare('INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES(?,?,?,?,1,1)');
    for (const type of ['narrative','reply_assist']) insert.run(type,type,type,JSON.stringify({nodes:[custom,plugin]}));
    old.exec('PRAGMA user_version=27');
    old.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const migrated = openDatabase(path);
      try {
        for (const row of migrated.prepare('SELECT config_json,revision FROM presets').all()) {
          expect(JSON.parse(String(row.config_json)).nodes).toEqual([
            custom, {...plugin, id:custom.id+'-2', kind:'custom', enabled:false},
          ]);
          expect(row.revision).toBe(2);
        }
      } finally { migrated.close(); }
    }
  });

  it('removes v28 world dependency lists and preserves world content', () => {
    const dir = mkdtempSync(join(tmpdir(),'sr-v28-'));
    directories.push(dir);
    const path = join(dir,'db.sqlite');
    const old = new DatabaseSync(path);
    old.exec(v27);
    old.exec('PRAGMA application_id='+DATABASE_APPLICATION_ID+'; PRAGMA user_version=28');
    old.prepare(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,required_plugins_json,created_at,updated_at)
      VALUES('w','0.5','{}','World','[]','[]','{}','["acme/panel"]',1,1)`).run();
    old.close();
    const current = openDatabase(path);
    try {
      expect(current.prepare("SELECT name FROM worlds WHERE id='w'").get()?.name).toBe('World');
      expect(current.prepare('PRAGMA table_info(worlds)').all().map(column=>column.name)).not.toContain('required_plugins_json');
    } finally { current.close(); }
  });

  it('migrates a populated v29 world and keeps its session when UI declarations change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-v29-'));
    directories.push(dir);
    const path = join(dir, 'workspace.sqlite');
    const old = new DatabaseSync(path);
    old.exec(v26 + PLUGIN_TABLES);
    old.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID + '; PRAGMA user_version=29');
    old.exec(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,stage_component,created_at,updated_at)
      VALUES('w','0.5','{}','World','[]','[]','{}','LegacyStage',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','Preset','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
      VALUES('s','w','{"narrative_preset_id":"p"}','player','{}',1,1)`);
    old.close();
    const migrated = openDatabase(path);
    const extension = JSON.stringify([{id:'ledger',slot:'sidebar',component:'Ledger'}]);
    try {
      expect(migrated.prepare('SELECT spec_version,stage_component,stage_extensions_json FROM worlds').get())
        .toEqual({spec_version:'0.5',stage_component:'LegacyStage',stage_extensions_json:null});
      migrated.prepare("UPDATE worlds SET spec_version='0.6',stage_extensions_json=? WHERE id='w'").run(extension);
    } finally { migrated.close(); }
    const reopened = openDatabase(path);
    try {
      expect(reopened.prepare('SELECT stage_extensions_json FROM worlds JOIN sessions ON worlds.id=sessions.world_id').get())
        .toEqual({stage_extensions_json:extension});
      expect(reopened.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { reopened.close(); }
  });

  it('upgrades an exact v26 workspace atomically and preserves existing settings', () => {
    const dir=mkdtempSync(join(tmpdir(),'sr-v26-'));
    directories.push(dir);
    const path=join(dir,'workspace.sqlite');
    const old=new DatabaseSync(path);
    old.exec(v26);
    old.exec('PRAGMA application_id='+DATABASE_APPLICATION_ID+'; PRAGMA user_version=26');
    old.exec('INSERT INTO app_settings(id,created_at,updated_at) VALUES(1,123,123)');
    old.close();
    const current=openDatabase(path);
    try {
      expect(current.prepare('SELECT updated_at FROM app_settings').get()?.updated_at).toBe(123);
      expect(current.prepare('SELECT count(*) AS n FROM plugin_run_data').get()?.n).toBe(0);
      expect(current.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    } finally {current.close();}
  });

  it('upgrades an exact v25 workspace once and preserves authored content, state and context receipts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sr-v25-'));
    directories.push(dir);
    const path = join(dir, 'database.sqlite');
    const old = new DatabaseSync(path);
    old.exec(v25);
    old.exec('PRAGMA application_id=' + DATABASE_APPLICATION_ID + '; PRAGMA user_version=25');
    const nodes = [{ id: 'stateUpdate', kind: 'postprocess' }, { id: 'vn', kind: 'custom', prompt: 'author' }];
    old.prepare("INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','p',?,1,1)")
      .run(JSON.stringify({ nodes }));
    old.exec(`INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
      VALUES('w','0.5','{}','W','[]','[]','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at)
      VALUES('s','w','{"narrative_preset_id":"p","action_suggestions":true,"font_size":18}','player','{}',1,1);
      INSERT INTO runs(id,session_id,assistant_entry_id,status,state,capabilities_json,context_checkpoint_json,created_at,finished_at)
      VALUES('r','s','a','completed','[{"id":"coins","value":7}]','{"vn":{"rawXml":"old"}}','{"firstRunId":"r","summaryEntryId":null}',1,1);
      INSERT INTO entries(id,session_id,run_id,seq,type,role,timestamp,payload,created_at,updated_at,status)
      VALUES('a','s','r',1,'message','assistant',1,'{"message":{"content":"<vn>author text</vn>"}}',1,1,'complete');`);
    old.close();
    for (let i = 0; i < 2; i++) {
      const current = openDatabase(path);
      try {
        expect(current.prepare('PRAGMA table_info(runs)').all().map(c => c.name)).not.toContain('capabilities_json');
        expect(current.prepare('SELECT config_json,revision FROM presets').get()).toEqual({ config_json: JSON.stringify({ nodes: nodes.slice(1) }), revision: 2 });
        expect(current.prepare('SELECT runtime_config FROM sessions').get()?.runtime_config).toBe('{"narrative_preset_id":"p","font_size":18}');
        expect(current.prepare('SELECT state,context_checkpoint_json FROM runs').get()).toEqual({
          state: '[{"id":"coins","value":7}]', context_checkpoint_json: '{"firstRunId":"r","summaryEntryId":null}',
        });
        expect(current.prepare('SELECT payload FROM entries').get()?.payload).toContain('<vn>author text</vn>');
      } finally { current.close(); }
    }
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
    first.exec('DROP INDEX idx_world_tags_name');
    first.close();
    expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_SCHEMA_MISMATCH');
    const untouched = new DatabaseSync(path, { readOnly: true });
    try { expect(untouched.prepare("SELECT name FROM sqlite_schema WHERE name='idx_world_tags_name'").get()).toBeUndefined(); }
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
    db.prepare("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES('w','0.5','{}','World','[]','[]','{}',1,1)").run();
    db.prepare("INSERT INTO world_tags VALUES('w','adventure',0)").run();
    db.prepare("INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at) VALUES('s','w',?,'traveler','{}',1,1)").run(
      JSON.stringify({ narrative_preset_id: 'p', api_model_config_id: 'm', reply_assist_preset_id: null, reply_assist_goal: '', font_size: 16 }));
    expect(() => db.prepare("DELETE FROM worlds WHERE id='w'").run()).toThrow();
    expect(() => db.prepare("DELETE FROM presets WHERE id='p'").run()).toThrow();
    const insert = db.prepare("INSERT INTO entries(id,session_id,run_id,seq,type,role,timestamp,payload,created_at,updated_at,status) VALUES(?,?,?,?,?,?,?,?,?,?,'complete')");
    expect(() => insert.run('e', 'missing', 'run', 1, 'message', 'user', 1, '{}', 1, 1)).toThrow();
    expect(() => insert.run('e', 's', 'run', 1, 'message', null, 1, '{}', 1, 1)).toThrow();
    expect(() => insert.run('e', 's', 'run', 1, 'compaction', 'assistant', 1, '{}', 1, 1)).toThrow();
    insert.run('e', 's', 'run', 1, 'message', 'assistant', 1, '{}', 1, 1);
    expect(() => insert.run('e2', 's', 'run', 1, 'compaction', null, 1, '{}', 1, 1)).toThrow();
    expect(db.prepare('PRAGMA table_info(entries)').all().map(column => column.name)).not.toContain('state');
    db.prepare("INSERT INTO runs(id,session_id,assistant_entry_id,status,created_at) VALUES('r','s','a','running',1)").run();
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
