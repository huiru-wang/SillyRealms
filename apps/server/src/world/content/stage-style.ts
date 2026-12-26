import postcss from 'postcss';
import selector from 'postcss-selector-parser';
import values from 'postcss-value-parser';
import {validatePackagePath} from '../../infra/files/package-path.js';

const properties=new Set(('background background-color background-image background-size background-position background-repeat '+
  'color font-family font-weight font-style line-height letter-spacing text-align text-shadow padding padding-inline padding-block '+
  'margin margin-inline margin-block border border-color border-radius box-shadow align-self max-width gap '+
  '--sr-world-width --sr-world-overlay --sr-world-font --sr-world-line-height --sr-world-letter-spacing').split(' '));
const attributes=new Set(['data-sr-stage','data-sr-story','data-sr-message','data-role','data-sr-sidebar','data-sr-reading-root']);
function invalid():never{throw Error('无效的舞台样式');}
function scope(input:string){
  const list=selector().astSync(input);
  return list.nodes.map(s=>{
    let theme='',body='';
    for(const [index,node] of s.nodes.entries()){
      if(node.type==='combinator'&&node.value===' '){body+=' ';continue;}
      if(node.type!=='attribute'||node.namespace||node.insensitive||node.operator&&node.operator!=='='||
        node.value&&!/^[a-z-]+$/.test(node.value))invalid();
      if(!index&&node.attribute==='data-theme'&&['light','dark'].includes(node.value??'')){
        theme=':root[data-theme="'+node.value+'"] ';continue;
      }
      if(!attributes.has(node.attribute)||node.attribute==='data-sr-stage'&&node.operator)invalid();
      body+='['+node.attribute+(node.value?'="'+node.value+'"':'')+']';
    }
    body=body.trim();
    if(!body)invalid();
    return theme+'[data-sr-stage] '+body.replace(/^\[data-sr-stage\]/,'').trim();
  }).join(',');
}
function local(path:string,relative:string,font:boolean){
  if(!relative||relative.startsWith('/')||/[\\%?#:]/.test(relative))invalid();
  const parts=path.split('/').slice(0,-1);
  for(const part of relative.split('/')){
    if(part==='.')continue;
    if(part==='..'){if(parts.length<=1)invalid();parts.pop();}
    else parts.push(part);
  }
  const result=validatePackagePath(parts.join('/'),'assets');
  if(!(font?/\.(woff2?|ttf|otf)$/i:/\.(png|webp|jpe?g|gif|avif)$/i).test(result))invalid();
  return result;
}
export function stageStyle(source:string,path:string){
  if(source.length>65536||/[\\<>]/.test(source))invalid();
  const root=postcss.parse(source),files=new Set<string>(),fonts=new Map<string,string>();
  root.walkComments(c=>{c.remove();});
  root.walkAtRules(rule=>{
    if(rule.name!=='font-face'||rule.params||rule.parent!==root||!rule.nodes)invalid();
    const name=rule.nodes.find(n=>n.type==='decl'&&n.prop==='font-family');
    if(name?.type!=='decl'||rule.nodes.filter(n=>n.type==='decl'&&n.prop==='font-family').length!==1||
      !rule.nodes.some(n=>n.type==='decl'&&n.prop==='src'))invalid();
    const family=name.value.replace(/^["']|["']$/g,'');
    if(!/^[a-zA-Z][\w-]*$/.test(family))invalid();
    if(!fonts.has(family))fonts.set(family,'sr-'+crypto.randomUUID());
  });
  root.walkRules(rule=>{
    if(rule.parent!==root)invalid();
    rule.selector=scope(rule.selector);
  });
  root.walkDecls(d=>{
    const font=d.parent?.type==='atrule';
    if(d.parent===root||d.important||!(font?['font-family','font-weight','font-style','src'].includes(d.prop):properties.has(d.prop)))invalid();
    const parsed=values(d.value);
    let urls=0;
    parsed.walk((n,_index,siblings)=>{
      if(n.type==='string'&&font&&d.prop==='src'&&siblings!==parsed.nodes&&/^(woff2?|truetype|opentype)$/.test(n.value))return;
      if(n.type==='function'){
        if(d.prop==='font-family'||d.prop==='--sr-world-font')invalid();
        if(n.value==='url'){
          if(!['src','background','background-image'].includes(d.prop)||n.nodes.length!==1)invalid();
          const child=n.nodes[0]!;
          if(child.type!=='word'&&child.type!=='string')invalid();
          const file=local(path,child.value,font);
          files.add(file);urls++;
          n.nodes=[{type:'string',quote:'"',value:'sr-asset://'+file.split('/').map(encodeURIComponent).join('/'),sourceIndex:0,sourceEndIndex:0}];
          return false;
        }
        if(!/^(rgba?|hsla?|linear-gradient|radial-gradient|calc|min|max|clamp|format|color-mix)$/.test(n.value))invalid();
      }else if((n.type==='string'||n.type==='word')&&(d.prop==='font-family'||d.prop==='--sr-world-font')){
        n.value=fonts.get(n.value)??n.value;
      }else if(n.type==='string'||n.type==='comment'||n.type==='word'&&!/^[\w.#%+-]+$/.test(n.value))invalid();
    });
    if(font&&d.prop==='src'&&!urls)invalid();
    if(font&&d.prop==='font-family'&&(parsed.nodes.length!==1||!Array.from(fonts.values()).includes(parsed.nodes[0]!.value)))invalid();
    d.value=parsed.toString();
    d.raws={};
  });
  if(files.size>64)invalid();
  return {style:root.toString(),files};
}
