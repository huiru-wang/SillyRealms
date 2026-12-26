export const schema=`CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('builtin','github','local')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1) AND (source!='builtin' OR enabled=1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1) AND (deleted=0 OR (enabled=0 AND source!='builtin'))),
  metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata) AND json_type(metadata)='object')
);
CREATE TABLE plugin_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL, scope TEXT NOT NULL CHECK(length(scope)>0),
  scope_id TEXT NOT NULL, key TEXT NOT NULL CHECK(length(key)>0),
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(plugin_id,scope,scope_id,key)
);
CREATE INDEX idx_plugin_data_list ON plugin_data(plugin_id,scope,scope_id,sort,id);
`;

import type {PluginSource} from '@sillyrealms/contracts/plugin';
import type {Storage} from '../../infra/sqlite/connection.js';
import {origin,checked,matchesRepository,type Checked} from './github.js';
import type {Metadata} from './update.js';

function metadata(id:string,raw:string):Metadata|undefined{
  const value=JSON.parse(raw);
  const github=origin.safeParse(value);
  if(!github.success||!matchesRepository(id,github.data.repository))return;
  const cache=checked.safeParse(value.update);
  return {...github.data,...cache.success&&{update:cache.data}};
}
export function installed(db:Storage){
  function list(){
    return db.prepare('SELECT id,version,source,enabled,metadata FROM plugins WHERE deleted=0 ORDER BY id').all().map(r=>({
      id:String(r.id),version:String(r.version),source:r.source as PluginSource,enabled:r.enabled===1,
      install:{github:r.source==='github'?metadata(String(r.id),String(r.metadata)):undefined},
    }));
  }
  function exists(id:string){
    return !!db.prepare('SELECT 1 FROM plugins WHERE id=?').get(id);
  }
  function put(id:string,version:string,source:PluginSource,enabled:boolean,github?:Metadata){
    if((source==='github')!==!!github)throw Error('PLUGIN_ORIGIN_CONFLICT');
    if(github&&!matchesRepository(id,github.repository))throw Error('GITHUB_PLUGIN_ID_MISMATCH');
    db.prepare(`INSERT INTO plugins(id,version,source,enabled,metadata) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET version=excluded.version,source=excluded.source,enabled=excluded.enabled,
      metadata=excluded.metadata,deleted=0`).run(id,version,source,Number(enabled),JSON.stringify(github??{}));
  }
  function enable(id:string,enabled:boolean){
    db.prepare('UPDATE plugins SET enabled=? WHERE id=? AND deleted=0').run(Number(enabled),id);
  }
  function cache(id:string,update:Checked){
    db.prepare("UPDATE plugins SET metadata=json_set(metadata,'$.update',json(?)) WHERE id=? AND deleted=0 AND source='github'").run(JSON.stringify(update),id);
  }
  function remove(id:string){
    const result=db.prepare(`UPDATE plugins SET enabled=0,deleted=1,metadata=json_remove(metadata,'$.update')
      WHERE id=? AND deleted=0 AND source!='builtin'`).run(id);
    if(result.changes!==1)throw Error('PLUGIN_UNINSTALL_CONFLICT');
  }
  return {list,exists,put,enable,cache,remove};
}
