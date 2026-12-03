import parser from 'postcss-selector-parser';

const tags = new Set(('p br hr h1 h2 h3 h4 h5 h6 em strong del s blockquote ol ul li table thead tbody tr th td ' +
  'pre code a img div span section article header footer b i u small mark sub sup kbd samp var abbr cite q figure ' +
  'figcaption caption tfoot dl dt dd details summary').split(' '));
const attributes: Record<string, RegExp> = {
  'data-md-part': /^(task-list|task-marker|inline-code|quote-mark|quote-text)$/,
  'data-md-checked': /^(true|false)$/,
  'data-md-align': /^(left|center|right)$/,
  'data-md-language': /^[a-z0-9][a-z0-9.+#_-]{0,63}$/,
  open: /^$/,
};
const pseudoElements = new Set(['::first-line','::first-letter','::marker','::selection']);
const boundary = ':is([data-sr-slot],.sr-markdown)';

function simple(node: parser.Node): boolean {
  switch (node.type) {
    case 'tag': return !node.namespace && tags.has(node.value);
    case 'class': return node.value === 'sr-task-marker';
    case 'attribute': {
      const allowed = Object.hasOwn(attributes,node.attribute) && attributes[node.attribute];
      return !!allowed && !node.namespace && !node.insensitive &&
        (!node.operator || (node.operator === '=' && allowed.test(node.value ?? '')));
    }
    case 'pseudo': return !node.nodes?.length && /^:(first-child|last-child|only-child|hover|focus-visible)$/.test(node.value);
    default: return false;
  }
}

function validNode(node: parser.Node): boolean {
  if (simple(node)) return true;
  if (node.type === 'combinator') return [' ','>','+','~'].includes(node.value);
  if (node.type !== 'pseudo') return false;
  if ([':is',':not',':where'].includes(node.value))
    return node.nodes.length > 0 && node.nodes.every(item => item.nodes.length > 0 && item.nodes.every(simple));
  return /^:nth-(?:child|of-type)\(\s*(?:odd|even|[+-]?\d+|[+-]?\d*n(?:\s*[+-]\s*\d+)?)\s*\)$/i.test(node.toString());
}

/** The optional instance root supplies an equivalent bounded selector on older WebViews. */
export function readingSelector(input: string, theme: string, instanceRoot?: string) {
  if (/[\\/{};]/.test(input)) throw Error(input);
  const list = parser().astSync(input);
  if (list.nodes.length !== 1) throw Error(input);
  const parts = [...list.first.nodes];
  const explicitRoot = parts[0]?.type === 'class' && parts[0].value === 'sr-markdown';
  if (explicitRoot) parts.shift();
  let role = '';
  const attr = parts[0];
  if (attr?.type === 'attribute' && attr.attribute === 'data-md-role') {
    if (attr.namespace || attr.insensitive || (attr.operator && (attr.operator !== '=' || !/^(user|assistant)$/.test(attr.value ?? ''))))
      throw Error(input);
    role = attr.toString().trim();
    parts.shift();
  }
  const explicit = explicitRoot || !!role;
  const last = parts.at(-1);
  const pseudo = last?.type === 'pseudo' && pseudoElements.has(last.value) && !last.nodes?.length ? parts.pop()!.value : '';
  if (!explicit && !parts.length && !pseudo) throw Error(input);
  if (!parts.every(validNode)) throw Error(input);
  const first = parts[0];
  if (first?.type === 'combinator' && ![' ','>'].includes(first.value)) throw Error(input);
  if (parts.at(-1)?.type === 'combinator' || parts.some((part,i) => part.type === 'combinator' && parts[i+1]?.type === 'combinator')) throw Error(input);
  if (explicit && first && first.type !== 'combinator' && first.type !== 'pseudo') throw Error(input);
  const rootRelation = explicit && parts.find(part=>part.type === 'combinator');
  if (rootRelation && ['+','~'].includes(rootRelation.value)) throw Error(input);
  const suffix = parts.map(n=>n.toString()).join('');
  const space = !explicit && first?.type !== 'combinator' ? ' ' : '';
  const includeRoot = !explicit && !parts.length && !!pseudo;
  const root = (instanceRoot ?? '.sr-markdown[data-sr-reading-root]') + role;
  const subjectStart = parts.map(n=>n.type).lastIndexOf('combinator') + 1;
  const subject = parts.slice(subjectStart).find(n=>n.type === 'tag')?.value;
  if (instanceRoot) {
    const limit = ':where(:not('+instanceRoot+' '+boundary+','+instanceRoot+' '+boundary+' *))';
    const rootPseudo = includeRoot ? theme+root+pseudo+',' : '';
    return {scope:'', selector:rootPseudo+theme+root+space+suffix+limit+pseudo, subject};
  }
  const rootPseudo = includeRoot ? ':scope'+pseudo+',' : '';
  return {
    scope:'@scope ('+theme+root+') to ('+boundary+')',
    selector:rootPseudo+':scope'+role+space+suffix+pseudo,
    subject,
  };
}
