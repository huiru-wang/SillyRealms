import type {Presentation} from './presentation.js';
import type {WorldDetail} from './api/worlds.js';

export type PreviewEntry={id:string;entry:string;title:string;surface?:'dialog'};

export function presentationPreview(presentation:Presentation|null|undefined,id:string,title:string,surface?:'dialog'):PreviewEntry|null {
  return presentation?.type==='component'?{id,entry:presentation.component,title,...(surface?{surface}:{})}:null;
}
export const PREVIEW_LIMIT=10;

export function previewContentIdentity(world:Pick<WorldDetail,'id'|'ui'|'publication'|'contentKey'>):string {
  return JSON.stringify([world.id,world.contentKey,world.publication.release.version,world.ui?.components??[]]);
}

/** First opened, first evicted. Revisiting or retrying never promotes an entry. */
export function retainPreview(entries:readonly PreviewEntry[],active:PreviewEntry|null):readonly PreviewEntry[] {
  if(!active)return entries;
  const index=entries.findIndex(item=>item.id===active.id);
  if(index<0)return [...entries.slice(-(PREVIEW_LIMIT-1)),active];
  const previous=entries[index]!;
  if(previous.entry===active.entry&&previous.title===active.title&&previous.surface===active.surface)return entries;
  return entries.map((item,i)=>i===index?active:item);
}
