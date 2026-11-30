import { renderUserName } from '../../../../lib/prompt-template.js';
import type { StateDefinition } from '@sillyrealms/sdk/state-validation';
import type { StateViews } from '../../../../modules/state/service.js';

export const escapeMaterialText = (value: string) => value.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function stateRecord(field: StateDefinition, snapshot: StateViews[keyof StateViews], userName: string) {
  return {
    id: field.id,
    type: field.type,
    ...(Object.hasOwn(snapshot, field.id) ? { value: snapshot[field.id]! } : {}),
    description: renderUserName(field.description, userName),
    ...(field.rules ? { rules: Object.fromEntries(Object.entries(field.rules).map(([key, text]) =>
      [key, renderUserName(text, userName)])) } : {}),
  };
}
