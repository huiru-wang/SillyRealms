import {compileReadingStyle} from './reading-style.js';

const roots = '.sr-markdown[data-sr-reading-root]';
const instanceToken = '\u0000';
const nodes = new WeakMap<Document, HTMLStyleElement>();
const fallbackObservers = new WeakMap<Document, MutationObserver>();
let fallbackTemplate: string | undefined;
const rootIds = new WeakMap<Element,string>();
let nextRoot = 0;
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
  let css = current.css;
  if (css && !('CSSScopeRule' in (doc.defaultView ?? window))) {
    fallbackTemplate ??= compileReadingStyle(current.source,'[data-sr-reading-id="'+instanceToken+'"]');
    css = Array.from(doc.querySelectorAll<HTMLElement>(roots), root => {
      const id = rootIds.get(root) ?? String(++nextRoot);
      rootIds.set(root,id);
      root.dataset.srReadingId = id;
      return fallbackTemplate!.replaceAll(instanceToken,id);
    }).join('\n');
    if (!fallbackObservers.has(doc)) {
      const observer = new MutationObserver(records => {
        const containsRoot = (n: Node) => n.nodeType === 1 &&
          ((n as Element).matches(roots) || !!(n as Element).querySelector(roots));
        if (records.some(record => [...record.addedNodes,...record.removedNodes].some(containsRoot))) applyReadingStyle(doc);
      });
      observer.observe(doc.body,{childList:true,subtree:true});
      fallbackObservers.set(doc,observer);
    }
  } else {
    fallbackObservers.get(doc)?.disconnect();
    fallbackObservers.delete(doc);
  }
  if (node.textContent !== css) node.textContent = css;
}
export function setReadingStyle(source: string) {
  if (source === current.source) return;
  const css = compileReadingStyle(source);
  current = {source, css};
  fallbackTemplate = undefined;
  applyReadingStyle(document);
  for (const listener of subscribers) listener();
}
export function receiveReadingStyle(data: {version?:unknown;source?:unknown}) {
  if (data.version !== 1 || typeof data.source !== 'string') return;
  try { setReadingStyle(data.source); } catch { /* Retain the last valid style. */ }
}
