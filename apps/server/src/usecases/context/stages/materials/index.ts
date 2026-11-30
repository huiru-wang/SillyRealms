import { languageNames, type AppLocale } from '@sillyrealms/sdk/locale';
import { systemVariableNames } from '../../../../modules/presets/service.js';
import { narrativeForActivation } from '@sillyrealms/roleplay';
import { validateStateSchema } from '@sillyrealms/sdk/state-validation';
import { AppError } from '../../../../errors.js';
import { parsePromptTemplate } from '../../../../lib/prompt-template.js';
import { AuthorTemplateError, parseAuthorTemplate, renderAuthorTemplate } from '../../../../lib/author-template.js';
import { readStateVariable, type StateRecords } from '../../lib/state-variable.js';
import type { StateService, StateViews } from '../../../../modules/state/service.js';
import type { CharacterSpriteCatalogItem, World, WorldCard } from '../../../../modules/worlds/service.js';
import type { NarrativeHistoryMessage } from '../history/index.js';
import type { ContextMaterialDiagnostic } from '../../diagnostics.js';
import { encodeMaterialJson, escapeMaterialText, stateRecord } from './state-material.js';

export type MaterialSources = {
  locale: AppLocale;
  world: World;
  views: StateViews;
  userCharacterId: string;
  inputText: string;
  history: readonly NarrativeHistoryMessage[];
  summary?: string;
  /** The prompt-visible catalog; callers pass an empty array when its node is disabled. */
  characterSpriteCatalog?: readonly CharacterSpriteCatalogItem[];
};
export type SystemVariableName = typeof systemVariableNames[number];
export type PromptVariable = { type: 'text'; value: string } | { type: 'messages'; value: readonly NarrativeHistoryMessage[] };
export type NarrativeMaterials = {
  variables: Record<SystemVariableName, PromptVariable>;
  activeRoots: string[];
  records: StateRecords;
  diagnostics: { id: string; reason: string; path: string }[];
  selection: { characters: ContextMaterialDiagnostic[]; lore: ContextMaterialDiagnostic[] };
};
type Character = WorldCard['data']['characters'][number] & { enabled?: boolean };
type LoreEntry = NonNullable<WorldCard['data']['lorebook']>['entries'][number];
type LoadRule = NonNullable<Character['load']>;
type Conditions = Pick<StateService, 'evaluateWhen'>;

const text = (value: string): PromptVariable => ({ type: 'text', value });

/** Author conditions run only when a compiled node consumes the material, once per candidate. */
const lazyText = (render: () => string): Extract<PromptVariable, { type: 'text' }> => {
  let value: string | undefined;
  return { type: 'text', get value() { return value ??= render(); } };
};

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
export function selectNarrativeMaterials(input: MaterialSources, conditions: Conditions): NarrativeMaterials {
  const { world, views, userCharacterId, history, inputText } = input;
  const scan = [input.summary ?? '', ...history.map(item => narrativeForActivation(item.text, item.role)), narrativeForActivation(inputText, 'user')];
  const diagnostics: NarrativeMaterials['diagnostics'] = [];
  const selection: NarrativeMaterials['selection'] = { characters: [], lore: [] };
  const active = (source: { id: string; enabled?: boolean; load?: LoadRule }, path: string,
    record?: { target: ContextMaterialDiagnostic[]; name: string; role?: 'persona' | 'character' }) => {
    const result: LoadEvaluation = source.enabled === false ? { active: false, reason: 'disabled' }
      : evaluateLoad(source.load ?? {}, scan, views, conditions);
    if (result.reason === 'invalid_rule' || result.reason === 'when_evaluation_failed') {
      diagnostics.push({ id: source.id, reason: result.reason, path });
    }
    if (record) selectionRecord(record, source, result);
    return result.active;
  };
  const selectionRecord = (record: { target: ContextMaterialDiagnostic[]; name: string; role?: 'persona' | 'character' },
    source: { id: string; enabled?: boolean; load?: LoadRule }, result: LoadEvaluation) => {
    const { active: matched, ...checks } = result;
    record.target.push({ id: source.id, name: record.name, ...(record.role ? { role: record.role } : {}),
      condition: { enabled: source.enabled !== false, load: structuredClone(source.load ?? {}) }, matched, ...checks });
  };
  // These values retain the validated author protocol inside the World domain object.
  const characters = world.characters as unknown as Character[];
  const userCharacter = characters.find(character => character.id === userCharacterId && character.user_selectable);
  if (!userCharacter) throw new AppError('INVALID_SESSION_CHARACTER');
  const userCharacterName = userCharacter.name;
  const userCharacterActive = active(userCharacter, 'characters.' + userCharacter.id, { target: selection.characters, name: userCharacter.name, role: 'persona' });
  const selected = characters.map((character, index) => ({ character, index }))
    .filter(({ character }) => character.id !== userCharacterId && active(character, 'characters.' + character.id, { target: selection.characters, name: character.name, role: 'character' }))
    .sort((a, b) => (a.character.order ?? 0) - (b.character.order ?? 0) || a.index - b.index);
  const lorebook = world.lorebook as unknown as { entries: LoreEntry[] } | null;
  const lore = (lorebook?.entries ?? []).map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => active(entry, 'lorebook.' + entry.id, { target: selection.lore, name: entry.title?.trim() || entry.id }))
    .sort((a, b) => (a.entry.load?.order ?? 0) - (b.entry.load?.order ?? 0) || a.index - b.index);
  const definition = world.stateDefinition;
  if (definition !== null) {
    try { validateStateSchema(definition, 'stored'); }
    catch { throw new AppError('INVALID_NARRATIVE_STATE'); }
  }
  const stateMaterial = (scope: keyof StateViews) => {
    const fields = (definition?.[scope] ?? []).filter(field =>
      active({ id: field.id, load: field.load }, 'state.' + scope + '.' + field.id));
    return fields.map(field => stateRecord(field, views[scope], userCharacterName));
  };
  const records = { message: stateMaterial('message'), session: stateMaterial('session'), global: stateMaterial('global') };
  const stateVariables = {
    'state.global': lazyText(() => JSON.stringify(records.global, null, 4)),
    'state.session': lazyText(() => JSON.stringify(records.session, null, 4)),
    'state.message': lazyText(() => JSON.stringify(records.message, null, 4)),
  };
  const renderAuthorText = (source: string) => parsePromptTemplate(source, ['user.name', 'state.global', 'state.session', 'state.message'] as const, 'author').map(segment => {
    if (segment.type === 'text') return segment.value;
    if (segment.type === 'variable') {
      if (segment.name === 'user.name') return userCharacterName;
      return stateVariables[segment.name].value;
    }
    return readStateVariable(segment, records);
  }).join('');
  const authorPrompt = (source: string, path: string) => {
    try {
      return escapeMaterialText(renderAuthorTemplate(parseAuthorTemplate(source), {
        evaluateCondition: expression => conditions.evaluateWhen(expression, views),
        renderText: renderAuthorText,
      }));
    } catch (error) {
      if (error instanceof AuthorTemplateError) {
        throw new AppError('INVALID_NARRATIVE_TEMPLATE', path + ': ' + error.message);
      }
      throw error;
    }
  };
  return {
    variables: {
      ...stateVariables,
      'system.language': text(languageNames[input.locale]),
      'user.name': text(userCharacterName),
      'persona.content': lazyText(() => userCharacterActive
        ? authorPrompt(userCharacter.content ?? '', 'characters[' + characters.indexOf(userCharacter) + '].content (id: ' + JSON.stringify(userCharacter.id) + ')')
        : ''),
      'characters.content': lazyText(() => selected.map(({ character, index }) =>
        authorPrompt(character.content ?? '', 'characters[' + index + '].content (id: ' + JSON.stringify(character.id) + ')'))
        .filter(Boolean).join('\n\n')),
      'world.lore': lazyText(() => lore.map(({ entry, index }) =>
        authorPrompt(entry.content, 'lorebook.entries[' + index + '].content (id: ' + JSON.stringify(entry.id) + ')')).join('\n\n')),
      'history.summary': text(input.summary ?? ''),
      'history.messages': { type: 'messages', value: history },
      'input.text': text(inputText),
      'characterSprite.catalog': text(input.characterSpriteCatalog?.length
        ? encodeMaterialJson({ userCharacterId, items: input.characterSpriteCatalog.map(({ characterId, characterName, spriteId, description }) =>
          ({ characterId, characterName, spriteId, description })) }) : ''),
    },
    records, activeRoots: records.message.filter(row => Object.hasOwn(row, 'value')).map(row => row.id),
    diagnostics, selection,
  };
}
