import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { LoadedMaterial } from '../sessions/index.js';
import type { ContextMaterials } from './stages/activation/index.js';
import type { WorldCard } from '../worlds/index.js';
import type { SessionContext } from './stages/capture/index.js';

export type MaterialListing = { id: string; kind: 'lorebook' | 'character'; name: string; description: string };
type ReadItem = { id: string; content: string; material: LoadedMaterial } | { id: string; material: null };

export function materialSnapshot(role: LoadedMaterial['role'], materialId: string, label: string, body: string): LoadedMaterial {
  const kind = role === 'character' ? '角色' : '世界书';
  return { role, materialId, text: '【' + kind + ' · ' + label + '】\n' + body };
}

/** The advertised directory and the read allowlist are projections of the same frozen records. */
export function createMaterialReader(snapshot: Pick<SessionContext, 'session' | 'state' | 'world'>, runSignal?: AbortSignal) {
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
    const signal = runSignal && toolSignal ? AbortSignal.any([runSignal, toolSignal]) : runSignal ?? toolSignal;
    signal?.throwIfAborted();
    const missing = [...new Set(ids)].flatMap(id => {
      const record = byId.get(id);
      return record && !cache.has(id) ? [record] : [];
    });
    if (missing.length) {
      const texts = await renderTemplates({ materialOnly: true, bodies: [],
        data: { user: { id: session.userCharacterId, name: state.userName }, state: state.records },
        nodes: missing.map(record => ({ id: record.kind + '.' + record.id, prompt: record.prompt! })),
      }, signal);
      signal?.throwIfAborted();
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

/** Replay saved material entries and append newly matched material once. */
export async function loadMatchedMaterials(snapshot: Pick<SessionContext, 'historyEntries'>, materials: ContextMaterials, signal?: AbortSignal) {
  const existing = new Set<string>();
  for (const entry of snapshot.historyEntries) {
    if (entry.type === 'material') existing.add(entry.materialId);
    if (entry.type !== 'model_message' || entry.role !== 'toolResult') continue;
    const result = entry.payload.modelMessage;
    if (!result || typeof result !== 'object' || Array.isArray(result)
      || result.toolName !== 'read_materials' || result.isError || !Array.isArray(result.details)) continue;
    for (const item of result.details) {
      if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.materialId === 'string') existing.add(item.materialId);
    }
  }
  const fresh = materials.dynamic.filter(item => !existing.has(item.materialId));
  if (!fresh.length) return [];
  const texts = await renderTemplates({
    materialOnly: true, data: { user: materials.data.user, state: materials.data.state }, bodies: [],
    nodes: fresh.map(item => ({ id: item.role + '.' + item.materialId, prompt: item.prompt })),
  }, signal);
  return fresh.flatMap((item, index) => texts[index]!.trim()
    ? [materialSnapshot(item.role, item.materialId, item.label, texts[index]!)] : []);
}
