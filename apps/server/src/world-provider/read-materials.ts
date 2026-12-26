import {worldProviderId} from '@sillyrealms/contracts/plugin';
import {isDeepStrictEqual} from 'node:util';
import {dump} from 'js-yaml';
import {z} from 'zod';
import type {ToolCandidate,ToolResult} from '../platform/agent/provider.js';
import {key,format,type Material} from './materials.js';

const instructions={
  "purpose": "Read Lorebook entries on demand.",
  "usage": [
    "Use each entry's description to decide whether its content is needed for the current turn.",
    "Read relevant entries before responding, unless their content is already in context.",
    "Request multiple entries in one call using their exact IDs."
  ]
};
const parameters={
  "type": "object",
  "properties": {
    "ids": {
      "type": "array",
      "description": "Exact IDs from available_materials, in the desired order.",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1
    }
  },
  "required": [
    "ids"
  ],
  "additionalProperties": false
} as const;
export const description={name:'read_materials',title:'读取世界资料',description:'根据条目描述判断本轮需要哪些世界书资料，按 ID 读取正文。'};
const query=z.strictObject({ids:z.array(z.string().refine(s=>!!s.trim())).min(1)});
export function reader(items:Material[]):ToolCandidate[] {
  if(!items.length)return [];
  const byId=new Map(items.map(i=>[i.id,i]));
  if(byId.size!==items.length||items.some(i=>i.kind!=='lorebook'||!i.load?.description?.trim()||i.load.mode!=='on_demand'))throw Error('BAD_CATALOG');
  const catalog=items.map(({id,name,load})=>({id,name,description:load!.description}));
  function result(raw:unknown):ToolResult{
    const {ids}=query.parse(raw);
    const references:{source:string;ref_id:string}[]=[],text:string[]=[];
    const data=ids.map(id=>{
      const entry=byId.get(id);
      if(!entry?.prompt.trim()){
        const missing={id,status:'unavailable'};
        text.push(JSON.stringify(missing));
        return missing;
      }
      references.push({source:worldProviderId,ref_id:key(entry)});
      text.push(format(entry,entry.prompt));
      return {id,status:'ok',content:entry.prompt};
    });
    const count=references.length;
    return {text:text.join('\n\n'),references,data:{items:data},summary:'已读取 '+count+' 条，'+(ids.length-count)+' 条不可用'};
  }
  return [{name:description.name,description:dump({...instructions,available_materials:catalog},{lineWidth:-1,noRefs:true}),parameters,
    execute(args,signal){signal.throwIfAborted();return result(args);},
    validateResult(value,args){if(!isDeepStrictEqual(value,result(args))) throw Error('INVALID_MATERIAL_RESULT');},
    display(value){return {label:description.title,summary:value.summary!};}}];
}
