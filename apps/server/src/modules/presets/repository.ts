import type { DatabaseSync } from 'node:sqlite';
import { encodeJson } from '../../infrastructure/database/connection.js';
import type { PresetDocument } from './schema.js';
import type { PresetValue } from './types.js';

export type StoredPreset = {
  id: string;
  revision: number;
  api_model_config_id: string | null;
  type: string;
  name: string;
  description: string | null;
  config_json: unknown;
  created_at: number;
  updated_at: number;
};

export type StoredPresetSummary = Omit<StoredPreset, 'config_json'>;

function decode(row: Record<string, unknown>): StoredPreset {
  return {
    api_model_config_id: row.api_model_config_id === null ? null : String(row.api_model_config_id),
    id: String(row.id), revision: Number(row.revision), type: String(row.type), name: String(row.name),
    description: row.description === null ? null : String(row.description),
    config_json: JSON.parse(String(row.config_json)),
    created_at: Number(row.created_at), updated_at: Number(row.updated_at),
  };
}

/** Module-private persistence; database names and stored config stay inside this module. */
export class PresetRepository {
  constructor(private readonly db: DatabaseSync) {}

  removeRetiredSpriteNodes(standardDescription: string | null): void {
    const oldDescription = '基于会话绑定的预设构建上下文。默认使用滚动摘要，按已启用节点生成世界状态更新、行动建议，并在世界提供立绘时输出完整立绘快照。';
    this.db.prepare(`WITH changes AS MATERIALIZED (
      SELECT p.id, (
        SELECT node.fullkey FROM json_each(p.config_json,'$.nodes') node
        WHERE node.value->>'id'='characterSprite' AND node.value->>'kind'='postprocess'
      ) AS node_path, (p.id='sr-default-preset' AND p.description=? AND ? IS NOT NULL) AS stock_description
      FROM presets p WHERE p.type='narrative'
    )
    UPDATE presets SET
      config_json=CASE WHEN changes.node_path IS NULL THEN config_json ELSE json_remove(config_json,changes.node_path) END,
      description=CASE WHEN changes.stock_description THEN ? ELSE description END,
      revision=revision+1, updated_at=?
    FROM changes WHERE presets.id=changes.id AND (changes.node_path IS NOT NULL OR changes.stock_description)`)
      .run(oldDescription, standardDescription, standardDescription, Date.now());
  }

  firstLegacyPresetId(): string | undefined {
    const row = this.db.prepare("SELECT id FROM presets WHERE json_extract(config_json, '$.schemaVersion') IS NOT 5 LIMIT 1").get();
    return row ? String(row.id) : undefined;
  }

  get(id: string): StoredPreset | null {
    const row = this.db.prepare('SELECT * FROM presets WHERE id=?').get(id);
    return row ? decode(row) : null;
  }

  list({ type, limit, offset }: { type: string; limit: number; offset: number }): StoredPreset[] {
    return this.db.prepare('SELECT * FROM presets WHERE type=? ORDER BY created_at DESC,id LIMIT ? OFFSET ?')
      .all(type, limit, offset).map(decode);
  }

  listSummaries({ type, limit, offset }: { type: string; limit: number; offset: number }): StoredPresetSummary[] {
    return this.db.prepare(`SELECT id,type,name,description,revision,created_at,updated_at,api_model_config_id
      FROM presets WHERE type=? ORDER BY created_at DESC,id LIMIT ? OFFSET ?`)
      .all(type, limit, offset).map(row => ({
        api_model_config_id: row.api_model_config_id === null ? null : String(row.api_model_config_id),
        id: String(row.id), type: String(row.type), name: String(row.name), description: row.description === null ? null : String(row.description),
        revision: Number(row.revision), created_at: Number(row.created_at), updated_at: Number(row.updated_at),
      }));
  }

  create(id: string, value: PresetValue): void {
    const now = Date.now();
    this.db.prepare('INSERT INTO presets(id,api_model_config_id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, value.apiModelConfigId, value.type, value.name, value.description, encodeJson(value.config, 'object'), now, now);
  }

  createIfAvailable(id: string, value: PresetDocument): boolean {
    const now = Date.now();
    return this.db.prepare('INSERT INTO presets(id,api_model_config_id,type,name,description,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
      .run(id, null, value.type, value.name, value.description, encodeJson(value.config, 'object'), now, now).changes > 0;
  }

  update(id: string, value: PresetValue, expectedRevision: number): boolean {
    return this.db.prepare('UPDATE presets SET api_model_config_id=?,type=?,name=?,description=?,config_json=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=?')
      .run(value.apiModelConfigId, value.type, value.name, value.description, encodeJson(value.config, 'object'), Date.now(), id, expectedRevision).changes > 0;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM presets WHERE id=?').run(id).changes > 0;
  }
}
