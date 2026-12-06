import type { DatabaseSync } from 'node:sqlite';

/** The caller owns the transaction and disables FK actions while rebuilding the parent table. */
export function migrateV29(db: DatabaseSync, ddl: string) {
  const cols = db
    .prepare('PRAGMA table_info(worlds)')
    .all()
    .map((row) => row.name)
    .join(',');
  const indexes = db
    .prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND tbl_name='worlds' AND sql IS NOT NULL")
    .all();
  db.exec(ddl.replace('CREATE TABLE worlds', 'CREATE TABLE worlds_next'));
  db.exec('INSERT INTO worlds_next (' + cols + ') SELECT ' + cols + ' FROM worlds');
  db.exec('DROP TABLE worlds; ALTER TABLE worlds_next RENAME TO worlds');
  for (const row of indexes) db.exec(String(row.sql));
  if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('World migration failed foreign key check');
}
