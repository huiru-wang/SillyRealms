import {api, ApiError} from '../api';
import {readingStyleSource, setReadingStyle, subscribeReadingStyle} from '@sillyrealms/sdk/reading-style-dom';

export type ReadingStyleItem = {id:string; name:string; version:string};
type StyleFile = ReadingStyleItem & {source:string};
export type ReadingStyleCatalog = {items:ReadingStyleItem[]; invalid:{file:string;reason:string}[]};
const endpoint = 'v1/markdown-styles';
const key = 'sr.reading-style';
let selected = 'default', version = '', revision = 0;
const listeners = new Set<() => void>();

function commit(id: string, file?: StyleFile) {
  setReadingStyle(file?.source ?? '');
  selected = id;
  version = file?.version ?? '';
  for (const listener of listeners) listener();
}
export function subscribeSelection(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const selectedStyle = () => selected;
export const listReadingStyles = () => api<ReadingStyleCatalog>(endpoint);
export async function chooseReadingStyle(id: string, restore = false) {
  const request = ++revision;
  try {
    const file = id === 'default' ? undefined : await api<StyleFile>(endpoint+'/'+encodeURIComponent(id));
    if (request !== revision) return;
    commit(id,file);
    if (!restore) localStorage.setItem(key,id);
  } catch (error) {
    if (request !== revision) return;
    if (!restore) throw error;
    commit('default');
    if (error instanceof ApiError && [400,404,409,413].includes(error.status ?? 0) && localStorage.getItem(key) === id) localStorage.removeItem(key);
  }
}
export async function importReadingStyle(file: File) {
  const request = ++revision;
  const form = new FormData();
  form.append('file',file);
  const saved = await api<StyleFile>(endpoint+'/import',{method:'POST',body:form});
  if (request === revision) {
    commit(saved.id,saved);
    localStorage.setItem(key,saved.id);
  }
}
export function refreshReadingStyle(catalog: ReadingStyleCatalog) {
  const id = localStorage.getItem(key) || 'default';
  const item = catalog.items.find(entry => entry.id === id);
  if (id !== selected || (id !== 'default' && item?.version !== version)) void chooseReadingStyle(id,true);
}
export function initializeReadingStyle() {
  void chooseReadingStyle(localStorage.getItem(key) || 'default',true);
  window.addEventListener('storage',event => {
    if (event.key === key || event.key === null) void chooseReadingStyle(localStorage.getItem(key) || 'default',true);
  });
}
export function connectReadingStyle(port: MessagePort) {
  const send = () => port.postMessage({type:'reading-style',version:1,source:readingStyleSource()});
  send();
  return subscribeReadingStyle(send);
}
