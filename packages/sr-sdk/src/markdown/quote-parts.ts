type QuotePart = {start: number; end: number; part: 'quote-mark' | 'quote-text'};
const closingQuotes: Record<string, string> = {'“': '”', '‘': '’', '"': '"', "'": "'", '「': '」', '『': '』'};

function quoteParts(text: string): QuotePart[] {
  const marks: {index: number; close: string; opening: boolean; paired: boolean}[] = [];
  const stack: typeof marks = [];
  for (const match of text.matchAll(/[“”‘’"'「」『』]/g)) {
    const quote = match[0], index = match.index;
    const before = text[index - 1] ?? '', after = text[index + 1] ?? '';
    // Apostrophes within words (don't, it’s) are ordinary text even inside dialogue.
    if ((quote === "'" || quote === '’') && /[\p{Script=Latin}0-9]/u.test(before) && /[\p{Script=Latin}0-9]/u.test(after)) continue;
    const open = stack.at(-1);
    if (open?.close === quote) {
      open.paired = true;
      marks.push({index, close: quote, opening: false, paired: true});
      stack.pop();
    } else if (closingQuotes[quote]) {
      const straight = quote === '"' || quote === "'";
      if (straight && (!after || /\s/u.test(after) || /[0-9]/.test(before))) continue;
      const mark = {index, close: closingQuotes[quote], opening: true, paired: false};
      stack.push(mark);
      marks.push(mark);
    }
  }

  const parts: QuotePart[] = [];
  let depth = 0, cursor = 0;
  for (const mark of marks) {
    if (!mark.paired) continue;
    if (depth > 0 && cursor < mark.index) parts.push({start: cursor, end: mark.index, part: 'quote-text'});
    cursor = mark.index + 1;
    parts.push({start: mark.index, end: cursor, part: 'quote-mark'});
    depth += mark.opening ? 1 : -1;
  }
  return parts;
}

// Work on sanitized text nodes so punctuation, emphasis and component ownership survive.
export function markQuoteParts(root: ParentNode): void {
  let run: Text[] = [];
  function flush() {
    const nodes = run;
    run = [];
    const text = nodes.map(node => node.data).join('');
    const ranges = quoteParts(text);
    if (!ranges.length) return;
    let offset = 0, index = 0;
    for (const node of nodes) {
      const end = offset + node.length;
      let cursor = 0;
      const fragment = node.ownerDocument.createDocumentFragment();
      while (index < ranges.length && ranges[index]!.start < end) {
        const range = ranges[index]!;
        const from = Math.max(0, range.start - offset);
        const to = Math.min(node.length, range.end - offset);
        if (cursor < from) fragment.append(node.data.slice(cursor, from));
        const span = node.ownerDocument.createElement('span');
        span.dataset.mdPart = range.part;
        span.textContent = node.data.slice(from, to);
        fragment.append(span);
        cursor = to;
        if (range.end > end) break;
        index++;
      }
      if (cursor) {
        if (cursor < node.length) fragment.append(node.data.slice(cursor));
        node.replaceWith(fragment);
      }
      offset = end;
    }
  }

  function walk(parent: ParentNode) {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        run.push(child as Text);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (el.matches('pre,code,kbd,samp,q,style,script,template,[data-sr-slot],[data-md-part="task-marker"]')) {
        flush();
      } else if (el.matches('br,span,em,strong,b,i,u,s,del,small,sub,sup,mark,abbr,cite,a')) {
        walk(el);
      } else {
        flush();
        walk(el);
        flush();
      }
    }
  }
  walk(root);
  flush();
}
