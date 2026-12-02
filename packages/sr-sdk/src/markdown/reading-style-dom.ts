import {compileReadingStyle} from './reading-style.js';

const nodes = new WeakMap<Document, HTMLStyleElement>();
let current = {source:'', css:''};
const subscribers = new Set<() => void>();

export function subscribeReadingStyle(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}
export function readingStyleSource() { return current.source; }

/** Each document owns its style element, outside author-controlled content. */
export function applyReadingStyle(doc: Document) {
  let node = nodes.get(doc);
  if (!node?.isConnected) {
    node = doc.createElement('style');
    doc.head.append(node);
    nodes.set(doc, node);
  }
  if (node.textContent !== current.css) node.textContent = current.css;
}
export function setReadingStyle(source: string) {
  if (source === current.source) return;
  const css = compileReadingStyle(source);
  current = {source, css};
  applyReadingStyle(document);
  for (const listener of subscribers) listener();
}
export function receiveReadingStyle(data: {version?:unknown;source?:unknown}) {
  if (data.version !== 1 || typeof data.source !== 'string') return;
  try { setReadingStyle(data.source); } catch { /* Retain the last valid style. */ }
}
