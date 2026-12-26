import type {Presentation} from './presentation.js';
import {WorldDocument} from './WorldDocument.js';
import {resolvePresentation} from './presentation.js';

/** Component presentations are mounted by the detail's persistent preview pool. */
export function WorldPresentation({presentation,title,emptyText,fallbackText}:{
  presentation:Presentation|null|undefined;title:string;emptyText?:string;fallbackText?:string;
}) {
  const value=resolvePresentation(presentation,fallbackText);
  if(!value)return emptyText?<p>{emptyText}</p>:null;
  return value.type==='markdown'?<WorldDocument title={title} content={value.text}/>:null;
}
