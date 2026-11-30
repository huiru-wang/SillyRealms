import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { upgradeSessionModelBinding } from '../apps/server/src/infrastructure/database/connection.ts';

const root = process.env.SERVER_DATA_ROOT ?? fileURLToPath(new URL('../data/', import.meta.url));
const path = realpathSync(process.argv[2] ?? resolve(root, 'database.sqlite'));
const db = new DatabaseSync(path);
try {
  upgradeSessionModelBinding(db);
  console.log(`v18 ready: ${path}`);
} finally {
  db.close();
}
