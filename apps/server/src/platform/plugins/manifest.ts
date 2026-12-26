import {z} from 'zod';
import {hookNames,pluginSpec,pluginIdPattern,type PluginManifest} from '@sillyrealms/contracts/plugin';
import {validatePackagePath} from '../../infra/files/package-path.js';

import {contributions,uniqueIds,references} from '@sillyrealms/contracts/stage';
export const pluginId=z.string().regex(pluginIdPattern);
// SemVer 2.0. Keep numeric components as strings to avoid rounding long identifiers.
const semver=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;
export function parts(value:string){
  const m=semver.exec(value);
  if(!m)return;
  const pre=m[4]?.split('.');
  if(pre?.some(p=>/^0\d+$/.test(p)))return;
  return {core:m.slice(1,4),pre};
}
export const version=z.string().refine(v=>!!parts(v));
export function compareVersion(a:string,b:string){
  const left=parts(a),right=parts(b);
  if(!left||!right)throw Error('INVALID_VERSION');
  function compare(x:string,y:string){
    if(x===y)return 0;
    const n=/^\d+$/.test(x),m=/^\d+$/.test(y);
    if(n!==m)return n?-1:1;
    if(n&&x.length!==y.length)return x.length-y.length;
    return x<y?-1:1;
  }
  for(let i=0;i<3;i++){
    const delta=compare(left.core[i]!,right.core[i]!);
    if(delta)return delta;
  }
  if(!left.pre||!right.pre)return Number(!!right.pre)-Number(!!left.pre);
  for(let i=0;i<Math.min(left.pre.length,right.pre.length);i++){
    const delta=compare(left.pre[i]!,right.pre[i]!);
    if(delta)return delta;
  }
  return left.pre.length-right.pre.length;
}
export function compatible(info:{specVersion:string|number;minHostVersion?:string|undefined}){
  return info.specVersion===pluginSpec&&(!info.minHostVersion||compareVersion('0.1.0',info.minHostVersion)>=0);
}
export const identity=z.strictObject({id:pluginId,version});
const text=z.string().trim().min(1);
const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).refine(v=>!['constructor','prototype'].includes(v));
const unique=(rows:unknown[])=>new Set(rows).size===rows.length;
const path=z.string().refine(v=>{try{return v===validatePackagePath(v);}catch{return false;}});
const file=(dir:string,ext:string)=>path.refine(s=>s.startsWith(dir+'/')&&s.endsWith(ext));
export const component=file('components','.tsx');
const tool=z.strictObject({name:key,title:text,description:text,arguments:z.record(key,z.enum(['string','number','boolean'])).optional()});
const runtime=z.strictObject({
  entry:z.literal('quickjs'),path:file('runtime','.js'),hooks:z.array(z.enum(hookNames)).refine(unique).optional(),
  provider:z.strictObject({variables:z.array(key).refine(unique).optional(),context:z.boolean().optional(),
    tools:z.array(tool).refine(v=>unique(v.map(t=>t.name))).optional()}).optional(),
});
const manifest=identity.extend({specVersion:z.literal(pluginSpec),name:text,description:z.string().optional(),author:text.optional(),
  license:text.optional(),icon:path.optional(),minHostVersion:version.optional(),homepage:z.url().optional(),
  locales:z.partialRecord(z.enum(['zh-CN','en','ja']),path).optional(),
  ui:z.strictObject({
    components:z.array(z.strictObject({id:z.string().regex(/^[A-Za-z]\w*$/),path:component})).superRefine(uniqueIds).optional(),
    slots:contributions.slots.optional(),messageRules:contributions.messageRules.optional(),
  }).superRefine((ui,ctx)=>{
    if(!ui.slots?.length&&!ui.messageRules?.length)ctx.addIssue({code:'custom',message:'EMPTY_PLUGIN_UI'});
    references(ui.components??[],ui.slots??[],ui.messageRules??[],ctx);
  }).optional(),
  settings:component.optional(),runtime:runtime.optional(),agent:z.strictObject({id:text.refine(v=>!v.includes('#')),path:file('agents','.json')}).optional(),
});
export function parseManifest(raw:unknown):PluginManifest{
  const result=manifest.safeParse(raw);
  if(!result.success){
    const issue=result.error.issues[0]!;
    const field=issue.code==='unrecognized_keys'?[...issue.path,issue.keys[0]]:issue.path;
    const owner=pluginId.safeParse((raw as {id?:unknown}|null)?.id);
    throw Object.assign(Error('INVALID_REQUEST'),{packageField:[owner.data??'plugin','manifest.json',...field].join('.')});
  }
  const m=result.data;
  if(!compatible(m))throw Error('HOST_VERSION_UNSUPPORTED');
  return m as PluginManifest;
}
