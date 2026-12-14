import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../../infrastructure/database/transaction.js';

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
}
