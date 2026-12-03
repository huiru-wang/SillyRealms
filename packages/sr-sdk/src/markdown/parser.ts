import {Marked} from 'marked';

// Preserve Marked's existing entities so HTML parsing decodes them exactly once.
// Literal angle brackets and quotes are still escaped before creating attributes.
const escapeAttribute=(value:string)=>value.replace(/[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
// This transient attribute distinguishes parser-produced markers from embedded author HTML.
export const taskAttribute = 'data-sr-task-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b=>b.toString(16).padStart(2,'0')).join('');
// GFM tasks are static content, never live form controls. Keep input forbidden.
export const markdown=new Marked({gfm:true,breaks:true,renderer:{
  checkbox:({checked})=>`<span ${taskAttribute}="${checked}" role="img" aria-label="${checked?'已完成':'未完成'}">${checked?'☑':'☐'}</span> `,
  image({href,title,text,tokens}){
    if(!/^sr-asset:/i.test(href))return false;
    // Package paths are raw Unicode text. Marked's default encodeURI would turn
    // these into percent escapes before our shared package parser sees them.
    const alt=tokens?this.parser.parseInline(tokens,this.parser.textRenderer):text;
    return `<img src="${escapeAttribute(href)}" alt="${escapeAttribute(alt)}"${title?` title="${escapeAttribute(title)}"`:''}>`;
  },
}});

