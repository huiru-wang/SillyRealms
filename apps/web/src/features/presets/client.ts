import { api, json } from '../../api.ts';

export type Instruction = { id: string; name?: string; enabled?: boolean; content: string };
export type Definition = {
  id: string;
  name: string;
  instructions: Instruction[];
  context: { maxContextTokens: number; maxOutputTokens: number; summaryPrompt?: string };
  contextProviders: string[];
  tools: string[];
};
export type Summary = { id: string; name: string; updatedAt: number; isDefault: boolean; editable: boolean };
export type Detail = Omit<Summary, 'id' | 'name'> & {
  definition: Definition;
  revision: number;
  referenceCount: number;
};
export type Extensions = { providers: { id: string; variables: string[] }[]; tools: { id: string }[] };
export type Preview = {
  groups: { name: string; messages: { role: string; content: string }[]; tokens: number }[];
  toolTokens: number;
  totalTokens: number;
  remainingTokens: number;
  needsSummary: boolean;
};
export const base = 'v1/agent-definitions';
export function itemPath(id: string) {
  const safe = id === '.' || id === '..' || id.startsWith('~') ? '~' + id : id;
  return base + '/items/' + encodeURIComponent(safe);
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
export function preview(definition: Definition, sessionId: string, input: string, signal: AbortSignal) {
  return api<Preview>(base + '/preview', { method: 'POST', body: json({ definition, sessionId, input }), signal });
}
