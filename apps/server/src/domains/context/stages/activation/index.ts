import type { MaterialBody } from '../../../../infrastructure/template-runtime/index.js';
import { languageNames, type AppLocale } from '@sillyrealms/sdk/locale';
import type { LoadedMaterial } from '../../../sessions/index.js';
import { narrativeResourceVariables, type World, type WorldCard } from '../../../worlds/index.js';
import type { NarrativeHistoryMessage } from '../history/index.js';
import type { ContextMaterialDiagnostic } from '../../diagnostics.js';
import type { PreparedState } from '../capture/state-material.js';

export type MaterialSources = {
  locale: AppLocale;
  world: World;
  state: PreparedState;
  userCharacterId: string;
  scanMessages: readonly string[];
  activeMaterial?: boolean;
  history: readonly NarrativeHistoryMessage[];
  summary?: string;
};
export type ContextMaterials = ReturnType<typeof selectContextMaterials>;
type Character = WorldCard['data']['characters'][number] & { enabled?: boolean };
type LoreEntry = NonNullable<WorldCard['data']['lorebook']>['entries'][number];
type LoadRule = NonNullable<Character['load']>;
export type DynamicMaterial = Pick<LoadedMaterial, 'materialId' | 'role'> & { label: string; prompt: string; order: number };

type LoadEvaluation = Pick<ContextMaterialDiagnostic, 'reason' | 'keywordMatch'> & { active: boolean };

function activationGroup(source: { load?: LoadRule }): number {
  return source.load?.mode === 'on_mention' ? 1 : 0;
}

/** Keep the established case-sensitive, per-message keyword semantics and reuse these checks in diagnostics. */
export function evaluateLoad(rule: LoadRule, scan: readonly string[], activeMaterial = true): LoadEvaluation {
  if (rule.mode === 'on_demand') return { active: false, reason: 'on_demand' };
  if (rule.mode === 'never') return { active: false, reason: 'never' };
  if (rule.mode !== undefined && !['always', 'on_mention'].includes(rule.mode)) return { active: false, reason: 'invalid_rule' };
  const checks: Pick<LoadEvaluation, 'keywordMatch'> = {};
  if (rule.mode === 'on_mention') {
    if (!activeMaterial) return { active: false, reason: 'activation_skipped' };
    if (!rule.keywords?.length || rule.keywords.some(keyword => !keyword)
      || (rule.keyword_logic !== undefined && !['any', 'all'].includes(rule.keyword_logic))) {
      return { active: false, reason: 'invalid_rule' };
    }
    const matches = new Map<string, boolean>();
    const matched = (keyword: string) => {
      if (!matches.has(keyword)) matches.set(keyword, scan.some(message => message.includes(keyword)));
      return matches.get(keyword)!;
    };
    const matchedKeywords = rule.keywords.filter(matched);
    const excludedKeywords = rule.exclude_keywords?.filter(matched) ?? [];
    const logic = rule.keyword_logic ?? 'any';
    const included = logic === 'all' ? matchedKeywords.length === rule.keywords.length : matchedKeywords.length > 0;
    checks.keywordMatch = { logic, matchedKeywords, excludedKeywords, result: !excludedKeywords.length && included };
    if (excludedKeywords.length) return { active: false, reason: 'excluded', ...checks };
    if (!included) return { active: false, reason: 'keyword_unmatched', ...checks };
  }
  return { active: true, reason: 'matched', ...checks };
}

/** Select material from captured author data; this function never reads or writes storage. */
export function selectContextMaterials(input: MaterialSources) {
  const { world, state, userCharacterId, history, scanMessages } = input;
  const { records, userName } = state;
  const diagnostics: { id: string; reason: string; path: string }[] = [];
  const selection: { characters: ContextMaterialDiagnostic[]; lore: ContextMaterialDiagnostic[] } = { characters: [], lore: [] };
  const active = (source: { id: string; enabled?: boolean; load?: LoadRule }, path: string,
    record: { target: ContextMaterialDiagnostic[]; name: string; role?: 'user' | 'character' }) => {
    const result: LoadEvaluation = source.enabled === false ? { active: false, reason: 'disabled' }
      : evaluateLoad(source.load ?? {}, scanMessages, input.activeMaterial);
    if (result.reason === 'invalid_rule') {
      diagnostics.push({ id: source.id, reason: result.reason, path });
    }
    const { active: matched, ...checks } = result;
    record.target.push({ id: source.id, name: record.name, ...(record.role ? { role: record.role } : {}),
      condition: { enabled: source.enabled !== false, load: structuredClone(source.load ?? {}) }, matched, ...checks });
    return matched;
  };
  // These values retain the validated author protocol inside the World domain object.
  const characters = world.characters as unknown as Character[];
  const lorebook = world.lorebook as unknown as { entries: LoreEntry[] } | null;
  const lore = (lorebook?.entries ?? []).map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => active(entry, 'lorebook.' + entry.id, { target: selection.lore, name: entry.title?.trim() || entry.id }))
    .sort((a, b) => activationGroup(a.entry) - activationGroup(b.entry)
      || (a.entry.load?.order ?? 0) - (b.entry.load?.order ?? 0) || a.index - b.index);
  const bodies: MaterialBody[] = [];
  const dynamic: DynamicMaterial[] = [];
  const entries = lore.flatMap(({ entry, index }) => {
    if (entry.load?.mode === 'on_mention') {
      dynamic.push({ role: 'lorebook', materialId: entry.id, label: entry.title?.trim() || entry.id,
        prompt: entry.prompt, order: entry.load.order ?? 0 });
      return [];
    }
    const position = bodies.length;
    bodies.push({ group: 'lore', position, id: 'lorebook.entries[' + index + '].prompt (id: ' + JSON.stringify(entry.id) + ')', prompt: entry.prompt });
    return [{ id: entry.id, ...(entry.title === undefined ? {} : { title: entry.title }) }];
  });
  const activeCharacters: string[] = [];
  const roster: {id:string; name:string; avatar?:string}[] = [];
  for (const { character, index } of characters.map((character,index) => ({character,index}))
    .sort((a, b) => activationGroup(a.character) - activationGroup(b.character)
      || (a.character.load?.order ?? 0) - (b.character.load?.order ?? 0) || a.index - b.index)) {
    const { id, name, avatar, prompt } = character;
    if (!active(character, 'characters.' + id, { target: selection.characters, name, role: id === userCharacterId ? 'user' : 'character' })) continue;
    activeCharacters.push(id);
    if (character.load?.mode === 'on_mention') {
      if (prompt) dynamic.push({ role: 'character', materialId: id, label: name, prompt, order: character.load?.order ?? 0 });
    } else {
      if (prompt !== undefined) bodies.push({ group: 'characters', position: roster.length, id: 'characters[' + index + '].prompt (id: ' + JSON.stringify(id) + ')', prompt });
      roster.push({ id, name, ...(avatar === undefined ? {} : { avatar }) });
    }
  }
  dynamic.sort((a,b) => a.order - b.order);
  return {
    data: { system: { language: languageNames[input.locale] }, user: { id: userCharacterId, name: userName },
      characters: roster, lorebook: { entries }, state: records },
    narrativeVariables: narrativeResourceVariables(world),
    dynamic, bodies, context: { history, summary: input.summary ?? '' }, diagnostics, selection,
    activation: { lorebook: lore.map(({entry}) => entry.id), characters: activeCharacters },
  };
}
