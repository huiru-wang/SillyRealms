import { z } from 'zod';
import type { JsonObject } from '../../infrastructure/database/connection.js';

export const identifier = z.string().min(1).refine(value => value === value.trim(), 'Identifiers cannot have surrounding whitespace');
export const sessionGroupPosition = z.object({
  lastSessionUpdatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  worldId: identifier,
}).strict();
export const sessionGroupPageSchema = z.object({
  limit: z.number().int().min(1).max(200),
  before: sessionGroupPosition.optional(),
}).strict();
const jsonObject = z.custom<JsonObject>(value => value !== null && typeof value === 'object' && !Array.isArray(value));

export const runtimeConfigSchema = z.object({
  agentId: identifier, openingId: identifier.nullable().default(null),
  apiModelConfigId: identifier.nullable(),
  thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).nullable(),
  fontSize: z.number().int().min(13).max(21),
}).strict();
const initialRuntimeConfig = runtimeConfigSchema.extend({
  apiModelConfigId: runtimeConfigSchema.shape.apiModelConfigId.default(null),
  thinkingLevel: runtimeConfigSchema.shape.thinkingLevel.default(null),
  fontSize: runtimeConfigSchema.shape.fontSize.default(16),
});
export const createSessionSchema = z.object({
  id: identifier.optional(), worldId: identifier, runtimeConfig: initialRuntimeConfig,
  userCharacterId: identifier,
  title: z.string().nullable().optional(), state: jsonObject.optional(),
}).strict();
export const updateSessionSchema = z.object({
  expectedAgentId:identifier.optional(),
  expectedModelConfigId: identifier.optional(),
  onlyIfModelUnset: z.literal(true).optional(),
  runtimeConfig: runtimeConfigSchema.omit({openingId:true}).partial().optional(),
  title: z.string().nullable().optional(),
}).strict().refine(patch => patch.runtimeConfig?.thinkingLevel === undefined
  ? patch.expectedModelConfigId === undefined
  : patch.expectedModelConfigId !== undefined && patch.runtimeConfig.apiModelConfigId === undefined,
  'A thinking level update requires the expected model connection').refine(patch => !patch.onlyIfModelUnset || (
  patch.title === undefined && !!patch.runtimeConfig?.apiModelConfigId && Object.keys(patch.runtimeConfig).length === 1
), 'Conditional model selection only accepts a model ID');
export const sessionListSchema = z.object({
  worldId: identifier.optional(),
  limit: z.number().int().min(1).max(1000).default(100),
  before: z.object({
    updatedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    id: identifier,
  }).strict().optional(),
}).strict();
