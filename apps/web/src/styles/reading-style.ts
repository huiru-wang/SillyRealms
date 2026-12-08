import {api, ApiError} from '../api';
import {readingStyleSource, setReadingStyle, subscribeReadingStyle} from '@sillyrealms/sdk/reading-style-dom';

export type ReadingStyleItem = {id:string; name:string; version:string};
export type ReadingStyleFile = ReadingStyleItem & {source:string};
export type ReadingStyleCatalog = {items:ReadingStyleItem[]; invalid:{file:string;reason:string}[]};
const endpoint = 'v1/markdown-styles';
const key = 'sr.v34.reading-style';
let selected = 'default', version = '', revision = 0;
let nextRevision = 0;
// A ZIP reserves its place in selection order, but only claims it if it contains reading.css.
export const reserveReadingSelection = () => ++nextRevision;
const listeners = new Set<() => void>();

function commit(id: string, file?: ReadingStyleFile) {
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
  const request = reserveReadingSelection();
  revision = request;
  try {
    const file = id === 'default' ? undefined : await api<ReadingStyleFile>(endpoint+'/'+encodeURIComponent(id));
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
export function applyImportedReadingStyle(file: ReadingStyleFile, request: number) {
  if (request < revision) return;
  revision = request;
  commit(file.id, file);
  localStorage.setItem(key, file.id);
}

export async function importReadingStyle(file: File) {
  const request = reserveReadingSelection();
  revision = request;
  const form = new FormData();
  form.append('file',file);
  const saved = await api<ReadingStyleFile>(endpoint+'/import',{method:'POST',body:form});
  applyImportedReadingStyle(saved, request);
}
export async function deleteReadingStyle(id: string) {
  try {
    await api(endpoint + '/' + encodeURIComponent(id), {method:'DELETE'});
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  if (selected === id) await chooseReadingStyle('default');
  else if (localStorage.getItem(key) === id) localStorage.removeItem(key);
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
