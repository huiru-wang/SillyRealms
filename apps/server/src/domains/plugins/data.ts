import { z } from 'zod';
import { AppError } from '../../platform/errors.js';

const text = z.string().max(256).refine(s => !s.includes('\0') && Buffer.from(s).toString() === s);
const name = text.refine(s => s.length > 0);
const rowId = z.string().regex(/^[1-9][0-9]{0,18}$/).refine(s => s.length < 19 || s <= '9223372036854775807');
const match = z.strictObject({id: rowId, version: z.int().positive()});
const group = z.strictObject({scope: name, scopeId: text});
export const addressSchema = group.extend({key: name});
export const deleteSchema = addressSchema.extend({ifMatch: match.optional()});
export const setSchema = deleteSchema.extend({value: z.unknown().nonoptional(), sort: z.int().optional()});
export const listSchema = group.extend({limit: z.int().min(1).max(100).default(50), cursor: z.string().max(16384).optional()});

export type Address = z.infer<typeof addressSchema>;
export type DeleteData = z.infer<typeof deleteSchema>;
export type SetData = z.infer<typeof setSchema>;
export type ListData = z.infer<typeof listSchema>;

const position = z.tuple([z.string(), name, text, z.int(), rowId]);
export function encodePosition(pluginId: string, group: ListData, sort: number, id: string) {
  return Buffer.from(JSON.stringify([pluginId, group.scope, group.scopeId, sort, id])).toString('base64url');
}
export function readPosition(pluginId: string, group: ListData) {
  if (group.cursor === undefined) return;
  try {
    const bytes = Buffer.from(group.cursor, 'base64url');
    if (bytes.toString('base64url') === group.cursor) {
      const [owner, scope, scopeId, sort, id] = position.parse(JSON.parse(bytes.toString()));
      if (owner === pluginId && scope === group.scope && scopeId === group.scopeId) return {sort,id};
    }
  } catch { /* Invalid input shares one public error. */ }
  throw new AppError('INVALID_REQUEST', '无效的插件数据游标');
}
