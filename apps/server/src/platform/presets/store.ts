import type {Storage} from '../../infra/sqlite/connection.js';
import type {Preset} from './definition.js';

export const schema = `CREATE TABLE agent_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  source TEXT NOT NULL CHECK (length(source)>0),
  document TEXT NOT NULL CHECK (json_valid(document)
    AND json_type(document) = 'object' AND json_type(document, '$.id') IS NULL),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_definitions_page ON agent_definitions(updated_at DESC, id DESC);`;

type Saved={id:string;source:string;document:string;revision:number;updated_at:number};
export type Position={id:string;updatedAt:number};
function document({version,name,instructions,plugins,context}:Preset) {
  return JSON.stringify({version,name,instructions,plugins,context});
}
export function store(db:Storage) {
  const read=db.prepare('SELECT id,source,document,revision,updated_at FROM agent_definitions WHERE id=?');
  const exists=db.prepare('SELECT 1 FROM agent_definitions WHERE id=?');
  const projection=`SELECT id,source,updated_at AS updatedAt,json_extract(document,'$.name') AS name,
    json_extract(document,'$.plugins') AS plugins
    FROM agent_definitions`;
  const insert='INSERT INTO agent_definitions(id,source,document,created_at,updated_at) VALUES (?,?,?,?,?)';
  return {
    get:(id:string)=>read.get(id) as Saved|undefined,
    has:(id:string)=>!!exists.get(id),
    list:(limit:number,after?:Position,id?:string)=>{
      const rows=db.prepare(projection+(id?' WHERE id=?':after?' WHERE (updated_at,id)<(?,?)':'')+' ORDER BY updated_at DESC,id DESC LIMIT ?')
        .all(...(id?[id]:after?[after.updatedAt,after.id]:[]),limit);
      return rows.map(row=>({id:String(row.id),source:String(row.source),name:String(row.name),updatedAt:Number(row.updatedAt),
        plugins:JSON.parse(String(row.plugins)) as Preset['plugins']}));
    },
    insert(def:Preset,source:string) {
      const now=Date.now();
      db.prepare(insert).run(def.id,source,document(def),now,now);
    },
    install(def:Preset,source:string){
      const now=Date.now();
      db.prepare(insert+` ON CONFLICT(id) DO UPDATE SET document=excluded.document,source=excluded.source,
        updated_at=excluded.updated_at,revision=agent_definitions.revision+1`).run(def.id,source,document(def),now,now);
    },
    change(id:string,revision:number,def?:Preset) {
      const result=def?db.prepare('UPDATE agent_definitions SET document=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
        .run(document(def),Date.now(),id,revision):db.prepare('DELETE FROM agent_definitions WHERE id=? AND revision=?').run(id,revision);
      if(result.changes!==1) throw Error('REVISION_CONFLICT');
    },
  };
}
