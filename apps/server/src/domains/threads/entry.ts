import { z } from 'zod';
import { AppError } from '../../platform/errors.js';
import { invalidCallIds, materialRefSchema, materialRefs } from '../../shared/transcript.js';
import { identifier } from './schema.js';

const timestamp = z.number().int().nonnegative();
const text = z.looseObject({ type: z.literal('text'), text: z.string() });
const image = z.looseObject({ type: z.literal('image'), data: z.string(), mimeType: z.string() });
const content = z.array(z.discriminatedUnion('type', [text, image]));
const thinking = z.looseObject({
  type: z.literal('thinking'),
  thinking: z.string(),
  redacted: z.boolean().optional(),
});
const call = z.looseObject({
  type: z.literal('toolCall'),
  id: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()),
});
const user = z.looseObject({ role: z.literal('user'), timestamp, content: z.union([z.string(), content]) });
const assistant = z.looseObject({
  role: z.literal('assistant'),
  timestamp,
  api: z.string(),
  provider: z.string(),
  model: z.string(),
  stopReason: z.enum(['pending', 'stop', 'length', 'toolUse', 'error', 'aborted', 'deferred']),
  usage: z.looseObject({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
    totalTokens: z.number(),
    cost: z.looseObject({
      input: z.number(),
      output: z.number(),
      cacheRead: z.number(),
      cacheWrite: z.number(),
      total: z.number(),
    }),
  }),
  content: z.array(z.discriminatedUnion('type', [text, thinking, call])),
});
const result = z.looseObject({
  role: z.literal('toolResult'),
  timestamp,
  content,
  isError: z.boolean(),
  toolCallId: z.string().refine((id) => !!id.trim()),
  toolName: z.string(),
  details: z.unknown().optional(),
});
const toolMeta = z.strictObject({
  assistantEntryId: identifier,
  order: z.number().int().nonnegative(),
  status: z.enum(['success', 'failed', 'interrupted']),
  source: z.enum(['pi', 'interruption']),
  display: z.strictObject({ label: z.string().min(1).max(80), summary: z.string().min(1).max(200) }),
});
export type ToolMeta = z.infer<typeof toolMeta>;
const partialDisplay = z.strictObject({ textSuffix: z.string().optional(), thinkingSuffix: z.string().optional() });
export type PartialDisplay = z.infer<typeof partialDisplay>;
const empty = z.strictObject({});
const message = z.literal('message');
const entrySchema = z.union([
  z.object({
    type: message,
    role: z.literal('user'),
    status: z.literal('complete'),
    payload: z.strictObject({ message: user }),
    extData: empty,
  }),
  z.object({
    type: message,
    role: z.literal('assistant'),
    status: z.enum(['streaming', 'complete', 'partial']),
    payload: z.strictObject({ message: assistant }),
    extData: z.strictObject({
      partialDisplay: partialDisplay.optional(),
      invalidCalls: z.literal(true).optional(),
      unfinalized: z.literal(true).optional(),
    }),
  }),
  z.object({
    type: message,
    role: z.literal('toolResult'),
    status: z.null(),
    payload: z.strictObject({ message: result }),
    extData: z.strictObject({ tool: toolMeta }),
  }),
  z.object({
    type: z.literal('material'),
    role: z.null(),
    status: z.null(),
    extData: empty,
    payload: z.strictObject({ text: z.string().refine((s) => !!s.trim()), details: z.tuple([materialRefSchema]) }),
  }),
  z.object({
    type: z.literal('compaction'),
    role: z.null(),
    status: z.null(),
    payload: z.strictObject({ summary: z.string().refine((s) => !!s.trim()) }),
    extData: z.strictObject({
      coveredThroughEntryId: identifier,
      firstKeptEntryId: identifier.nullable(),
      retainedInputEntryId: identifier.optional(),
      tokensBefore: z.number().int().nonnegative(),
    }),
  }),
]);
export type EntryKind = z.infer<typeof entrySchema>;

/** Validate without rebuilding Pi objects (including unknown provider-specific fields). */
export function decodeKind(value: unknown, time: number): EntryKind {
  const checked = entrySchema.safeParse(value);
  if (!checked.success) throw new AppError('INVALID_ENTRY_TYPE');
  const entry = value as EntryKind;
  if (entry.type === 'message' && entry.payload.message.timestamp !== time)
    throw new AppError('INVALID_NARRATIVE_HISTORY');
  if (entry.role === 'assistant' && entry.status !== 'streaming' && !entry.extData.unfinalized) {
    const invalid = invalidCallIds(entry.payload.message.content.filter((b) => b.type === 'toolCall'));
    if (invalid !== !!entry.extData.invalidCalls || (invalid && entry.status !== 'partial'))
      throw new AppError('INVALID_NARRATIVE_HISTORY');
  }
  if (entry.role === 'toolResult') {
    const { tool } = entry.extData;
    if (
      entry.payload.message.isError !== (tool.status !== 'success') ||
      (tool.source === 'interruption' && tool.status !== 'interrupted')
    )
      throw new AppError('INVALID_NARRATIVE_HISTORY');
    materialRefs(entry.payload.message);
  }
  return entry;
}

export function acceptedCalls(entry: Extract<EntryKind, { role: 'assistant' }>) {
  if (entry.status === 'streaming' || entry.extData.invalidCalls || entry.extData.unfinalized) return [];
  return entry.payload.message.content.filter((b) => b.type === 'toolCall');
}
