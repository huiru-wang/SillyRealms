import {modelName} from './model-name.js';
import type {ToolRef} from '../definition.js';
import type {Bound,ToolCandidate} from '../provider.js';
import type {Declaration} from '../model.js';
import {copyJson} from '../values.js';

export type Binding={ref:ToolRef;declaration:Declaration;tool:ToolCandidate};
export async function select({byId,scope,invoke,diagnostics}:Bound) {
  const wanted=scope.definition.tools;
  const available=new Map<string,Map<string,ToolCandidate>>();
  const selected=new Set(wanted.map(r=>r.provider));
  for(const id of byId.keys()) {
    if(!selected.has(id)) continue;
    const p=byId.get(id);
    if(!p) continue;
    const result=await invoke(p,'tools',async local=>{
      const candidates=new Map<string,ToolCandidate>();
      for(const item of await p.tools!(local)) {
        const {name,description,parameters}=item;
        if(!name || typeof description!=='string'||typeof item.execute!=='function'||parameters.type!=='object'
          || (p.toolNames && !p.toolNames.includes(name)) || candidates.has(name)) throw Error('INVALID_TOOL');
        candidates.set(name,Object.freeze({name,description,parameters:copyJson(parameters),execute:(...args:Parameters<ToolCandidate['execute']>)=>{
            if(p.current?.()===false)throw Error('SOURCE_REVOKED');
            return item.execute(...args);
          },
          ...(item.compact&&{compact:item.compact.bind(item)}),
          ...(item.beforeCommit&&{beforeCommit:item.beforeCommit.bind(item)}),
          ...(item.validateResult && {validateResult:item.validateResult.bind(item)}),
          ...(item.display && {display:item.display.bind(item)})}));
      }
      return candidates;
    });
    if(result) available.set(id,result);
  }
  const tools=new Map<string,Binding>();
  for(const ref of wanted) {
    const tool=available.get(ref.provider)?.get(ref.name);
    diagnostics.push({event:'selection',ref,available:!!tool});
    if(!tool) continue;
    const name=modelName(ref);
    if(tools.has(name)) throw Error('TOOL_CONFLICT');
    const {description,parameters}=tool;
    tools.set(name,{ref,tool,declaration:{name,description,parameters}});
  }
  return tools;
}
