import type {Storage} from '../../infra/sqlite/connection.js';
import {worlds} from './worlds.js';
import {saves} from './saves.js';
import {labels} from './tags.js';
export {schema} from './schema.js';
export function createWorldStore(db:Storage) {
  return {worlds:worlds(db),saves:saves(db),tags:labels(db),transaction:db.transaction};
}
export type WorldStore=ReturnType<typeof createWorldStore>;
