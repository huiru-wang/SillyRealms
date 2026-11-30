import type { LorebookReference } from '@sillyrealms/sdk/lorebook-reference';
import { renderProjection, selectById } from './record-selection.js';

export type LoreRecord = { id: string; title?: string; readonly content: string };

export function readLorebookVariable(ref: LorebookReference, lore: ReadonlyMap<string, LoreRecord>): string {
  return renderProjection(selectById(lore, ref.entries, entry => ref.field ? entry[ref.field] : entry));
}
