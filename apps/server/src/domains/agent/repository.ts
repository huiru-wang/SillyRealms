import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../../platform/errors.js';
import { parseAgent, type AgentDefinition } from './definitions.js';

export class DefinitionRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(id: string) {
    const row = this.db.prepare('SELECT document,revision,updated_at FROM agent_definitions WHERE id=?').get(id);
    if (!row) return null;
    return {
      definition: parseAgent({ ...JSON.parse(String(row.document)), id }, id),
      revision: Number(row.revision),
      updatedAt: Number(row.updated_at),
    };
  }

  summaries(id: string | undefined, limit: number, before?: { updatedAt: number; id: string }) {
    const sql = ["SELECT id,updated_at,json_extract(document,'$.name') AS name FROM agent_definitions"];
    const params: (string | number)[] = [];
    const clauses: string[] = [];
    if (id !== undefined) {
      clauses.push('id=?');
      params.push(id);
    }
    if (before) {
      clauses.push('(updated_at,id)<(?,?)');
      params.push(before.updatedAt, before.id);
    }
    if (clauses.length) sql.push('WHERE ' + clauses.join(' AND '));
    sql.push('ORDER BY updated_at DESC,id DESC LIMIT ?');
    return this.db
      .prepare(sql.join(' '))
      .all(...params, limit)
      .map((row) => ({
        id: String(row.id),
        name: String(row.name),
        updatedAt: Number(row.updated_at),
      }));
  }

  seed({ id, ...document }: AgentDefinition) {
    const now = Date.now();
    this.db
      .prepare(`INSERT INTO agent_definitions(id,document,created_at,updated_at) VALUES(?,?,?,?)
                ON CONFLICT(id) DO NOTHING`)
      .run(id, JSON.stringify(document), now, now);
  }

  create({ id, ...document }: AgentDefinition) {
    const now = Date.now();
    this.db
      .prepare('INSERT INTO agent_definitions(id,document,created_at,updated_at) VALUES(?,?,?,?)')
      .run(id, JSON.stringify(document), now, now);
  }

  update({ id, ...document }: AgentDefinition, revision: number) {
    const result = this.db
      .prepare('UPDATE agent_definitions SET document=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
      .run(JSON.stringify(document), Date.now(), id, revision);
    if (!result.changes) throw new AppError('RESOURCE_CONFLICT');
  }

  delete(id: string, revision: number) {
    if (!this.db.prepare('DELETE FROM agent_definitions WHERE id=? AND revision=?').run(id, revision).changes)
      throw new AppError('RESOURCE_CONFLICT');
  }
}
