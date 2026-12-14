import { AppError } from '../../platform/errors.js';
import { encodeJson, type JsonValue } from '../../infrastructure/database/connection.js';
import { encodePosition, readPosition, type Address, type ListData, type SetData, type DeleteData } from './data.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { transaction } from '../../infrastructure/database/transaction.js';

const columns = 'CAST(id AS TEXT) AS id, scope, scope_id, key, value_json, sort, version, created_at, updated_at';
const group = 'plugin_id=? AND scope=? AND scope_id=?';
const address = group + ' AND key=?';

function dataRow(row: Record<string, SQLOutputValue>) {
  return {
    id: String(row.id), scope: String(row.scope), scopeId: String(row.scope_id), key: String(row.key),
    value: JSON.parse(String(row.value_json)) as JsonValue, sort: Number(row.sort), version: Number(row.version),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

export class PluginRepository {
  constructor(private db: DatabaseSync) {}
  getData(pluginId: string, input: Address) {
    const row = this.db.prepare('SELECT ' + columns + ' FROM plugin_data WHERE ' + address)
      .get(pluginId, input.scope, input.scopeId, input.key);
    return row ? dataRow(row) : null;
  }

  listData(pluginId: string, input: ListData) {
    const after = readPosition(pluginId, input);
    const rows = this.db.prepare('SELECT ' + columns + ' FROM plugin_data WHERE ' + group +
      (after ? ' AND (sort, plugin_data.id) > (?, ?)' : '') + ' ORDER BY sort, plugin_data.id LIMIT ?')
      .all(pluginId, input.scope, input.scopeId, ...(after ? [after.sort, BigInt(after.id)] : []), input.limit + 1);
    const items = rows.slice(0, input.limit).map(dataRow);
    const last = items.at(-1);
    return {items, nextCursor: last && rows.length > input.limit ? encodePosition(pluginId, input, last.sort, last.id) : null};
  }

  setData(pluginId: string, input: SetData) {
    const {scope, scopeId, key, sort, ifMatch} = input;
    const value = encodeJson(input.value);
    const now = Date.now();
    const row = ifMatch
      ? this.db.prepare('UPDATE plugin_data SET value_json=?, sort=coalesce(?,sort), version=version+1, updated_at=? WHERE ' +
          address + ' AND id=? AND version=? RETURNING ' + columns)
        .get(value, sort ?? null, now, pluginId, scope, scopeId, key, BigInt(ifMatch.id), ifMatch.version)
      : this.db.prepare(`
          INSERT INTO plugin_data(plugin_id,scope,scope_id,key,value_json,sort,created_at,updated_at)
          VALUES(?,?,?,?,?,coalesce(?,0),?,?) ON CONFLICT(plugin_id,scope,scope_id,key) DO UPDATE SET
          value_json=excluded.value_json, sort=coalesce(?,plugin_data.sort), version=version+1,
          updated_at=excluded.updated_at RETURNING ` + columns)
        .get(pluginId, scope, scopeId, key, value, sort ?? null, now, now, sort ?? null);
    if (!row) throw new AppError('PLUGIN_DATA_CONFLICT');
    return dataRow(row);
  }

  deleteData(pluginId: string, input: DeleteData) {
    const match = input.ifMatch;
    const result = this.db.prepare('DELETE FROM plugin_data WHERE ' + address + (match ? ' AND id=? AND version=?' : ''))
      .run(pluginId, input.scope, input.scopeId, input.key, ...(match ? [BigInt(match.id), match.version] : []));
    if (match && !result.changes) throw new AppError('PLUGIN_DATA_CONFLICT');
  }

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
