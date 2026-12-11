import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { WorldCard } from '../worlds/index.js';
import type { ContextSnapshot } from './stages/capture/index.js';

/** The tool sees the same world revision, player and state as the prepared prompt. */
export function createMaterialSearch(snapshot: ContextSnapshot, signal: AbortSignal) {
  const { world, state, session } = snapshot;
  const characters = world.characters as unknown as WorldCard['data']['characters'];
  const lore = world.lorebook as unknown as WorldCard['data']['lorebook'];
  const entries = [
    ...characters.map(item => ({ ...item, name: item.name, kind: 'character' })),
    ...(lore?.entries ?? []).map(item => ({ ...item, name: item.title ?? item.id, kind: 'lorebook' })),
  ].filter(item => item.prompt && item.load?.mode !== 'never' && !('enabled' in item && item.enabled === false));
  return async (query: string) => {
    signal.throwIfAborted();
    const term = query.trim().toLowerCase();
    const hits = term ? entries.filter(item => [item.id, item.name, ...item.load?.keywords ?? []]
      .some(word => word.toLowerCase().includes(term))).slice(0, 8) : [];
    if (!hits.length) return '没有匹配的世界资料。';
    const texts = await renderTemplates({ materialOnly: true, bodies: [],
      data: { user: { id: session.userCharacterId, name: state.userName }, state: state.records },
      nodes: hits.map(item => ({ id: item.kind + '.' + item.id, prompt: item.prompt! })) }, signal);
    return hits.flatMap((item, i) => texts[i]?.trim() ? [item.name + '\n' + texts[i]] : []).join('\n\n') || '没有匹配的世界资料。';
  };
}
