import type { RunDataChange, RunDataScope } from './run-data.js';
import { AppError } from '../../platform/errors.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { encodeJson, type JsonValue } from '../../infrastructure/database/connection.js';
import { transaction } from '../../infrastructure/database/transaction.js';

const recordFields = 'CAST(id AS TEXT) AS id, revision, data_json';
const recordScope = 'session_id=? AND run_id=? AND plugin_id=?';

function decodeRecord(row: Record<string, SQLOutputValue>) {
  return { id: String(row.id), revision: Number(row.revision), data: JSON.parse(String(row.data_json)) as JsonValue };
}

export class PluginRepository {
  constructor(private db: DatabaseSync) {}
  installation(id: string) {
    const row = this.db.prepare(
      "SELECT enabled, version, json_extract(settings_json,'$.installRevision') AS revision, json_extract(settings_json,'$.installPending') AS pending, json_extract(settings_json,'$.initialOfficial') AS official FROM plugins WHERE id=?",
    ).get(id);
    return row && {version: String(row.version), revision: String(row.revision ?? ''), enabled: row.enabled === 1, pending: row.pending === 1, official: row.official === 1};
  }
  installedIds() {
    return this.db.prepare('SELECT id FROM plugins ORDER BY id').all().map(row => String(row.id));
  }
  register(id: string, version: string, source: 'import' | 'official' | 'registered') {
    const official = source === 'official';
    return transaction(this.db, () => {
      this.db.prepare(
        'INSERT INTO plugins(id,version,enabled,settings_json) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,enabled=max(plugins.enabled,?) WHERE plugins.version<>excluded.version OR plugins.enabled<?',
      ).run(id, version, Number(official || source === 'import'), '{"installPending":true}', Number(official), Number(official));
      return this.installation(id)!;
    });
  }
  publishReplacement(id: string, version: string, revision: string, registered: boolean, official: boolean) {
    transaction(this.db, () => {
      if (registered) this.db.prepare(`
        UPDATE plugins SET version=?,enabled=max(enabled,?),
          settings_json=json_set(json_remove(settings_json,'$.installPending'),'$.installRevision',?,'$.initialOfficial',?)
        WHERE id=?
      `).run(version, Number(official), revision, Number(official), id);
      else this.db.prepare("INSERT INTO plugins(id,version,enabled,settings_json) VALUES(?,?,1,json_object('installRevision',?,'initialOfficial',?))")
        .run(id, version, revision, Number(official));
    });
  }
  completeInstallation(id: string) {
    this.db.prepare("UPDATE plugins SET settings_json=json_remove(settings_json,'$.installPending') WHERE id=?").run(id);
  }
  enable(id: string, enabled: boolean) {
    this.db.prepare('UPDATE plugins SET enabled=? WHERE id=?').run(Number(enabled), id);
  }
  deleteValue(id: string, key: string) {
    this.db.prepare('DELETE FROM plugin_kv WHERE plugin_id=? AND key=?').run(id, key);
  }
  listValues(id: string, pattern: string) {
    const rows = this.db.prepare('SELECT key,value_json FROM plugin_kv WHERE plugin_id=? AND key GLOB ? ORDER BY key').all(id, pattern);
    return {items: rows.map(row => ({key: String(row.key), value: JSON.parse(String(row.value_json))})), nextCursor: null};
  }
  get(id: string, key: string) {
    const row = this.db.prepare('SELECT value_json FROM plugin_kv WHERE plugin_id=? AND key=?').get(id, key);
    return row && JSON.parse(String(row.value_json));
  }
  set(id: string, key: string, value: unknown) {
    this.db
      .prepare(
        'INSERT INTO plugin_kv VALUES(?,?,?,1,?) ON CONFLICT(plugin_id,key) DO UPDATE SET value_json=excluded.value_json,revision=revision+1,updated_at=excluded.updated_at',
      )
      .run(id, key, encodeJson(value), Date.now());
  }
  records({ sessionId, runId, pluginId }: RunDataScope) {
    return this.db.prepare(`SELECT ${recordFields} FROM plugin_run_data WHERE ${recordScope} ORDER BY plugin_run_data.id`)
      .all(sessionId, runId, pluginId).map(decodeRecord);
  }

  changeRecord({ sessionId, runId, pluginId }: RunDataScope, change: RunDataChange) {
    if (change.action === 'add') {
      const row = this.db.prepare(`INSERT INTO plugin_run_data(session_id,run_id,plugin_id,data_json,created_at)
        VALUES(?,?,?,?,?) RETURNING ${recordFields}`).get(sessionId, runId, pluginId, encodeJson(change.data), Date.now());
      return decodeRecord(row!);
    }

    const target = [sessionId, runId, pluginId, BigInt(change.id)] as const;
    const condition = `${recordScope} AND id=? AND revision=?`;
    if (change.action === 'update') {
      const row = this.db.prepare(`UPDATE plugin_run_data SET data_json=?,revision=revision+1
        WHERE ${condition} RETURNING ${recordFields}`).get(encodeJson(change.data), ...target, change.expectedRevision);
      if (row) return decodeRecord(row);
    } else {
      const result = this.db.prepare(`DELETE FROM plugin_run_data WHERE ${condition}`).run(...target, change.expectedRevision);
      if (result.changes) return null;
    }

    const exists = this.db.prepare(`SELECT 1 FROM plugin_run_data WHERE ${recordScope} AND id=?`).get(...target);
    throw new AppError(exists ? 'PLUGIN_RECORD_REVISION_CONFLICT' : 'PLUGIN_RECORD_NOT_FOUND');
  }
}
