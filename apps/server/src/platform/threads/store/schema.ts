export const schema = `CREATE TABLE threads (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (length(id)>0 AND id=trim(id)),
  usage TEXT NOT NULL CHECK (json_valid(usage) AND json_type(usage)='object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id,id)
);
CREATE INDEX threads_page ON threads(session_id,created_at DESC,id DESC);

CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','stopping','completed','stopped')),
  stop_reason TEXT,
  usage TEXT NOT NULL CHECK (json_valid(usage) AND json_type(usage)='object'),
  context_checkpoint_json TEXT CHECK (context_checkpoint_json IS NULL OR
    (json_valid(context_checkpoint_json) AND json_type(context_checkpoint_json)='object')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (session_id,thread_id,id),
  FOREIGN KEY (session_id,thread_id) REFERENCES threads(session_id,id) ON DELETE CASCADE,
  CHECK (
    (status IN ('running','stopping') AND finished_at IS NULL AND stop_reason IS NULL)
    OR (status='completed' AND finished_at IS NOT NULL AND stop_reason IS NULL)
    OR (status='stopped' AND finished_at IS NOT NULL AND length(trim(coalesce(stop_reason,'')))>0)
  )
);
CREATE UNIQUE INDEX runs_active ON runs(session_id,thread_id)
  WHERE status IN ('running','stopping');
CREATE INDEX runs_page ON runs(session_id,thread_id,seq DESC);
CREATE INDEX runs_checkpoint ON runs(session_id,thread_id,seq DESC)
  WHERE context_checkpoint_json IS NOT NULL;

CREATE TABLE entries (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq>0),
  parent_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('message','context','compaction')),
  role TEXT,
  status TEXT,
  timestamp INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload)='object'),
  ext_data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ext_data) AND json_type(ext_data)='object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (session_id,thread_id,id),
  UNIQUE (session_id,thread_id,seq),
  FOREIGN KEY (session_id,thread_id,run_id) REFERENCES runs(session_id,thread_id,id) ON DELETE CASCADE,
  FOREIGN KEY (session_id,thread_id,parent_id) REFERENCES entries(session_id,thread_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK ((seq=1 AND parent_id IS NULL) OR (seq>1 AND parent_id IS NOT NULL AND parent_id<>id)),
  CHECK (coalesce(
    (type='context' AND role IS NOT NULL AND length(trim(role))>0 AND status IS NULL
      AND json_extract(payload,'$.message.role')='user'
      AND json_type(payload,'$.message.content')='text'
      AND length(trim(json_extract(payload,'$.message.content')))>0
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp)
    OR (type='compaction' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.summary')='text' AND length(trim(json_extract(payload,'$.summary')))>0)
    OR (type='message' AND json_extract(payload,'$.message.role')=role
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp AND (
        (role='user' AND status='complete' AND json_type(payload,'$.message.content') IN ('text','array'))
        OR (role='assistant' AND status IN ('streaming','complete','partial')
          AND json_type(payload,'$.message.content')='array')
        OR (role='toolResult' AND status IS NULL
          AND json_type(payload,'$.message.content')='array'
          AND json_type(payload,'$.message.toolCallId')='text'
          AND length(trim(json_extract(payload,'$.message.toolCallId')))>0
          AND json_type(payload,'$.message.isError') IN ('true','false')
          AND json_type(ext_data,'$.tool.assistantEntryId')='text'
          AND length(trim(json_extract(ext_data,'$.tool.assistantEntryId')))>0
          AND json_type(ext_data,'$.tool.order')='integer'
          AND json_extract(ext_data,'$.tool.order')>=0
          AND json_extract(ext_data,'$.tool.status') IN ('success','failed','interrupted'))
      )),0))
);
CREATE INDEX entries_parent ON entries(session_id,thread_id,parent_id);
CREATE INDEX entries_by_run ON entries(session_id,thread_id,run_id,seq);
CREATE UNIQUE INDEX entries_user ON entries(session_id,thread_id,run_id)
  WHERE type='message' AND role='user';
CREATE UNIQUE INDEX entries_tool ON entries(session_id,thread_id,run_id,
  json_extract(ext_data,'$.tool.assistantEntryId'),json_extract(payload,'$.message.toolCallId'))
  WHERE type='message' AND role='toolResult';
CREATE INDEX entries_summary ON entries(session_id,thread_id,seq DESC) WHERE type='compaction';

CREATE TABLE run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  namespace TEXT NOT NULL CHECK (length(trim(namespace))>0),
  key TEXT NOT NULL CHECK (length(trim(key))>0),
  value TEXT NOT NULL CHECK (json_valid(value)),
  version INTEGER NOT NULL CHECK (version>0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (run_id,namespace,key)
) WITHOUT ROWID;
`;
