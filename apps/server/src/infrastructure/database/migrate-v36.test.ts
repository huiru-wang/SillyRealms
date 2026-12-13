import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { V42_SCHEMA_SQL } from './migrate-v42.js';
import { DATABASE_APPLICATION_ID, DATABASE_VERSION, openDatabase } from './connection.js';
import { V36_ENTRIES_SQL, V36_PAGE_INDEX_SQL, V36_RUNS_SQL } from './migrate-v36.js';
import { V41_PLUGIN_RUN_DATA_SQL } from './migrate-v41.js';
import { V40_TAGS_SQL } from './migrate-v40.js';
import { V39_WORLDS_SQL, V39_WORLD_MODEL_INDEX_SQL } from './migrate-v39.js';
import { ENTRIES_SQL, RUNS_SQL, PLUGIN_RUN_DATA_SQL, TAGS_SQL, WORLDS_SQL } from './schema.js';

let root: string, path: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sr-v36-migration-'));
  path = join(root, 'database.sqlite');
  const old = new DatabaseSync(path);
  try {
    const indexes = V36_PAGE_INDEX_SQL + "; CREATE UNIQUE INDEX idx_runs_session_active ON runs(session_id) WHERE status IN ('running','stopping');" +
      ' CREATE UNIQUE INDEX idx_runs_session_id ON runs(session_id, id);';
    old.exec(V42_SCHEMA_SQL.replace(PLUGIN_RUN_DATA_SQL, V41_PLUGIN_RUN_DATA_SQL).replace(TAGS_SQL, V40_TAGS_SQL).replace(WORLDS_SQL, V39_WORLDS_SQL).replace(RUNS_SQL, V36_RUNS_SQL + ';' + indexes).replace(ENTRIES_SQL, V36_ENTRIES_SQL + ';'));
    old.exec(V39_WORLD_MODEL_INDEX_SQL);
    old.exec(`PRAGMA foreign_keys=ON; PRAGMA application_id=${DATABASE_APPLICATION_ID}; PRAGMA user_version=36;
      INSERT INTO worlds(id,spec_version,publication_json,name,characters_json,openings_json,state,created_at,updated_at)
        VALUES('w','0.7','{}','Inn','[]','[]','{}',1,1);
      INSERT INTO presets(id,type,name,config_json,created_at,updated_at) VALUES('p','narrative','P','{}',1,1);
      INSERT INTO sessions(id,world_id,runtime_config,user_character_id,tip_entry_id,state,created_at,updated_at)
        VALUES('s','w','{"narrative_preset_id":"p"}','keeper','question','{}',1,1);
      INSERT INTO runs(page_key,id,session_id,assistant_entry_id,status,state,context_checkpoint_json,created_at,finished_at)
        VALUES(4,'r1','s','answer','completed','[]','{"summaryEntryId":"recap","firstRunId":"r1"}',1,2);
      INSERT INTO runs(page_key,id,session_id,assistant_entry_id,status,created_at) VALUES(7,'r2','s','reserved','running',4);
      INSERT INTO entries(id,session_id,parent_id,run_id,seq,type,role,timestamp,payload,status,created_at,updated_at) VALUES
        ('answer','s',NULL,'r1',1,'message','assistant',1,'{"message":{"role":"assistant","content":"入座","timestamp":1}}','complete',1,1),
        ('recap','s','answer','r1',2,'compaction',NULL,2,'{"summary":"客人来了"}',NULL,2,2),
        ('question','s','recap','r2',3,'message','user',4,'{"message":{"role":"user","content":"点菜","timestamp":4}}','complete',4,4);
      INSERT INTO plugin_run_data VALUES('s','r1','ledger',1,'{"balance":42}',2);
      INSERT INTO runs(page_key,id,session_id,assistant_entry_id,status,created_at,finished_at)
        VALUES(99,'removed','s','removed-answer','completed',1,1);
      DELETE FROM runs WHERE id='removed';`);
  } finally { old.close(); }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('preserves entries, checkpoints, plugin rows and the highest allocated Run sequence', () => {
  const old = new DatabaseSync(path, { readOnly: true });
  const entries = old.prepare('SELECT * FROM entries ORDER BY seq').all();
  const plugins = old.prepare('SELECT session_id,run_id,plugin_id,data_json,created_at FROM plugin_run_data').all();
  const runs = old.prepare('SELECT * FROM runs ORDER BY page_key').all().map(row => {
    const run = { ...row, seq: row.page_key };
    for (const key of ['page_key', 'assistant_entry_id', 'context_config_json']) Reflect.deleteProperty(run, key);
    return run;
  });
  old.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(DATABASE_VERSION);
    expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM runs ORDER BY seq').all()).toEqual(runs);
    expect(db.prepare('SELECT * FROM entries ORDER BY seq').all()).toEqual(entries);
    expect(db.prepare('SELECT * FROM plugin_run_data').all()).toEqual(plugins.map(row => ({...row, id:1, revision:1})));
    expect(db.prepare('SELECT tip_entry_id FROM sessions').get()?.tip_entry_id).toBe('question');
    expect(db.prepare("INSERT INTO runs(id,session_id,status,created_at,finished_at) VALUES('next','s','completed',5,5)").run().lastInsertRowid).toBe(100);
  } finally { db.close(); }
  openDatabase(path).close();
});

it('rolls back the entire v36 upgrade if a new foreign key would be invalid', () => {
  const old = new DatabaseSync(path);
  old.exec("UPDATE entries SET run_id='missing' WHERE id='question'");
  old.close();
  expect(() => openDatabase(path)).toThrow('SERVER_DATABASE_FOREIGN_KEY_MISMATCH');
  const unchanged = new DatabaseSync(path, { readOnly: true });
  try {
    expect(unchanged.prepare('PRAGMA user_version').get()?.user_version).toBe(36);
    expect(unchanged.prepare("SELECT assistant_entry_id FROM runs WHERE page_key=7").get()?.assistant_entry_id).toBe('reserved');
    expect(unchanged.prepare("SELECT data_json FROM plugin_run_data").get()?.data_json).toBe('{"balance":42}');
    expect(unchanged.prepare("SELECT run_id FROM entries WHERE id='question'").get()?.run_id).toBe('missing');
  } finally { unchanged.close(); }
});
