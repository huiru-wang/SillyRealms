import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import type { Media, Transport } from '../media.js';

export const voice = z.string().trim().min(1).regex(/\S/);
export const speed = z.number().min(0.5).max(2);
export const text = (max = 10000) => z.string().min(1).max(max).regex(/\S/);
export type Synthesize = (io: Transport) => Promise<Media>;
export type Resources = { resolveRef?: (assetPath: string, signal: AbortSignal) => Promise<Media>; signal: AbortSignal };

export function definition<T>(
  id: string,
  schema: z.ZodType<T>,
  build: (input: T, resources: Resources) => Synthesize | Promise<Synthesize>,
  schemaVersion = '1',
) {
  return {
    id, schemaVersion,
    describe: () => z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }),
    async buildRequest(input: unknown, resources: Resources) {
      const parsed = schema.safeParse(input);
      if (!parsed.success)
        throw new AppError(
          'INVALID_REQUEST',
          parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', '),
        );
      return build(parsed.data, resources);
    },
  };
}
