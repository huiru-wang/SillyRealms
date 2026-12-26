import type {Span} from '@sillyrealms/contracts/observation';
import {z} from 'zod';
import {renderTemplates,type MaterialBody,type Missing} from '../../../infra/templates/index.js';
import type {AgentDefinition} from '../definition.js';
import type {ContextEntry} from '../history.js';
import type {Message,User} from '../model.js';
import type {Bound,RenderBodies} from '../provider.js';
import {copyJson,type JsonObject} from '../values.js';

const contribution=z.strictObject({retention:z.enum(['temporary','history']),
  content:z.string().refine(s=>!!s.trim()),ext_data:z.record(z.string(),z.json()).optional()});
export type Prepared={contextProviders:string[];instructions:Message[];contributions:{entry:ContextEntry;keep:boolean;provider:string;index:number}[];input:User};

export async function prepare(def:AgentDefinition,{scope,diagnostics,byId,invoke}:Bound,span?:Span):Promise<Prepared>{
  const providers:Record<string,JsonObject>=Object.create(null);
  const bodies:MaterialBody[]=[];
  const selected=def.providers.flatMap(id=>byId.get(id)??[]);
  for(const p of selected) {
    const data=await invoke(p,'variables',async local=>{
      const obj=copyJson(await p.variables!(local));
      if(!obj || Array.isArray(obj) || typeof obj!=='object' ||
        Object.keys(obj).some(k=>!/^[a-zA-Z][a-zA-Z_0-9]*$/.test(k))) throw Error('INVALID_VARIABLES');
      return obj;
    });
    if(data) {
      providers[p.id]=data;
      for(const b of p.bodies??[]) if(b.path)
        bodies.push({id:JSON.stringify([p.id,b.key]),prompt:b.prompt,path:['providers',p.id,...b.path]});
    }
  }
  const seen=new Set<string>();
  const missing=(issue:Missing)=>{
    const key=JSON.stringify(issue);
    if(seen.has(key)) return;
    seen.add(key);
    console.error({level:'error',code:'TEMPLATE_VARIABLE_MISSING',executionId:scope.executionId,presetId:def.id,...issue});
  };
  const nodes=def.instructions.filter(n=>n.enabled!==false).map(n=>({id:n.id,prompt:n.content}));
  const data={providers};
  span?.put('variables',data);
  const rendered=await renderTemplates({nodes,data,bodies},scope.signal,missing);
  span?.put('instructions',{nodes,rendered,missing:[...seen]});
  const instructions:Message[]=[];
  rendered.forEach((content,i)=>{
    diagnostics.push({event:'instruction',id:nodes[i]!.id,bytes:Buffer.byteLength(content)});
    if(content.trim()) instructions.push({role:'system',content,timestamp:Date.now()});
  });
  const contextProviders:string[]=[];
  const contributions:Prepared['contributions']=[];
  for(const p of selected) {
    const render:RenderBodies=async(keys,signal)=>{
      const bodyNodes=keys.map(key=>{
        const body=p.bodies?.find(b=>b.key===key);
        if(!body) throw Error('INVALID_BODY');
        return {id:JSON.stringify([p.id,key]),prompt:body.prompt};
      });
      return renderTemplates({nodes:bodyNodes,data,bodies,scope:'material'},AbortSignal.any([scope.signal,signal]),missing);
    };
    const rows=await invoke(p,'context',async local=>contribution.array().parse(
      copyJson(await p.context!(local,p.bodies?render:undefined,
        (id,decision)=>diagnostics.push({event:'context.selection',provider:p.id,id,decision})))));
    if(!rows) continue;
    contextProviders.push(p.id);
    for(const [index,{retention,content,ext_data}] of rows.entries()) {
      const message:User={role:'user',content,timestamp:Date.now()};
      diagnostics.push({event:'contribution',provider:p.id,retention,bytes:Buffer.byteLength(content)});
      contributions.push({provider:p.id,index,keep:retention==='history',
        entry:{type:'context',role:p.contextRole??p.id,payload:{message},ext_data:ext_data??{}}});
    }
  }
  return {contextProviders,instructions,contributions,input:{role:'user',content:scope.input,timestamp:Date.now()}};
}
