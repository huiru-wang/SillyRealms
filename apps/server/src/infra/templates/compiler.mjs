// EJS owns tokenization, whitespace and escaping. Keep the generated append calls
// so the runtime can collect each node separately in a shared script realm.
import ejs from 'ejs';
import { parse } from 'acorn';

export const maxOutputBytes = 4 * 1024 * 1024;

const cache = new Map();
let size = 0;
export function compileTemplate(source) {
  const existing = cache.get(source);
  if (existing !== undefined) return existing;
  const template = new ejs.Template(source, { compileDebug: true });
  template.generateSource();
  let body = '"use strict";\n' + template.source;
  try {
    body = instrument(body,source,parse(body, { ecmaVersion: 'latest' }));
  } catch (error) {
    const lines = body.split('\n').slice(0, error.loc?.line);
    const mark = lines.findLastIndex(line => /^\s*; __line = \d+$/.test(line));
    const line = mark < 0 ? 1 : Number(lines[mark].split('=').at(-1));
    throw new SyntaxError('line ' + line + ': ' + error.message);
  }
  const weight = source.length + body.length;
  if (size + weight > 1024 * 1024 || cache.size >= 512) { cache.clear(); size = 0; }
  if (weight <= 1024 * 1024) { cache.set(source, body); size += weight; }
  return body;
}

// Transform only actual provider reads. Accessors for computed keys run once, in source order.
function instrument(body, source, tree) {
  const edits = [];
  let cursor=0;
  function visit(node,parent) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type==='CallExpression' && node.callee.name==='__append' && node.arguments.length===1) {
      const arg=node.arguments[0];
      if(arg.type!=='Literal') {
        edits.push([arg.start,arg.start,'__interpolate(()=>(']);
        edits.push([arg.end,arg.end,'))']);
      }
    }
    if (node.type==='MemberExpression' && !(parent?.type==='CallExpression' && parent.callee===node)
        && parent?.type!=='ChainExpression' && !node.optional) {
      const path=[];
      let root=node;
      while (root.type==='MemberExpression' && !root.optional) {
        path.unshift(root.computed ? '()=>('+body.slice(root.property.start,root.property.end)+')' : JSON.stringify(root.property.name));
        root=root.object;
      }
      if(root.name==='providers') {
        const at=source.indexOf('providers',cursor);
        const before=source.slice(0,Math.max(0,at));
        cursor=at<0?cursor:at+9;
        const optional=parent?.test===node || parent?.type==='LogicalExpression' && parent.left===node
          || parent?.type==='UnaryExpression' || ['==','===','!=','!=='].includes(parent?.operator)
          || parent?.optional || parent?.type==='ConditionalExpression' && parent.test===node;
        edits.push([node.start,node.end,'__read(['+path.join(',')+'],'+Boolean(optional)+','+before.split('\n').length+','+(before.length-before.lastIndexOf('\n'))+')']);
        return;
      }
    }
    for (const child of Object.values(node)) {
      if(Array.isArray(child)) child.forEach(x=>visit(x,node));
      else if(child && typeof child==='object') visit(child,node);
    }
  }
  visit(tree);
  for(const [start,end,replacement] of edits.sort((a,b)=>b[0]-a[0] || b[1]-a[1]))
    body=body.slice(0,start)+replacement+body.slice(end);
  return body;
}
