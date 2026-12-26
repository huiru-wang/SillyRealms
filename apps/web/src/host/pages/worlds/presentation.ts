/** Author-declared user presentation; it is never implicit model context. */
export type Presentation =
  | { type: 'markdown'; text: string }
  | { type: 'component'; component: string };

/** Only the opening caller supplies public prose as a missing-preview fallback. */
export function resolvePresentation(presentation:Presentation|null|undefined, fallbackText?:string):Presentation|null {
  return presentation??(fallbackText===undefined?null:{type:'markdown',text:fallbackText});
}
