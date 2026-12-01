import { renderTemplates, type MaterialBody, type TextNode } from '../../../../infrastructure/template-runtime/index.js';
import { languageNames, type AppLocale } from '@sillyrealms/sdk/locale';
import { narrativeForActivation } from '@sillyrealms/roleplay';
import type { StateService, StateViews } from '../../../../modules/state/service.js';
import type { World, WorldCard } from '../../../../modules/worlds/service.js';
import type { NarrativeHistoryMessage } from '../history/index.js';
import type { ContextMaterialDiagnostic } from '../../diagnostics.js';
import type { PreparedState } from './state-material.js';

export type MaterialSources = {
  locale: AppLocale;
  world: World;
  state: PreparedState;
  userCharacterId: string;
  inputText: string;
  history: readonly NarrativeHistoryMessage[];
  summary?: string;
};
export type NarrativeMaterials = ReturnType<typeof selectNarrativeMaterials>;
type Character = WorldCard['data']['characters'][number] & { enabled?: boolean };
type LoreEntry = NonNullable<WorldCard['data']['lorebook']>['entries'][number];
type LoadRule = NonNullable<Character['load']>;
type Conditions = Pick<StateService, 'evaluateWhen'>;

type LoadEvaluation = Pick<ContextMaterialDiagnostic, 'reason' | 'keywordMatch' | 'whenMatch'> & { active: boolean };

/** Keep the established case-sensitive, per-message keyword semantics and reuse these checks in diagnostics. */
export function evaluateLoad(rule: LoadRule, scan: readonly string[], views: StateViews, conditions: Conditions): LoadEvaluation {
  if (rule.mode === 'never') return { active: false, reason: 'never' };
  if (rule.mode !== undefined && !['always', 'on_mention'].includes(rule.mode)) return { active: false, reason: 'invalid_rule' };
  const checks: Pick<LoadEvaluation, 'keywordMatch' | 'whenMatch'> = {};
  if (rule.mode === 'on_mention') {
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
  if (rule.when !== undefined) {
    try {
      const result = conditions.evaluateWhen(rule.when, views);
      checks.whenMatch = { result };
      if (!result) return { active: false, reason: 'when_false', ...checks };
    } catch { return { active: false, reason: 'when_evaluation_failed', ...checks, whenMatch: { result: null, error: 'evaluation_failed' } }; }
  }
  return { active: true, reason: 'matched', ...checks };
}

/** Select material from captured author data; this function never reads or writes storage. */
export function selectNarrativeMaterials(input: MaterialSources, conditions: Conditions) {
  const { world, state, userCharacterId, history, inputText } = input;
  const { views, records, userName } = state;
  const scan = [input.summary ?? '', ...history.map(item => narrativeForActivation(item.text, item.role)), narrativeForActivation(inputText, 'user')];
  const diagnostics: { id: string; reason: string; path: string }[] = [];
  const selection: { characters: ContextMaterialDiagnostic[]; lore: ContextMaterialDiagnostic[] } = { characters: [], lore: [] };
  const active = (source: { id: string; enabled?: boolean; load?: LoadRule }, path: string,
    record: { target: ContextMaterialDiagnostic[]; name: string; role?: 'user' | 'character' }) => {
    const result: LoadEvaluation = source.enabled === false ? { active: false, reason: 'disabled' }
      : evaluateLoad(source.load ?? {}, scan, views, conditions);
    if (result.reason === 'invalid_rule' || result.reason === 'when_evaluation_failed') {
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
    .sort((a, b) => (a.entry.load?.order ?? 0) - (b.entry.load?.order ?? 0) || a.index - b.index);
  const bodies: MaterialBody[] = [];
  const activeCharacters: string[] = [];
  const roster = characters.map((character, index) => ({ character, index }))
    .sort((a, b) => (a.character.order ?? 0) - (b.character.order ?? 0) || a.index - b.index)
    .map(({ character, index }, position) => {
      const { id, name, avatar, prompt } = character;
      if (active(character, 'characters.' + id, { target: selection.characters, name, role: id === userCharacterId ? 'user' : 'character' })) {
        activeCharacters.push(id);
        if (prompt !== undefined) bodies.push({ group: 'characters', position, id: 'characters[' + index + '].prompt (id: ' + JSON.stringify(id) + ')', prompt });
      }
      return { id, name, ...(avatar === undefined ? {} : { avatar }) };
    });
  const entries = lore.map(({ entry, index }, position) => {
    bodies.push({ group: 'lore', position, id: 'lorebook.entries[' + index + '].prompt (id: ' + JSON.stringify(entry.id) + ')', prompt: entry.prompt });
    return { id: entry.id, ...(entry.title === undefined ? {} : { title: entry.title }) };
  });
  return {
    data: { system: { language: languageNames[input.locale] }, user: { id: userCharacterId, name: userName },
      characters: roster, lorebook: { entries }, state: records },
    resources: (world.resources ?? []).map(r => ({ id: r.id, type: r.type, prompt: r.prompt, ...(r.type === 'sprite' ? { characterId: r.characterId } : {}) })),
    bodies, context: { history, summary: input.summary ?? '' }, diagnostics, selection,
    activation: { lorebook: entries.map(entry => entry.id), characters: activeCharacters },
  };
}

export function renderMaterialNodes(materials: NarrativeMaterials, nodes: TextNode[],
  task: { input: string } | { goal: string }, signal?: AbortSignal) {
  const data = 'input' in task ? { ...materials.data, resources: materials.resources, user: { ...materials.data.user, input: task.input } }
    : { ...materials.data, session: { reply: { assist: { goal: task.goal } } } };
  return renderTemplates({ nodes, data, bodies: materials.bodies }, signal);
}
