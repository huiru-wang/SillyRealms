import type { DatabaseSync } from 'node:sqlite';
import { taskTagsSchema, type ModelTaskTag } from '../../shared/model-task-tags.js';
import type { ModelValue } from './types.js';

export type StoredModelConfig = {
  id: string;
  name: string;
  task_tags: ModelTaskTag[];
  provider_id: string;
  model_id: string;
  use_proxy: boolean;
  credential_ref: string;
  created_at: number;
  updated_at: number;
};

function decode(row: Record<string, unknown>): StoredModelConfig {
  return {
    id: String(row.id), name: String(row.name), provider_id: String(row.provider_id),
    use_proxy: row.use_proxy === 1,
    model_id: String(row.model_id), credential_ref: String(row.credential_ref),
    task_tags: taskTagsSchema.parse(JSON.parse(String(row.task_tags_json))),
    created_at: Number(row.created_at), updated_at: Number(row.updated_at),
  };
}

/** Module-private persistence for model connection references. */
export class ModelRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(id: string): StoredModelConfig | null {
    const row = this.db.prepare('SELECT * FROM api_model_configs WHERE id=?').get(id);
    return row ? decode(row) : null;
  }

  textOptions(limit: number, offset: number, preferredId: string | null = null) {
    const rows = this.db.prepare(`
      SELECT id,name,provider_id,model_id FROM api_model_configs
      WHERE json_array_length(task_tags_json)=0 OR EXISTS (
        SELECT 1 FROM json_each(task_tags_json) WHERE value IN ('text-generation','image-text-to-text')
      ) ORDER BY (id = ?) DESC, created_at DESC, id DESC LIMIT ? OFFSET ?
    `).all(preferredId, limit, offset);
    return rows.map(row => ({id:String(row.id), name:String(row.name),providerId:String(row.provider_id),modelId:String(row.model_id)}));
  }

  list({ limit, offset, task }: { limit: number; offset: number; task?: ModelTaskTag }): StoredModelConfig[] {
    const filter = task ? 'WHERE EXISTS (SELECT 1 FROM json_each(task_tags_json) WHERE value=?)' : '';
    return this.db.prepare(`SELECT * FROM api_model_configs ${filter} ORDER BY name,id LIMIT ? OFFSET ?`)
      .all(...(task ? [task] : []), limit, offset).map(decode);
  }

  create(id: string, value: ModelValue): void {
    const now = Date.now();
    this.db.prepare('INSERT INTO api_model_configs(id,name,provider_id,model_id,credential_ref,use_proxy,task_tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, value.name, value.providerId, value.modelId, value.credentialRef, Number(value.useProxy), JSON.stringify(value.taskTags), now, now);
  }

  update(id: string, value: ModelValue): void {
    this.db.prepare('UPDATE api_model_configs SET name=?,provider_id=?,model_id=?,credential_ref=?,use_proxy=?,task_tags_json=?,updated_at=? WHERE id=?')
      .run(value.name, value.providerId, value.modelId, value.credentialRef, Number(value.useProxy), JSON.stringify(value.taskTags), Date.now(), id);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM api_model_configs WHERE id=?').run(id).changes > 0;
  }
}
