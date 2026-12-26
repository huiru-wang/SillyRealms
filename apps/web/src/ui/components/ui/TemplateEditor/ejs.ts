export type EjsRange = {
  from: number;
  to: number;
  kind: 'output' | 'statement' | 'comment';
  unclosed: boolean;
};

// Only identify delimiters. Offsets are UTF-16 indices, as used by CodeMirror.
export function ejsRanges(source: string): EjsRange[] {
  const ranges: EjsRange[] = [];
  const delimiters = /<%%|%%>|<%[=_#-]?|[-_]?%>/g;
  let open: EjsRange | undefined;
  for (const match of source.matchAll(delimiters)) {
    const tag = match[0];
    if (tag === '<%%' || tag === '%%>') continue;
    if (tag.startsWith('<%')) {
      if (open) open.to = match.index;
      const kind = tag === '<%#' ? 'comment' : tag === '<%=' || tag === '<%-' ? 'output' : 'statement';
      open = { from: match.index, to: source.length, kind, unclosed: true };
      ranges.push(open);
    } else if (open) {
      open.to = match.index + tag.length;
      open.unclosed = false;
      open = undefined;
    }
  }
  return ranges;
}
