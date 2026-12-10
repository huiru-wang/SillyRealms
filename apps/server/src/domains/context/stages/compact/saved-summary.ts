import { createHash } from 'node:crypto';
import type { SessionEntry } from '../../../sessions/index.js';

export function sourceHash(entries: readonly SessionEntry[]): string {
  return createHash('sha256').update(JSON.stringify(entries.filter(entry => entry.type === 'message').map(entry => ({
    id: entry.id, seq: entry.seq, runId: entry.runId, role: entry.role,
    content: (entry.payload.message as { content: string }).content,
  })))).digest('hex');
}
