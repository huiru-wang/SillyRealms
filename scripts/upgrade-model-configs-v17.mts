import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { upgradeModelConfigTags } from '../apps/server/src/infrastructure/database/connection.ts';
import { PiClient } from '../apps/server/src/infrastructure/model/adapters/pi/client.ts';

const root = process.env.SERVER_DATA_ROOT ?? fileURLToPath(new URL('../data/', import.meta.url));
const path = realpathSync(process.argv[2] ?? resolve(root, 'database.sqlite'));
const client = new PiClient();
const db = new DatabaseSync(path);
try {
  const count = upgradeModelConfigTags(db, (provider, model) => client.resolveTaskTags(provider, model));
  console.log(`v17 ready. Backfilled ${count} model configurations in ${path}`);
} finally {
  db.close();
}
