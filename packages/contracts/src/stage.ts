export type Json = null | boolean | number | string | readonly Json[] | JsonObject
export type JsonObject = { readonly [key: string]: Json }

import {z} from 'zod';
import {id} from './agent-ui.js';

export const slots=['header','sidebar.left','sidebar.right','story.after','story.run.aside','floating','composer.button'] as const;
export type StageSlot=typeof slots[number];
export const path=id.refine(s=>!s.includes('\\')&&!s.includes(':')&&!s.split('/').some(segment=>['','.','..'].includes(segment)));
export const component=z.strictObject({id,path});
const text=z.string().trim().min(1);
const label=z.union([text,z.strictObject({default:text,translations:z.partialRecord(z.enum(['zh-CN','en','ja']),text).optional()})]);
export function localize(value:z.infer<typeof label>,locale:string){
  return typeof value==='string'?value:value.translations?.[locale as 'zh-CN'|'en'|'ja']??value.default;
}
export const slot=z.strictObject({id,name:label,slot:z.enum(slots),component:id});
export const messageRule=z.strictObject({id,name:label,description:label,
  roles:z.array(z.enum(['user','assistant'])).min(1).refine(a=>new Set(a).size===a.length),
  pattern:z.string().min(1),flags:z.string().optional(),
  replacement:z.discriminatedUnion('type',[
    z.strictObject({type:z.literal('component'),component:id}),
    z.strictObject({type:z.literal('html'),text:z.string()}),
    z.strictObject({type:z.literal('markdown'),text:z.string()}),
  ]),
}).superRefine(({pattern,flags='g'},ctx)=>{
  if(!/^[gimsu]*$/.test(flags)||new Set(flags).size!==flags.length){
    ctx.addIssue({code:'custom',path:['flags'],message:'INVALID_FLAGS'});return;
  }
  try{new RegExp(pattern,flags);}catch{ctx.addIssue({code:'custom',path:['pattern'],message:'INVALID_PATTERN'});}
});
export type ComponentDeclaration=z.infer<typeof component>;
export type SlotDeclaration=z.infer<typeof slot>;
export type MessageRule=z.infer<typeof messageRule>;
export type ComponentSource=Readonly<{id:string;path:string;files:Readonly<Record<string,string>>}>;
export function uniqueIds(rows:readonly {id:string}[],ctx:z.RefinementCtx){
  const seen=new Set<string>();
  rows.forEach(({id},i)=>{
    if(seen.has(id))ctx.addIssue({code:'custom',path:[i,'id'],message:'DUPLICATE_UI_ID'});
    seen.add(id);
  });
}
export const contributions={slots:z.array(slot).superRefine(uniqueIds),messageRules:z.array(messageRule).superRefine(uniqueIds)};
export function references(components:ComponentDeclaration[],items:SlotDeclaration[],rules:MessageRule[],ctx:z.RefinementCtx,
  ruleKey='messageRules'){
  const ids=new Set(components.map(c=>c.id));
  function check(value:string,path:(string|number)[]){
    if(!ids.has(value))ctx.addIssue({code:'custom',path,message:'UNKNOWN_COMPONENT'});
  }
  items.forEach((s,i)=>check(s.component,['slots',i,'component']));
  rules.forEach(({replacement:r},i)=>{if(r.type==='component')check(r.component,[ruleKey,i,'replacement','component']);});
}
const base={name:text,version:id,components:z.array(component).superRefine(uniqueIds),...contributions};
export const uiSchema=z.discriminatedUnion('kind',[
  z.strictObject({...base,kind:z.literal('world'),viewData:z.record(z.string(),z.json()).optional(),style:z.string().optional()}),
  z.strictObject({...base,kind:z.literal('plugin')}),
]).superRefine((d,ctx)=>references(d.components,d.slots,d.messageRules,ctx));
export type UIContribution=z.infer<typeof uiSchema>;
export type Directory=Readonly<Partial<Record<string,UIContribution>>>;
export type Key=Readonly<{providerId:string;id:string}>;
export const keyOf=({providerId,id}:Key)=>JSON.stringify([providerId,id]);
export function orderedRules(ui:Directory,selected:readonly (Key&{enabled:boolean})[]){
  const rules=new Map<string,MessageRule>();
  for(const [providerId,d] of Object.entries(ui))for(const r of d?.messageRules??[])rules.set(keyOf({providerId,id:r.id}),r);
  return selected.flatMap(row=>{
    const rule=rules.get(keyOf(row));
    return rule?[{...row,rule}]:[];
  });
}
export type BoundRule=ReturnType<typeof orderedRules>[number];
export const applicable=(rows:BoundRule[],role:'user'|'assistant')=>rows.filter(r=>r.enabled&&r.rule.roles.includes(role));
export const ruleLimit=100;
