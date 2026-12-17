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
  }

  it('initializes the workspace tables without inserting business data', () => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    expect(tables.map(row => row.name)).toEqual(['agent_definitions','api_model_configs', 'app_settings', 'entries', 'plugin_data', 'plugins', 'run_data', 'runs', 'sessions', 'tags', 'threads', 'world_tags', 'worlds']);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).toMatch(/spec_version\s+TEXT NOT NULL,/);
    expect(db.prepare("SELECT sql FROM sqlite_schema WHERE name='worlds'").get()?.sql).not.toMatch(/CHECK\s*\([^;]*?\bspec_version\b/i);
    expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    expect(db.prepare('PRAGMA application_id').get()?.application_id).toBe(DATABASE_APPLICATION_ID);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger'").all()).toEqual([]);
    expect(db.prepare('SELECT * FROM app_settings').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM plugin_data').all()).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_list(plugin_data)').all()).toEqual([]);
  });

  it('stores one nullable UI object, rejecting invalid JSON and non-objects', () => {
    const columns = db.prepare('PRAGMA table_xinfo(worlds)').all();
    expect(columns.map(column => column.name)).toEqual([
      'id', 'spec_version', 'publication_json', 'revision', 'name', 'presentation_json', 'cover',
      'characters_json', 'openings_json', 'lorebook_json', 'state_definition_json', 'ui_json',
      'resources_json', 'update_source_id', 'extensions_json', 'state', 'created_at', 'updated_at',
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
    first.prepare('INSERT INTO app_settings(id,default_api_model_config_id,created_at,updated_at) VALUES(1,NULL,123,123)').run();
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

  it('rehearses an explicit v49 cutover in an isolated workspace without replacing distributions',()=>{
    const root=mkdtempSync(join(tmpdir(),'sr-cutover-'));
    directories.push(root);
    const path=join(root,'database.sqlite');
    const old=new DatabaseSync(path);
    old.exec('PRAGMA application_id='+DATABASE_APPLICATION_ID+'; PRAGMA user_version=49; CREATE TABLE runs(id TEXT)');
    old.close();
    mkdirSync(join(root,'initial'));
    writeFileSync(join(root,'initial','keep'),'distribution');
    const files=[path,path+'-wal',path+'-shm'];
    for(const sidecar of files.slice(1))writeFileSync(sidecar,'old');
    expect(()=>openDatabase(path,root)).toThrow('SERVER_DATABASE_INCOMPATIBLE');
    for(const file of files)rmSync(file);
    const fresh=openDatabase(path,root);
    try {
      expect(fresh.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(fresh.prepare('PRAGMA user_version').get()?.user_version).toBe(50);
      expect(fresh.prepare('SELECT * FROM sessions').all()).toEqual([]);
      expect(readFileSync(join(root,'initial','keep'),'utf8')).toBe('distribution');
    } finally {fresh.close();}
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

  it.each(['DROP TABLE runs','DROP INDEX idx_runs_thread_page'])('rejects damaged current storage after %s', removal => {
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
    db.prepare('INSERT INTO app_settings(id,default_api_model_config_id,created_at,updated_at) VALUES(1,NULL,1,1)').run();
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
    db.prepare("INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at) VALUES('w','0.8','{}','World','[]','[]','{}',1,1)").run();
    db.exec("INSERT INTO tags(id,type,name) VALUES(1,'world','adventure'); INSERT INTO world_tags VALUES('w',1,0)");
    db.prepare("INSERT INTO sessions(id,world_id,runtime_config,user_character_id,state,created_at,updated_at) VALUES('s','w',?,'traveler','{}',1,1)").run(
      JSON.stringify({ agent_id: 'p', api_model_config_id: 'm', thinking_level: null, font_size: 16 }));
    db.exec("INSERT INTO threads(session_id,id,usage,created_at,updated_at) VALUES('s','s','{}',1,1)");
    expect(() => db.prepare("DELETE FROM worlds WHERE id='w'").run()).toThrow();
    db.exec("INSERT INTO runs(id,session_id,thread_id,agent_id,status,created_at,finished_at) VALUES('run','s','s','p','completed',1,1)");
    const insert = db.prepare("INSERT INTO entries(id,session_id,thread_id,run_id,seq,type,role,timestamp,payload,created_at,updated_at,status) VALUES(?,'s',?,?,?,?,?,?,?,?,?,'complete')");
    const user = JSON.stringify({message:{role:'user',timestamp:1,content:'hi'}});
    const assistant = JSON.stringify({message:{role:'assistant',timestamp:1,content:[{type:'toolCall',id:'a',name:'read_materials',arguments:{}}]}});
    expect(() => insert.run('e','missing','run',1,'message','user',1,user,1,1)).toThrow(/FOREIGN KEY/);
    expect(() => insert.run('e','s','run',1,'message',null,1,user,1,1)).toThrow();
    expect(() => insert.run('e','s','run',1,'compaction','assistant',1,assistant,1,1)).toThrow();
    expect(() => insert.run('e','s','run',1,'model_message','assistant',1,assistant,1,1)).toThrow();
    expect(() => insert.run('e','s','run',1,'message','assistant',1,user,1,1)).toThrow();
    expect(() => insert.run('e','s','run',1,'message','assistant',1,'{}',1,1)).toThrow();
    insert.run('e','s','run',1,'message','assistant',1,assistant,1,1);
    insert.run('user','s','run',2,'message','user',1,user,1,1);
    expect(() => insert.run('duplicate','s','run',3,'message','user',1,user,1,1)).toThrow(/UNIQUE/);
    const internal = db.prepare("INSERT INTO entries(id,session_id,thread_id,run_id,seq,type,role,timestamp,payload,ext_data,created_at,updated_at) VALUES(?,'s','s','run',?,?,?,1,?,?,1,1)");
    const material = JSON.stringify({text:'Tower',details:[{kind:'lorebook',id:'tower'}]});
    for (const details of [[],[{}],[{kind:'character',id:'  '}],[{kind:'user',id:'tower'}]]) {
      expect(() => internal.run('m',3,'material',null,JSON.stringify({text:'Tower',details}),'{}')).toThrow();
    }
    expect(() => internal.run('m',3,'material','lorebook',material,'{}')).toThrow();
    internal.run('m',3,'material',null,material,'{}');
    const result = JSON.stringify({message:{role:'toolResult',toolCallId:'a',toolName:'read_materials',timestamp:1,content:[],isError:false}});
    const meta = (assistantEntryId: string) => JSON.stringify({tool:{assistantEntryId,order:0,status:'success'}});
    for (const invalid of ['{}',meta(' ')]) expect(() => internal.run('t',4,'message','toolResult',result,invalid)).toThrow();
    internal.run('t',4,'message','toolResult',result,meta('e'));
    expect(() => internal.run('dup',5,'message','toolResult',result,meta('e'))).toThrow(/idx_entries_tool_result/);
    insert.run('e3','s','run',5,'message','assistant',1,assistant,1,1);
    internal.run('t2',6,'message','toolResult',result,meta('e3'));
    internal.run('c',7,'compaction',null,'{"summary":"s"}','{}');
    const columns = db.prepare('PRAGMA table_xinfo(entries)').all();
    expect(columns).toHaveLength(14);
    expect(columns.map(column=>column.name)).not.toContain('material_id');
    expect(db.prepare('PRAGMA index_list(entries)').all().filter(row=>row.origin==='c').map(row=>row.name).sort())
      .toEqual(['idx_entries_compaction','idx_entries_parent','idx_entries_role','idx_entries_run','idx_entries_run_user','idx_entries_tool_result']);
    expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA table_xinfo(sessions)').all().map(c=>c.name)).not.toContain('reply_preset_ref');
    expect(() => insert.run('e2', 's', 'run', 1, 'compaction', null, 1, '{}', 1, 1)).toThrow();
    expect(db.prepare('PRAGMA table_info(entries)').all().map(column => column.name)).not.toContain('state');
    db.prepare("INSERT INTO runs(id,session_id,thread_id,agent_id,status,created_at) VALUES('r','s','s','p','running',1)").run();
    expect(() => db.prepare("UPDATE runs SET state='{}' WHERE id='r'").run()).toThrow();
    expect(db.prepare('PRAGMA table_info(runs)').all().map(c=>c.name)).not.toContain('state');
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
