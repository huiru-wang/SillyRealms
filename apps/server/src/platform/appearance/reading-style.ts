import {parse, CssSyntaxError, type ChildNode, type Container} from 'postcss';
import valueParser from 'postcss-value-parser';
import {readingSelector} from './reading-selectors.js';

export const maxReadingStyleBytes = 256 * 1024;
const typography = new Set((
  'color background-color background-image font-family font-size font-weight font-style font-variant font-variant-numeric ' +
  'line-height letter-spacing word-spacing tab-size text-align text-indent text-transform text-underline-offset ' +
  'text-decoration text-decoration-line text-decoration-color text-decoration-style text-decoration-thickness ' +
  'white-space overflow-wrap word-break vertical-align list-style-type list-style-position width max-width inline-size ' +
  'max-inline-size height max-height object-fit box-shadow outline outline-offset outline-width outline-style outline-color'
).split(' '));
const border = /^border(?:-(?:collapse|spacing|radius|width|style|color|(?:top|right|bottom|left|inline(?:-start|-end)?|block(?:-start|-end)?)(?:-(?:width|style|color))?))?$/;
const spacing = /^(?:margin|padding)(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?$/;
const lengthUnit = /^(?:%|px|pt|pc|in|cm|mm|q|r?(?:em|ex|cap|ch|ic|lh)|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/i;
const localVariable = /^--md-[a-z][a-z0-9-]*$/;
const themeVariable = /^--(?:reading-(?:text|surface|muted|border|bg)|accent|sr-story-(?:text|surface|muted|line|accent|font-size))$/;
const functions = new Set(['var','rgb','rgba','hsl','hsla','color-mix','calc','min','max','clamp','linear-gradient','radial-gradient']);

function fail(node: ChildNode, detail: string): never {
  throw new Error('CSS ' + (node.source?.start?.line ?? 1) + ':' + (node.source?.start?.column ?? 1) + ' — ' + detail);
}

function allowedValue(prop: string, value: string) {
  if (!value || /[\\;{}<>@!\x00-\x08]/.test(value)) return false;
  function valid(nodes: valueParser.Node[], parent = '', depth = 0): boolean {
    if (depth > 20) return false;
    return nodes.every(n => {
      if (n.type === 'space') return true;
      if (n.type === 'div') return [',','/'].includes(n.value);
      if (n.type === 'word') {
        if (n.value === '/') return ['calc','min','max','clamp',''].includes(parent) && depth > 0;
        if (!/^[\p{L}\p{N}#.%+*-]+$/u.test(n.value)) return false;
        const unit = valueParser.unit(n.value);
        if (!unit || !unit.unit || prop === 'font-family') return true;
        return lengthUnit.test(unit.unit) || /^(?:deg|grad|rad|turn)$/i.test(unit.unit);
      }
      if (n.type === 'string') return !n.unclosed;
      if (n.type !== 'function' || n.unclosed) return false;
      const name = n.value.toLowerCase();
      if (!functions.has(name) && !(name === '' && ['calc','min','max','clamp',''].includes(parent) && depth > 0)) return false;
      if (name.endsWith('gradient') && prop !== 'background-image' && !localVariable.test(prop)) return false;
      if (name === 'var') {
        const args = n.nodes.filter(item=>item.type !== 'space');
        const variable = args[0];
        if (variable?.type !== 'word' || !(localVariable.test(variable.value) || themeVariable.test(variable.value))) return false;
        if (args.length > 1 && !(args[1]?.type === 'div' && args[1].value === ',')) return false;
      }
      return valid(n.nodes,name,depth+1);
    });
  }
  const nodes = valueParser(value).nodes;
  // CSS variables may also exist in author components. A gradient accepts only
  // colors/stops, so an inherited variable cannot introduce a resource load.
  if (prop === 'background-image' && value !== 'none' &&
      !nodes.every(n=>n.type === 'space' || (n.type === 'div' && n.value === ',') ||
        (n.type === 'function' && /^(linear|radial)-gradient$/i.test(n.value)))) return false;
  return valid(nodes);
}

/** Validate and serialize only local reading typography. No raw rule enters a frame. */
export function compileReadingStyle(source: string, instanceRoot?: string): string {
  if (source.length > maxReadingStyleBytes || new TextEncoder().encode(source).byteLength > maxReadingStyleBytes)
    throw new Error('CSS > 256 KiB');
  let root;
  try { root = parse(source,{from:undefined}); }
  catch (error) {
    if (error instanceof CssSyntaxError) throw Error('CSS '+error.line+':'+error.column+' — CSS 语法错误（'+error.reason+'）');
    throw error;
  }
  const variables = new Set<string>();
  function rules(container: Container, theme = '', inMedia = false): string {
    const output: string[] = [];
    for (const node of container.nodes ?? []) {
      if (node.type === 'comment') continue;
      if (node.type === 'atrule' && !inMedia && node.name === 'media' && node.nodes) {
        const mode = /^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/i.exec(node.params);
        if (mode) output.push(rules(node, ':root[data-theme="' + mode[1]!.toLowerCase() + '"] ', true));
        else if (node.params === 'print' || /^\(\s*(?:min|max)-width\s*:\s*\d+(?:\.\d+)?(?:px|em|rem)\s*\)$/i.test(node.params))
          output.push('@media ' + node.params + '{' + rules(node, '', true) + '}');
        else fail(node, '@media ' + node.params);
        continue;
      }
      if (node.type !== 'rule') fail(node, node.type === 'atrule' ? '@' + node.name : node.type);
      const declarations: string[] = [];
      const subjectTags = new Set<string>();
      for (const decl of node.nodes) {
        if (decl.type === 'comment') continue;
        if (decl.type !== 'decl') fail(decl, decl.type);
        if (localVariable.test(decl.prop)) variables.add(decl.prop);
        else if (!(typography.has(decl.prop) || border.test(decl.prop) || spacing.test(decl.prop)))
          fail(decl,'不支持的阅读样式属性 '+decl.prop);
        if (decl.important || !allowedValue(decl.prop,decl.value)) fail(decl,'不支持的排版值 '+decl.prop+': '+decl.value);
        if (['height','max-height','object-fit'].includes(decl.prop)) subjectTags.add('img');
        if (decl.prop.startsWith('outline')) subjectTags.add('a');
        declarations.push(decl.prop + ':' + decl.value);
      }
      const groups = new Map<string,string[]>();
      for (const input of node.selectors) {
        try {
          const {scope,selector,subject} = readingSelector(input,theme,instanceRoot);
          if (subjectTags.size && (subjectTags.size !== 1 || !subject || !subjectTags.has(subject))) fail(node,input);
          const group = groups.get(scope);
          if (group) group.push(selector);
          else groups.set(scope,[selector]);
        } catch { fail(node,'选择器或其目标元素不受支持 '+input); }
      }
      for (const [scope,selectors] of groups) {
        const rule = selectors.join(',')+'{'+declarations.join(';')+'}';
        output.push(scope ? scope+'{'+rule+'}' : rule);
      }
    }
    return output.join('\n');
  }
  const css = rules(root);
  if (!variables.size) return css;
  // A role-local variable should not be inherited by a nested independent document.
  const reset = Array.from(variables,name=>name+':initial').join(';');
  return ':where(.sr-markdown[data-sr-reading-root],[data-sr-slot]){'+reset+'}\n'+css;
}
