import {parse, type ChildNode, type Container} from 'postcss';

export const maxReadingStyleBytes = 256 * 1024;
const tags = 'p|h[1-6]|em|strong|del|s|blockquote|ul|ol|li|pre|code|table|thead|tbody|tr|th|td|img|hr|br|a';
const element = '(?:' + tags + '|\\.sr-task-marker)(?::(?:first-child|last-child|only-child|hover))?';
const selectorPattern = new RegExp('^' + element + '(?:(?:\\s*>\\s*|\\s+)' + element + ')*$');
const properties = /^(?:color|background-color|font(?:-family|-size|-weight|-style|-variant|-variant-numeric)|line-height|letter-spacing|word-spacing|text-(?:align|decoration|indent|transform|underline-offset)|white-space|overflow-wrap|word-break|list-style-type|border(?:-(?:collapse|spacing|radius|(?:width|style|color)|(?:top|right|bottom|left|inline-start|inline-end|block-start|block-end)(?:-(?:width|style|color))?))?|(?:margin|padding)(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?)$/;
const variable = /var\(\s*--(?:reading-(?:text|surface|muted|border|bg)|accent|sr-story-(?:text|surface|muted|line|accent|font-size))\s*\)/gi;
const colors = /(?:rgb|hsl)a?\([\d\s.,%/+\-]+\)/gi;

function fail(node: ChildNode, detail: string): never {
  throw new Error('CSS ' + (node.source?.start?.line ?? 1) + ':' + (node.source?.start?.column ?? 1) + ' — ' + detail);
}
function scopedSelector(input: string, node: ChildNode) {
  const selector = input.trim();
  if (selector === '.sr-markdown') return selector;
  const body = selector.replace(/^\.sr-markdown(?=[\s>])\s*/, '');
  const child = body.startsWith('>');
  const target = child ? body.slice(1).trim() : body;
  if (!selectorPattern.test(target)) fail(node, selector);
  return '.sr-markdown ' + (child ? '> ' : '') + target + ':where(:not([data-sr-slot], [data-sr-slot] *))';
}

/** Compile a reading stylesheet to local typography rules. Raw CSS never enters the DOM. */
export function compileReadingStyle(source: string): string {
  if (source.length > maxReadingStyleBytes || new TextEncoder().encode(source).byteLength > maxReadingStyleBytes)
    throw new Error('CSS > 256 KiB');
  const root = parse(source, {from: undefined});
  function rules(container: Container, theme = '', inMedia = false): string {
    const output: string[] = [];
    for (const node of container.nodes ?? []) {
      if (node.type === 'comment') continue;
      if (node.type === 'atrule' && !inMedia && node.name === 'media') {
        const mode = /^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/i.exec(node.params);
        if (mode) output.push(rules(node, ':root[data-theme="' + mode[1]!.toLowerCase() + '"] ', true));
        else if (/^\(\s*(?:min|max)-width\s*:\s*\d+(?:\.\d+)?(?:px|em|rem)\s*\)$/i.test(node.params))
          output.push('@media ' + node.params + '{' + rules(node, '', true) + '}');
        else fail(node, '@media ' + node.params);
        continue;
      }
      if (node.type !== 'rule') fail(node, node.type === 'atrule' ? '@' + node.name : node.type);
      const selectors = node.selectors.map(selector => theme + scopedSelector(selector, node));
      const declarations: string[] = [];
      for (const decl of node.nodes) {
        if (decl.type === 'comment') continue;
        if (decl.type !== 'decl') fail(decl, decl.type);
        const value = decl.value.replace(variable, 'color').replace(colors, 'color');
        if (!properties.test(decl.prop) || decl.important || !/^[\p{L}\p{N}\s.,#%/'"+-]+$/u.test(value))
          fail(decl, decl.prop + ': ' + decl.value);
        declarations.push(decl.prop + ':' + decl.value);
      }
      output.push(selectors.join(',') + '{' + declarations.join(';') + '}');
    }
    return output.join('\n');
  }
  return rules(root);
}
