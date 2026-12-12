import { agentDefaultTimeoutMs, agentMaxTimeoutMs } from '@sillyrealms/sdk/agent-contract';
import { z } from 'zod';

const id = z.string().min(1).max(256).refine(value => value.trim() === value);
const text = z.string().min(1).refine(value => Boolean(value.trim()));
export const submission = z.object({
  sessionId: id,
  binding: z.discriminatedUnion('kind', [
    z.object({kind: z.literal('system')}).strict(),
    z.object({kind: z.literal('world'), worldId: id, componentId: id}).strict(),
    z.object({kind: z.literal('plugin'), packageId: id, instance: id, componentId: id}).strict(),
  ]),
  trace: z.object({commandId:z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), commandExecutionId:z.uuid()}).strict().optional(),
  timeoutMs: z.number().int().positive().max(agentMaxTimeoutMs).default(agentDefaultTimeoutMs),
  modelConfigId: id.optional(),
  context: z.discriminatedUnion('kind', [
    z.object({kind: z.literal('session'), input: text, presetId: id.optional()}).strict(),
    z.object({kind: z.literal('messages'), systemPrompt: z.string().optional(),
      messages: z.array(z.object({role: z.enum(['user','assistant']), content: text}).strict())
        .min(1).refine(messages => messages.at(-1)?.role === 'user')}).strict(),
  ]),
  options: z.object({maxOutputTokens: z.number().int().positive(), temperature: z.number().min(0).max(2).optional(),
    thinkingLevel: z.enum(['off','minimal','low','medium','high','xhigh','max']).optional()}).strict(),
}).strict();
export type AgentBinding = z.infer<typeof submission>['binding'];

