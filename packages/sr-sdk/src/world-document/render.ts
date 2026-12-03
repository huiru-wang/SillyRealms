import {markQuoteParts} from '../markdown/quote-parts.js';
import {publicationLink} from './publication-link.js';
import DOMPurify from 'dompurify';
import {markdown, taskAttribute} from '../markdown/parser.js';
import {parseSRAssetBaseUrl, resolveSRAssetUrl, validatePackagePath} from '../asset-url.js';

type Profile='document'|'message'|'releaseNotes';
const properties=new Set(['color','background-color','font-size','font-family','font-weight','font-style','line-height','text-align','text-decoration','letter-spacing','white-space','word-break','overflow-wrap','display','margin','margin-top','margin-bottom','margin-left','margin-right','padding','padding-top','padding-bottom','padding-left','padding-right','border','border-color','border-width','border-style','border-radius','max-width','min-width','width','height','opacity','box-sizing','vertical-align','list-style-type','text-indent']);
const forbidden=['script','iframe','object','embed','form','input','button','select','textarea','link','meta','base','svg','math','video','audio','source'];
// Keep the one package scheme through sanitization so the attribute pass can resolve it.
// Unknown schemes remain forbidden; no sanitizer hooks or global configuration are used.
const allowedURI=/^(?:(?:https?|mailto|sr-asset):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

// CSSOM parses declarations before the whitelist is applied. Values containing escapes,
// resource functions, variables or other functions are excluded even in isolated documents.
function declarations(style:CSSStyleDeclaration):{css:string;removed:boolean} {
  const output:string[]=[];
  for(const name of Array.from(style)){
    const value=style.getPropertyValue(name);
    if(!properties.has(name)||/[\\@;{}]/.test(value)||style.getPropertyPriority(name))continue;
    const remainder=value.replace(/(?:rgba?|hsla?)\([\d\s.,%/+\-]+\)/gi,'');
    if(/[()]/.test(remainder)||!/^[-\w\s.,#%/+'"!]+$/u.test(remainder))continue;
    output.push(`${name}:${value}`);
  }
  return {css:output.join(';'),removed:output.length<style.length};
}
function cleanStylesheet(text:string):{css:string;removed:boolean} {
  try {
    const sheet=new CSSStyleSheet();sheet.replaceSync(text);
    let removed=text.includes('@');
    const css=Array.from(sheet.cssRules).flatMap(rule=>{
      if(rule.type!==CSSRule.STYLE_RULE){removed=true;return [];}
      const item=rule as CSSStyleRule;
      const safe=declarations(item.style);removed ||= safe.removed;
      return safe.css?[`${item.selectorText}{${safe.css}}`]:[];
    }).join('\n');
    return {css,removed:removed||!!text.trim()&&!css};
  } catch {return {css:'',removed:!!text.trim()};}
}
function safeUrl(value:string,kind:'link'|'image',assetBaseUrl?:string|null):boolean {
  const v=value.trim();
  if(!v||/[\u0000-\u0020\u007f]/.test(v))return false;
  if(kind==='link' && (v.startsWith('#')||v.startsWith('/')&&!v.startsWith('//')))return true;
  try {
    const url=new URL(v,document.baseURI);
    if(kind==='link')return ['http:','https:','mailto:'].includes(url.protocol);
    if(url.protocol==='https:')return true;
    if(!assetBaseUrl)return false;
    const base=parseSRAssetBaseUrl(assetBaseUrl);
    if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname)||url.username||url.password)return false;
    validatePackagePath(decodeURIComponent(url.pathname.slice(base.pathname.length)),'assets');
    return true;
  }catch{return false;}
}
let nextStyleId = 0;

function markCode(root: ParentNode) {
  for (const code of root.querySelectorAll('code')) {
    if (!code.closest('pre')) code.dataset.mdPart = 'inline-code';
    else if (code.parentElement?.tagName === 'PRE') {
      const language = Array.from(code.classList).find(name=>/^language-[a-z0-9][a-z0-9.+#_-]{0,63}$/i.test(name));
      if (language) code.parentElement.dataset.mdLanguage = language.slice(9).toLowerCase();
    }
  }
}

export function renderWorldDocument(source:string,options:{profile:Profile;slots?:ReadonlySet<string>;assetBaseUrl?:string|null}):{html:string;head:string;css:string;full:boolean;removedStyles:boolean;assetErrors:string[]} {
  const full=/^\s*(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(source);
  const parsed=full?source:String(markdown.parse(source,{async:false,breaks:true}));
  if (options.profile === 'releaseNotes') {
    const fragment = DOMPurify.sanitize(parsed, {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: ['p','br','strong','em','del','ul','ol','li','code','pre','blockquote','h1','h2','h3','h4','a','hr'],
      ALLOWED_ATTR: ['href','title'], ALLOW_DATA_ATTR: false,
    });
    for (const link of fragment.querySelectorAll('a')) {
      const href = publicationLink(link.getAttribute('href') ?? undefined);
      if (href) { link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      else link.removeAttribute('href');
    }
    const container = document.createElement('div');
    markCode(fragment);
    markQuoteParts(fragment);
    container.append(fragment);
    return {html:container.innerHTML, head:'', css:'', full:false, removedStyles:false, assetErrors:[]};
  }
  // Keep style only long enough to parse it with CSSOM. Author metadata and executable content never survive.
  const purified=DOMPurify.sanitize(parsed,{WHOLE_DOCUMENT:full,ADD_TAGS:options.profile==='document'?['style']:[],FORBID_TAGS:options.profile==='document'?forbidden:[...forbidden,'style'],FORBID_ATTR:['srcdoc','srcset'],ALLOWED_URI_REGEXP:allowedURI});
  const doc=new DOMParser().parseFromString(purified,'text/html');
  for(const el of Array.from(doc.querySelectorAll('[data-sr-markdown="true"]'))){
    if(el.closest('pre,code,style,script'))continue;
    // Marked may already have parsed block children of an HTML block. Expand only
    // remaining text nodes, preserving those children and treating nested marked
    // containers independently.
    for(const node of Array.from(el.childNodes)){
      if(node.nodeType!==Node.TEXT_NODE||!node.textContent?.trim())continue;
      const html=String(markdown.parse(node.textContent,{async:false,breaks:true}));
      const template=doc.createElement('template');
      template.innerHTML=DOMPurify.sanitize(html,{FORBID_TAGS:[...forbidden,'style'],FORBID_ATTR:['srcdoc','srcset'],ALLOWED_URI_REGEXP:allowedURI});
      node.replaceWith(template.content);
    }
  }
  let removedStyles=false;
  const assetErrors:string[]=[];
  const seenSlots=new Set<string>();
  const inlineRules: string[] = [];
  const tasks: Array<{element:Element; checked:string}> = [];
  for(const el of Array.from(doc.querySelectorAll('*'))){
    const task = el.getAttribute(taskAttribute);
    if (el.tagName === 'SPAN' && (task === 'true' || task === 'false')) tasks.push({element:el,checked:task});
    el.classList.remove('sr-task-marker','sr-markdown','sr-message-markdown');
    if (!el.classList.length) el.removeAttribute('class');
    for(const attr of Array.from(el.attributes)){
      const name=attr.name.toLowerCase();
      if(name.startsWith('data-sr-') || name.startsWith('data-md-')){
        if(name==='data-sr-slot' && options.slots?.has(attr.value) && !seenSlots.has(attr.value)){seenSlots.add(attr.value);continue;}
        el.removeAttribute(attr.name);
      }
    }
    if(el.hasAttribute('style')){
      const original=el.getAttribute('style')??'';const safe=declarations((el as HTMLElement).style);
      removedStyles ||= safe.removed || (!!original.trim() && !(el as HTMLElement).style.length);
      el.removeAttribute('style');
      if(safe.css){
        const id = String(++nextStyleId);
        el.setAttribute('data-sr-inline',id);
        inlineRules.push('[data-sr-inline="'+id+'"]{'+safe.css+'}');
      }
    }
    if(el.hasAttribute('href')){
      if(!safeUrl(el.getAttribute('href')??'','link'))el.removeAttribute('href');
      else {el.setAttribute('target','_blank');el.setAttribute('rel','noopener noreferrer');}
    }
    if(el.hasAttribute('src')){
      const value=el.getAttribute('src')??'';
      if(/^sr-asset:/i.test(value.trim())){
        try {
          if(el.tagName!=='IMG')throw Error('此位置不支持包内资源');
          el.setAttribute('src',resolveSRAssetUrl(value,options.assetBaseUrl)!);
        }catch(error){
          el.removeAttribute('src');
          const reason=error instanceof Error?error.message:'包内图片地址无效';
          if(assetErrors.length<3&&!assetErrors.includes(reason))assetErrors.push(reason);
        }
      }
      if(el.hasAttribute('src')&&!safeUrl(el.getAttribute('src')??'','image',options.assetBaseUrl))el.removeAttribute('src');
    }
    const align = el.getAttribute('align')?.toLowerCase();
    if ((el.tagName==='TH' || el.tagName==='TD') && align && ['left','center','right'].includes(align))
      el.setAttribute('data-md-align',align);
    el.removeAttribute('srcset');
  }
  for (const {element,checked} of tasks) {
    element.classList.add('sr-task-marker');
    element.setAttribute('data-md-part','task-marker');
    const item = element.closest('li');
    if (item) {
      item.dataset.mdChecked = checked;
      item.parentElement?.setAttribute('data-md-part','task-list');
    }
  }
  markCode(doc.body);
  markQuoteParts(doc.body);
  const inlineCSS = inlineRules.length ? '@layer sr-prose-inline{'+inlineRules.join('')+'}' : '';
  let authorCSS='';
  if(options.profile==='document'){
    authorCSS=Array.from(doc.querySelectorAll('style')).map(el=>{const result=cleanStylesheet(el.textContent??'');removedStyles ||= result.removed;return result.css;}).filter(Boolean).join('\n');
  }
  doc.querySelectorAll('style').forEach(el=>el.remove());
  const css = (authorCSS ? '@layer sr-prose-author{'+authorCSS+'}' : '') + inlineCSS;
  // Only the static iframe embeds CSS as HTML. React attaches the same CSS as text.
  const head = css ? '<style>'+css.replaceAll('<','\\3c ')+'</style>' : '';
  return {html:doc.body.innerHTML,head,css,full,removedStyles,assetErrors};
}


/** Refresh only platform task labels; keep author HTML and mounted components intact. */
export function localizeDocumentTasks(root: ParentNode, completed: string, incomplete: string): void {
  for (const element of root.querySelectorAll('.sr-task-marker[role="img"]')) {
    element.setAttribute('aria-label', element.textContent === '☑' ? completed : incomplete);
  }
}
