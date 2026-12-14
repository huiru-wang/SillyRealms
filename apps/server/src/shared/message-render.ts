import {z} from 'zod';

const boundedBytes=(limit:number)=>z.string().refine(value=>Buffer.byteLength(value,'utf8')<=limit,`Exceeds ${limit} bytes`);
export const messageRule = z.object({
  id: z.string().trim().min(1),
  name:z.string().optional(),
  roles:z.array(z.enum(['user','assistant'])).min(1),
  pattern:z.string().min(1).max(2000),
  flags:z.string().optional(),
  replacement:z.discriminatedUnion('type',[
    z.object({type:z.literal('markdown'),text:boundedBytes(100000)}).strict(),
    z.object({type:z.literal('html'),text:boundedBytes(100000)}).strict(),
    z.object({type:z.literal('component'),component:z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)}).strict(),
  ]),
}).strict().superRefine((rule,ctx)=>{
  const flags=rule.flags??'g';
  if(!/^[gimsu]*$/.test(flags) || new Set(flags).size!==flags.length) {
    ctx.addIssue({code:'custom',path:['flags'],message:'Invalid regular expression flags'});return;
  }
  try {new RegExp(rule.pattern,flags);} catch {ctx.addIssue({code:'custom',path:['pattern'],message:'Invalid regular expression'});}
});
