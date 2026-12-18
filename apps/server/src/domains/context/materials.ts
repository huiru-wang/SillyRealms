import { renderTemplates } from '../../infrastructure/template-runtime/index.js';
import type { LoadedMaterial } from '../sessions/index.js';
import type { TemplateEnvironment } from './prepare.js';

export type MaterialCandidate = Pick<LoadedMaterial, 'kind' | 'id'> & {
  prompt: string;
  format: (body: string) => LoadedMaterial;
};

/** Replay saved material entries and append newly matched material once. */
export async function loadMatchedMaterials(
  refs: readonly { kind: string; id: string }[],
  dynamic: readonly MaterialCandidate[],
  environment: TemplateEnvironment,
  signal?: AbortSignal,
) {
  if (!dynamic.length) return [];
  const existing = new Set(refs.map((item) => item.kind + ':' + item.id));
  const fresh = dynamic.filter((item) => {
    const key = item.kind + ':' + item.id;
    if (existing.has(key)) return false;
    existing.add(key);
    return true;
  });
  if (!fresh.length) return [];
  const texts = await renderTemplates(
    {
      ...environment,
      scope: 'material',
      nodes: fresh.map((item) => ({ id: item.kind + '.' + item.id, prompt: item.prompt })),
    },
    signal,
  );
  return fresh.flatMap((item, index) => (texts[index]!.trim() ? [item.format(texts[index]!)] : []));
}
