import type {Storage} from '../../infra/sqlite/connection.js';
import type {Summary,NodeInfo,TraceStart} from '@sillyrealms/contracts/trace';

export function store(db:Storage){
  db.exec(`
    CREATE TABLE trace_executions(
      ordinal INTEGER UNIQUE NOT NULL, execution_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL,
      source_id TEXT NOT NULL, changed INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL, summary TEXT NOT NULL, supported TEXT NOT NULL
    );
    CREATE INDEX trace_changes ON trace_executions(session_id,changed);
    CREATE INDEX trace_time ON trace_executions(session_id,started_at DESC,ordinal DESC);
    CREATE INDEX trace_source ON trace_executions(session_id,source_id,started_at DESC,ordinal DESC);
    CREATE TABLE trace_nodes(
      execution_id TEXT NOT NULL REFERENCES trace_executions(execution_id), node_id TEXT PRIMARY KEY,
      parent_id TEXT, seq INTEGER NOT NULL, hook TEXT, info TEXT NOT NULL
    );
    CREATE INDEX trace_order ON trace_nodes(execution_id,parent_id,seq);
    CREATE INDEX trace_hooks ON trace_nodes(execution_id,hook) WHERE hook IS NOT NULL;
    CREATE TABLE trace_payloads(
      node_id TEXT NOT NULL REFERENCES trace_nodes(node_id), part TEXT NOT NULL, chunks INTEGER NOT NULL,
      PRIMARY KEY(node_id,part)
    );
    CREATE TABLE trace_payload_chunks(
      node_id TEXT NOT NULL, part TEXT NOT NULL, position INTEGER NOT NULL, content TEXT NOT NULL,
      PRIMARY KEY(node_id,part,position), FOREIGN KEY(node_id,part) REFERENCES trace_payloads(node_id,part)
    ) WITHOUT ROWID;
  `);
  let ordinal=0,change=0;
  const insert=db.prepare('INSERT INTO trace_executions(ordinal,execution_id,session_id,source_id,started_at,summary,supported) VALUES(?,?,?,?,?,?,?)');
  const update=db.prepare('UPDATE trace_executions SET summary=?,changed=? WHERE execution_id=?');
  const node=db.prepare(`INSERT INTO trace_nodes VALUES(?,?,?,?,?,?) ON CONFLICT(node_id) DO UPDATE SET info=excluded.info`);
  const parts=db.prepare(`INSERT INTO trace_payloads VALUES(?,?,1) ON CONFLICT(node_id,part) DO UPDATE SET chunks=chunks+1 RETURNING chunks`);
  const chunk=db.prepare('INSERT INTO trace_payload_chunks VALUES(?,?,?,?)');
  return {
    insert(start:TraceStart,summary:Summary){
      insert.run(++ordinal,start.executionId,start.sessionId,start.source.id,summary.startedAt,JSON.stringify(summary),JSON.stringify(start.supported));
    },
    update(summary:Summary){update.run(JSON.stringify(summary),++change,summary.executionId);},
    node(id:string,n:NodeInfo){
      node.run(id,n.nodeId,n.parentId,n.seq,n.kind==='hook'?n.meta.name??null:null,JSON.stringify(n));
    },
    payload(nodeId:string,part:string,text:string){
      for(let i=0;i<text.length;){
        let end=Math.min(i+32768,text.length);
        if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]!))end--;
        const row=parts.get(nodeId,part)!;
        chunk.run(nodeId,part,Number(row.chunks)-1,text.slice(i,end));
        i=end;
      }
    },
  };
}
export type Store=ReturnType<typeof store>;
