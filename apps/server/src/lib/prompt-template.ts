import { parseContextReference, type ContextReference } from '@sillyrealms/sdk/context-reference';
import { parseLorebookReference, type LorebookReference } from '@sillyrealms/sdk/lorebook-reference';
import { parseCharacterReference, type CharacterReference } from '@sillyrealms/sdk/character-reference';
import { parseStateReference, type StateReference } from '@sillyrealms/sdk/state-reference';
export type { StateReference } from '@sillyrealms/sdk/state-reference';
import { AppError } from '../errors.js';

export const invalidUserNameReference = /\{\{\s*user\s*\}\}/u;
export const userNameReferenceHint = '请使用 {{user.name}} 引用所选角色的姓名';

export function renderUserName(source: string, name: string): string {
  return source.replaceAll('{{user.name}}', () => name);
}

type Segment<Name extends string> = { type: 'text'; value: string } | { type: 'variable'; name: Name } | StateReference;

type VariableSpan<Name> = (name: Name, start: number, end: number) => void;
type PresetReference = CharacterReference | ContextReference | LorebookReference;

export function parsePromptTemplate<Name extends string>(prompt: string, names: readonly Name[], mode: 'author'): Segment<Name>[];
export function parsePromptTemplate<Name extends string>(prompt: string, names: readonly Name[], mode?: 'preset' | 'author', onVariable?: VariableSpan<Name>): (Segment<Name> | PresetReference)[];
export function parsePromptTemplate<Name extends string>(
  prompt: string, names: readonly Name[], mode: 'preset' | 'author' = 'preset', onVariable?: VariableSpan<Name>,
): (Segment<Name> | PresetReference)[] {
  const segments: (Segment<Name> | PresetReference)[] = [];
  let literal = '';
  const flush = () => {
    if (literal) segments.push({ type: 'text', value: literal });
    literal = '';
  };
  for (let index = 0; index < prompt.length;) {
    if (mode === 'preset' && prompt[index] === '\\') {
      if (prompt[index + 1] === '\\') { literal += '\\'; index += 2; continue; }
      if (prompt.startsWith('{{', index + 1)) { literal += '{{'; index += 3; continue; }
    }
    if (!prompt.startsWith('{{', index)) { literal += prompt[index++]!; continue; }
    const start = index;
    index += 2;
    const selectorPrefix = mode === 'preset' ? /\s*(?:state\.|(?:characters|lorebook\.entries)\s*\[)/uy : /\s*state\./uy;
    selectorPrefix.lastIndex = index;
    // A quoted ID or key may contain the template delimiters themselves.
    const quotedKeys = selectorPrefix.test(prompt);
    let quote = '';
    while (index < prompt.length) {
      const ch = prompt[index]!;
      if (quote) {
        if (ch === '\\') { index += 2; continue; }
        if (ch === quote) quote = '';
      } else if (quotedKeys && (ch === "'" || ch === '"')) quote = ch;
      else if (prompt.startsWith('}}', index) || prompt.startsWith('{{', index)) break;
      index++;
    }
    if (!prompt.startsWith('}}', index)) {
      if (mode === 'preset') throw new AppError('INVALID_NARRATIVE_TEMPLATE', '系统变量缺少结束标记 }}');
      literal += prompt.slice(start, index);
      continue;
    }
    const rawName = prompt.slice(start + 2, index);
    const name = rawName.trim();
    index += 2;
    if (name === 'user') throw new AppError('INVALID_NARRATIVE_TEMPLATE', userNameReferenceHint);
    const builtin = names.find(candidate => candidate === (mode === 'preset' ? name : rawName));
    if (builtin !== undefined) {
      flush();
      segments.push({ type: 'variable', name: builtin });
      onVariable?.(builtin, start, index);
    } else if (name.startsWith('state.') && !['state.global', 'state.session', 'state.message'].includes(name)) {
      try { flush(); segments.push(parseStateReference(name)); }
      catch { throw new AppError('INVALID_NARRATIVE_TEMPLATE', '状态变量路径无效：' + name); }
    } else if (mode === 'preset' && /^(characters|context|lorebook)(?:$|[.\[])/u.test(name)) {
      try {
        flush();
        segments.push(name.startsWith('context') ? parseContextReference(name)
          : name.startsWith('lorebook') ? parseLorebookReference(name) : parseCharacterReference(name));
      } catch (error) { throw new AppError('INVALID_NARRATIVE_TEMPLATE', (error as Error).message); }
    } else if (mode === 'author') literal += prompt.slice(start, index);
    else throw new AppError('INVALID_NARRATIVE_TEMPLATE', '未知系统变量：' + (name || '空名称'));
  }
  flush();
  return segments;
}
