import type { DatabaseSync } from 'node:sqlite';
import { encodeJson } from '../../infrastructure/database/connection.js';
import { transaction } from '../../infrastructure/database/transaction.js';

export class PluginRepository {
  constructor(private db: DatabaseSync) {}
  installation(id: string) {
    const row = this.db.prepare(
      "SELECT enabled, version, json_extract(settings_json,'$.installRevision') AS revision, json_extract(settings_json,'$.installedHookPending') AS pending, json_extract(settings_json,'$.initialOfficial') AS official FROM plugins WHERE id=?",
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
      ).run(id, version, Number(official || source === 'import'), '{"installedHookPending":true}', Number(official), Number(official));
      return this.installation(id)!;
    });
  }
  publishReplacement(id: string, version: string, revision: string, writes: ReadonlyMap<string, unknown>, registered: boolean, official: boolean) {
    transaction(this.db, () => {
      if (registered) this.db.prepare(`
        UPDATE plugins SET version=?,enabled=max(enabled,?),
          settings_json=json_set(json_remove(settings_json,'$.installedHookPending'),'$.installRevision',?,'$.initialOfficial',?)
        WHERE id=?
      `).run(version, Number(official), revision, Number(official), id);
      else this.db.prepare("INSERT INTO plugins(id,version,enabled,settings_json) VALUES(?,?,1,json_object('installRevision',?,'initialOfficial',?))")
        .run(id, version, revision, Number(official));
      for (const [key, value] of writes) this.set(id, key, value);
    });
  }
  completeInstallation(id: string, writes: ReadonlyMap<string, unknown>) {
    transaction(this.db, () => {
      const result = this.db.prepare(
        "UPDATE plugins SET settings_json=json_remove(settings_json,'$.installedHookPending') WHERE id=? AND json_extract(settings_json,'$.installedHookPending')=1",
      ).run(id);
      if (result.changes) for (const [key, value] of writes) this.set(id, key, value);
    });
  }
  enable(id: string, enabled: boolean) {
    this.db.prepare('UPDATE plugins SET enabled=? WHERE id=?').run(Number(enabled), id);
  }
  reset(sessionId: string, runId: string) {
    this.db.prepare('DELETE FROM plugin_run_data WHERE session_id=? AND run_id=?').run(sessionId, runId);
  }
  clearOldLogs(runId: string, execution: string) {
    this.db.prepare('DELETE FROM plugin_hook_audit WHERE run_id=? AND execution_id<>?').run(runId, execution);
  }
  save(sessionId: string, runId: string, pluginId: string, version: number, data: unknown, assertCurrent: () => void) {
    transaction(this.db, () => {
      assertCurrent();
      this.db.prepare(`INSERT INTO plugin_run_data(session_id,run_id,plugin_id,data_version,data_json,created_at)
        VALUES(?,?,?,?,?,?) ON CONFLICT(run_id,plugin_id) DO UPDATE SET
        data_version=excluded.data_version,data_json=excluded.data_json,created_at=excluded.created_at`)
        .run(sessionId, runId, pluginId, version, encodeJson(data), Date.now());
    });
  }
  auditEnabled(id: string) {
    return (
      this.db
        .prepare("SELECT json_extract(settings_json,'$.hookAuditEnabled') AS enabled FROM plugins WHERE id=?")
        .get(id)?.enabled === 1
    );
  }
  configureAudit(id: string, enabled: boolean) {
    this.db
      .prepare(
        enabled
          ? "UPDATE plugins SET settings_json=json_set(settings_json,'$.hookAuditEnabled',json('true')) WHERE id=?"
          : "UPDATE plugins SET settings_json=json_remove(settings_json,'$.hookAuditEnabled') WHERE id=?",
      )
      .run(id);
  }
  clearLogs(id: string) {
    this.db.prepare('DELETE FROM plugin_hook_audit WHERE plugin_id=?').run(id);
  }
  audit(
    invocation: string,
    execution: string,
    session: string,
    run: string,
    plugin: string,
    hook: string,
    outcome: string,
    durationMs: number,
    summary: unknown,
    now: number,
  ) {
    this.db
      .prepare('INSERT INTO plugin_hook_audit VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(
        invocation,
        execution,
        session,
        run,
        plugin,
        hook,
        outcome,
        JSON.stringify({ durationMs }),
        JSON.stringify(summary ?? {}),
        now,
      );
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
  record(id: string, sessionId: string, runId: string) {
    const row = this.db
      .prepare('SELECT data_version,data_json FROM plugin_run_data WHERE session_id=? AND run_id=? AND plugin_id=?')
      .get(sessionId, runId, id);
    return row
      ? { runId, dataVersion: Number(row.data_version), data: JSON.parse(String(row.data_json)) }
      : null;
  }
}
