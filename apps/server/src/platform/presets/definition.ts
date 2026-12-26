import {pluginIdPattern,type PluginSource,type PluginTranslations} from '@sillyrealms/contracts/plugin';
import {z} from 'zod';
import {parseDefinition,type AgentDefinition} from '../agent/definition.js';

const text=z.string().min(1).refine(v=>v.trim()===v);
const pluginId=z.string().regex(pluginIdPattern);
const names=z.array(text).transform(values=>[...new Set(values)].sort());
const choice=z.strictObject({
  enabled:z.boolean().optional(),variables:z.boolean().optional(),context:z.boolean().optional(),
  disabledTools:names.optional(),disabledSkills:names.optional(),
}).transform(v=>({
  ...v.enabled===false&&{enabled:false as const},
  ...v.variables===false&&{variables:false as const},
  ...v.context===false&&{context:false as const},
  ...v.disabledTools?.length&&{disabledTools:v.disabledTools},
  ...v.disabledSkills?.length&&{disabledSkills:v.disabledSkills},
}));
const schema=z.strictObject({version:z.literal(1),id:text,name:text,instructions:z.array(z.unknown()),context:z.unknown(),
  plugins:z.record(pluginId,choice).transform(items=>Object.fromEntries(Object.keys(items).sort()
    .filter(id=>Object.keys(items[id]!).length).map(id=>[id,items[id]!])))});
export type Preset=Omit<AgentDefinition,'providers'|'tools'> & Pick<z.output<typeof schema>,'version'|'plugins'>;
export type CatalogInfo=Readonly<{
  id:string;title:string;author?:string;translations?:PluginTranslations;variables:readonly string[];context:boolean;hooks:readonly string[];
  tools:readonly {name:string;title:string;description:string}[];
  skills:readonly {name:string;description:string;disableModelInvocation:boolean;revision:string}[];
}>;
export type CatalogEntry=CatalogInfo & {source:PluginSource;enabled:boolean;failed?:boolean};
export function parsePreset(raw:unknown):Preset{
  const {version,plugins,...value}=schema.parse(raw);
  const {id,name,context,instructions}=parseDefinition({...value,providers:[],tools:[]});
  return {version,id,name,instructions,context,plugins};
}
export function required(plugins:Preset['plugins'],entries:readonly CatalogEntry[]){
  return entries.filter(p=>p.enabled&&!p.failed&&plugins[p.id]?.enabled!==false).map(p=>p.id);
}
export function project(def:Preset,entries:readonly CatalogEntry[],report?:(changes:object[])=>void){
  const {plugins,id,name,instructions,context}=def;
  const active=new Set(required(plugins,entries));
  if(report){
    const known=new Set(entries.map(p=>p.id));
    report([...entries.map(p=>({provider:p.id,status:p.failed?'failed':!p.enabled?'disabled':active.has(p.id)?'selected':'excluded',
      exceptions:plugins[p.id]??{}})),...Object.keys(plugins).filter(k=>!known.has(k)).map(provider=>({provider,status:'missing'}))]);
  }
  const selected=entries.filter(p=>active.has(p.id));
  const participants=selected.map(p=>({id:p.id,variables:!!p.variables.length&&plugins[p.id]?.variables!==false,
    context:p.context&&plugins[p.id]?.context!==false,completion:p.hooks.includes('run.completed')}));
  const refs=(kind:'tools'|'skills')=>selected.flatMap(p=>{
    const disabled=new Set(plugins[p.id]?.[kind==='tools'?'disabledTools':'disabledSkills']);
    return p[kind].filter(t=>!disabled.has(t.name)).map(t=>({provider:p.id,name:t.name}));
  });
  return {...parseDefinition({id,name,instructions,context,providers:participants.filter(p=>p.variables||p.context).map(p=>p.id),
    tools:refs('tools')}),participants,skills:refs('skills')};
}
