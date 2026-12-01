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
  const body = '"use strict";\n' + template.source;
  try {
    parse(body, { ecmaVersion: 'latest' });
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
