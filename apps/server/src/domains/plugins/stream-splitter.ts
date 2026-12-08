type Hit = { tag: string; text: string; payload: string; start: number; end: number };

const prefix = '<sr_ext_';
type Header = 'first' | 'name' | 'gap' | 'attribute' | 'equals' | 'value' | 'quoted' | 'afterQuote';
/** Offsets always refer to the provider text. Streaming needs no copy of hidden payloads. */
export class NarrativeSplitter {
  private tag = '';
  private candidate = '';
  private header?: Header;
  private name = '';
  private quote = '';
  private closing = '';
  private offset = 0;
  private start = 0;
  private payloadStart = 0;
  private surrogate = '';

  constructor(
    private readonly onBlock?: (
      tag: string,
      start: number,
      payloadStart: number,
      payloadEnd: number,
      end: number,
    ) => void,
  ) {}

  push(chunk: string): string {
    let visible = this.surrogate;
    this.surrogate = '';
    for (const char of chunk) {
      this.offset += char.length;
      if (char === '<' && this.header !== 'quoted') {
        if (!this.tag) visible += this.candidate;
        this.candidate = '<';
        this.header = undefined;
        continue;
      }
      if (!this.candidate) {
        if (!this.tag) visible += char;
        continue;
      }
      this.candidate += char;
      if (this.header) {
        if (char === '>' && ['name', 'gap', 'afterQuote'].includes(this.header)) {
          this.tag = 'sr_ext_' + this.name;
          this.closing = '</' + this.tag + '>';
          this.start = this.offset - this.candidate.length;
          this.payloadStart = this.offset;
          this.header = undefined;
          this.candidate = '';
          continue;
        }
        if (this.advanceHeader(char)) continue;
      } else {
        if (this.candidate === prefix) {
          this.header = 'first';
          this.name = '';
          continue;
        }
        if (prefix.startsWith(this.candidate)) continue;
        if (this.tag && this.candidate === this.closing) {
          this.onBlock?.(
            this.tag,
            this.start,
            this.payloadStart,
            this.offset - this.closing.length,
            this.offset,
          );
          this.tag = this.closing = this.candidate = '';
          continue;
        }
        if (this.tag && this.candidate[1] === '/' && this.closing[this.candidate.length - 1] === char)
          continue;
      }
      if (!this.tag) visible += this.candidate;
      this.candidate = '';
      this.header = undefined;
    }
    if (/[\uD800-\uDBFF]$/u.test(visible)) {
      this.surrogate = visible.slice(-1);
      visible = visible.slice(0, -1);
    }
    return visible;
  }
  private advanceHeader(char: string): boolean {
    switch (this.header) {
      case 'first':
        if (!/[a-z]/.test(char)) return false;
        this.header = 'name';
        this.name = char;
        return true;
      case 'name':
        if (/[a-z0-9_]/.test(char)) {
          this.name += char;
          return true;
        }
        if (!/\s/.test(char)) return false;
        this.header = 'gap';
        return true;
      case 'afterQuote':
        if (!/\s/.test(char)) return false;
        this.header = 'gap';
        return true;
      case 'gap':
        if (/\s/.test(char)) return true;
        if (!/[\w:-]/.test(char)) return false;
        this.header = 'attribute';
        return true;
      case 'attribute':
        if (/[\w:-]/.test(char)) return true;
        if (/\s/.test(char)) {
          this.header = 'equals';
          return true;
        }
        if (char !== '=') return false;
        this.header = 'value';
        return true;
      case 'equals':
        if (/\s/.test(char)) return true;
        if (char !== '=') return false;
        this.header = 'value';
        return true;
      case 'value':
        if (/\s/.test(char)) return true;
        if (char !== '"' && char !== "'") return false;
        this.header = 'quoted';
        this.quote = char;
        return true;
      case 'quoted':
        if (char === this.quote) this.header = 'afterQuote';
        return true;
      default:
        return false;
    }
  }
}

export function splitNarrative(text: string, tags?: ReadonlySet<string>) {
  const matches: Hit[] = [];
  const content = new NarrativeSplitter((tag, start, from, to, end) => {
    if (tags && !tags.has(tag)) return;
    matches.push({ tag, start, end, text: text.slice(start, end), payload: text.slice(from, to) });
  }).push(text);
  return { content, matches };
}
