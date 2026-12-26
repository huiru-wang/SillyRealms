import {z} from 'zod';
export const id=z.string().min(1).refine(s=>s.trim()===s);
export const thinkingLevel=z.enum(['off','minimal','low','medium','high','xhigh','max']);
export const toolRef=z.strictObject({provider:id,name:id});
const common={modelConfigId:id.optional(),timeoutMs:z.int().positive().optional(),
  options:z.strictObject({maxOutputTokens:z.int().positive().optional(),temperature:z.number().optional(),thinkingLevel:thinkingLevel.optional()}).optional()};
const preset={...common,input:z.string().refine(s=>!!s.trim()),threadId:id.optional(),
  providers:z.array(id).optional(),tools:z.array(toolRef).optional(),
  skills:z.array(toolRef).refine(refs=>new Set(refs.map(r=>JSON.stringify([r.provider,r.name]))).size===refs.length).optional()};
export const formal=z.strictObject({...preset,agentId:id.optional()});
export const temporary=z.strictObject({...preset,agentId:id});
export const direct=z.strictObject({...common,messages:z.array(z.strictObject({role:z.enum(['system','user','assistant']),content:z.string()})).min(1)});
export type RunRequest=z.input<typeof formal>;
export type TemporaryRequest=z.input<typeof temporary>;
export type DirectRequest=z.input<typeof direct>;
