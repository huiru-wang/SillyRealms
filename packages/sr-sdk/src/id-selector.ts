export type IdSelection = { ids: string[] | '*'; multiple: boolean };
const quoted = /^(?:"((?:[^"\\]|\\["'\\])*)"|'((?:[^'\\]|\\["'\\])*)')/u;

/** A small cursor shared by the literal-ID grammars. Each domain validates its own fields. */
export class SelectorCursor {
  rest: string;
  readonly invalid: () => never;

  constructor(source: string, invalid: () => never) {
    this.rest = source;
    this.invalid = invalid;
  }

  consume(token: string) {
    if (!this.rest.startsWith(token)) return false;
    this.rest = this.rest.slice(token.length).trimStart();
    return true;
  }

  stringKey(): string {
    const match = quoted.exec(this.rest);
    if (!match) return this.invalid();
    this.consume(match[0]);
    return (match[1] ?? match[2]!).replace(/\\(["'\\])/gu, '$1');
  }

  selection(valid: (id: string) => boolean): IdSelection {
    if (!this.consume('[')) return this.invalid();
    if (this.consume('*')) {
      if (!this.consume(']')) return this.invalid();
      return { ids: '*', multiple: true };
    }
    const ids = new Set<string>();
    let count = 0;
    do {
      const id = this.stringKey();
      if (!valid(id)) return this.invalid();
      ids.add(id);
      count++;
    } while (this.consume(','));
    if (!this.consume(']')) return this.invalid();
    return { ids: [...ids], multiple: count > 1 };
  }
}
