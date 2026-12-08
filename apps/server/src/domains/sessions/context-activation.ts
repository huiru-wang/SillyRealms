import { z } from 'zod';
import { identifier } from './schema.js';

const ids = z.array(identifier).refine(values => new Set(values).size === values.length);
export const contextActivationSchema = z.object({ lorebook: ids, characters: ids }).strict();
export type ContextActivation = z.infer<typeof contextActivationSchema>;
