import { z } from 'zod';
import { compileTemplate } from '../../infra/templates/compiler.mjs';
import { copyJson, freeze } from './values.js';

const id=z.string().min(1).refine(v=>v===v.trim());
const ref=z.strictObject({provider:id,name:id});
const node=z.strictObject({id,content:z.string(),name:z.string().optional(),enabled:z.boolean().optional()});
export type ToolRef=Readonly<z.infer<typeof ref>>;
export type CapabilitySelection=Readonly<{providers:readonly string[];tools:readonly ToolRef[]}>;
const schema=z.strictObject({
  id,name:id,instructions:z.array(node), providers:z.array(id),tools:z.array(ref),
  context:z.strictObject({maxContextTokens:z.int().positive(),maxOutputTokens:z.int().positive(),summaryPrompt:z.string().optional()}),
});
export type AgentDefinition=CapabilitySelection & Readonly<{
  id:string; name:string; instructions:readonly Readonly<z.infer<typeof node>>[];
  context:Readonly<z.infer<typeof schema>['context']>;
}>;
const key=(r:ToolRef)=>JSON.stringify([r.provider,r.name]);
function unique(items:readonly string[]) {
  if(items.length!==new Set(items).size) throw Error('DUPLICATE_DECLARATION');
}
export function parseDefinition(raw:unknown):AgentDefinition {
  const definition=schema.parse(copyJson(raw));
  unique(definition.providers);
  unique(definition.tools.map(key));
  unique(definition.instructions.map(n=>n.id));
  for(const n of definition.instructions) compileTemplate(n.content);
  return freeze(definition);
}
export function dependenciesOf(s:CapabilitySelection) {
  return [...new Set([...s.providers,...s.tools.map(t=>t.provider)])];
}
export function restrict(def:AgentDefinition,limits:Partial<CapabilitySelection>):AgentDefinition {
  const providers=limits.providers && z.array(id).parse(limits.providers);
  const tools=limits.tools && z.array(ref).parse(limits.tools).map(key);
  unique(providers??[]);
  unique(tools??[]);
  const sources=providers&&new Set(providers),names=tools&&new Set(tools);
  const allowed=(p:string)=>!sources || sources.has(p);
  return parseDefinition({...def,providers:def.providers.filter(allowed),
    tools:def.tools.filter(t=>allowed(t.provider) && (!names || names.has(key(t))))});
}
