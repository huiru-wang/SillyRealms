import { api, json } from './request.js';

import type {Provider} from './presets.js';
export type {Definition,Node as Instruction} from './presets.js';
import type {Definition} from './presets.js';
export type Summary = { id: string; name: string; updatedAt: number; source: string; isDefault?: boolean };
export function presetOwner(source: string) {
  return source==='user'||source==='system'?undefined:source;
}
export function presetLabel(item: Summary) {
  const owner = presetOwner(item.source);
  return owner ? item.name + ' · ' + owner : item.name;
}
export type Detail = Omit<Summary, 'id' | 'name'> & {
  definition: Definition;
  revision: number;
  referenceCount: number;
  restorable: boolean;
  deletable: boolean;
};
export type Extensions = { providers: Provider[] };
export const base = '/agent-definitions';
export const presetOptionsPath = base + '/options?limit=100';
export function itemPath(id: string) {

  return base + '/items/' + encodeURIComponent(id);
}
export function resetDefinition(original: Detail) {
  return api<Detail>(itemPath(original.definition.id) + '/reset', {
    method: 'POST',
    body: json({ expectedRevision: original.revision, expectedReferenceCount: original.referenceCount }),
  });
}
export function saveDefinition(definition: Definition, original?: Detail, copy = false) {
  const method = original && !copy ? 'PUT' : 'POST';
  const path = original ? itemPath(original.definition.id) + (copy ? '/copy' : '') : base;
  const body = json({
    definition,
    ...(method === 'PUT'
      ? { expectedRevision: original!.revision, expectedReferenceCount: original!.referenceCount }
      : {}),
  });
  return api<Detail>(path, { method, body });
}
