import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { LoadedMaterial } from '../sessions/index.js';
import type { WorldCard } from '../worlds/index.js';
import type { ContextSnapshot } from './stages/capture/index.js';

export type MaterialListing = { id: string; kind: 'lorebook' | 'character'; name: string; description: string };
type ReadItem = { id: string; content: string; material: LoadedMaterial } | { id: string; material: null };

export function materialSnapshot(role: LoadedMaterial['role'], materialId: string, label: string, body: string): LoadedMaterial {
  const kind = role === 'character' ? '角色' : '世界书';
  return { role, materialId, text: '【' + kind + ' · ' + label + '】\n' + body };
}

/** The advertised directory and the read allowlist are projections of the same frozen records. */
export function createMaterialReader(snapshot: ContextSnapshot, runSignal: AbortSignal) {
  const { world, session, state } = snapshot;
  const lore = world.lorebook as WorldCard['data']['lorebook'];
  const characters = world.characters as WorldCard['data']['characters'];
  const records = [
    ...(lore?.entries ?? []).filter(entry => entry.enabled !== false)
      .map(entry => ({ ...entry, kind: 'lorebook' as const, name: entry.title || entry.id })),
    ...characters.map(entry => ({ ...entry, kind: 'character' as const })),
  ].filter(entry => entry.load?.mode === 'on_demand')
    .sort((a, b) => (a.load?.order ?? 0) - (b.load?.order ?? 0));
  const byId = new Map(records.map(record => [record.id, record]));
  const catalog: MaterialListing[] = records.map(({ id, kind, name, load }) => ({
    id, kind, name, description: load!.description!,
  }));
  const cache = new Map<string, ReadItem>();

  async function read(ids: readonly string[], toolSignal?: AbortSignal) {
    const signal = toolSignal ? AbortSignal.any([runSignal, toolSignal]) : runSignal;
    signal.throwIfAborted();
    const missing = [...new Set(ids)].flatMap(id => {
      const record = byId.get(id);
      return record && !cache.has(id) ? [record] : [];
    });
    if (missing.length) {
      const texts = await renderTemplates({ materialOnly: true, bodies: [],
        data: { user: { id: session.userCharacterId, name: state.userName }, state: state.records },
        nodes: missing.map(record => ({ id: record.kind + '.' + record.id, prompt: record.prompt! })),
      }, signal);
      signal.throwIfAborted();
      for (const [index, record] of missing.entries()) {
        const content = texts[index]!;
        const id = record.id;
        cache.set(id, content.trim()
          ? { id, content, material: materialSnapshot(record.kind, id, record.name, content) }
          : { id, material: null });
      }
    }
    return ids.map(id => cache.get(id) ?? { id, material: null });
  }
  return { catalog, read };
}
export type MaterialReader = ReturnType<typeof createMaterialReader>;
