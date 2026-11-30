import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { upgradeContextActivationDatabase } from '../apps/server/src/infrastructure/database/connection.ts';

const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) throw new Error('用法：pnpm db:upgrade-context <database.sqlite 路径>');
const databasePath = resolve(fileURLToPath(new URL('../', import.meta.url)), path);
upgradeContextActivationDatabase(databasePath);
console.log('已验证 v20 数据库：' + databasePath);
