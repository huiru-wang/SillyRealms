import type { DatabaseSync } from 'node:sqlite';

/** Preserve authored prompts as disabled custom nodes when retiring plugin preset nodes. */
export function migrateV27(db: DatabaseSync) {
  const affected = db.prepare(`
    SELECT id, config_json FROM presets WHERE EXISTS (
      SELECT 1 FROM json_each(config_json, '$.nodes') WHERE value ->> '$.kind' = 'plugin'
    )
  `).all();
  const update = db.prepare('UPDATE presets SET config_json=?, revision=revision+1, updated_at=? WHERE id=?');
  for (const row of affected) {
    const config = JSON.parse(String(row.config_json));
    const nodes: {id: string; kind: string; enabled?: boolean}[] = config.nodes;
    const ids = new Set(nodes.map(node => node.id));
    for (const node of nodes) {
      if (node.kind !== 'plugin') continue;
      const base = 'custom-retired-' + (node.enabled ? 'on-' : 'off-') + node.id;
      let id = base;
      for (let suffix = 2; ids.has(id); suffix++) id = base + '-' + suffix;
      ids.add(id);
      Object.assign(node, {id, kind: 'custom', enabled: false});
    }
    update.run(JSON.stringify(config), Date.now(), String(row.id));
  }
}
