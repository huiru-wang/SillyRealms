import { z } from 'zod';

export const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.trim() === value);
export const stageBindings = [
  z.strictObject({ kind: z.literal('world'), worldId: id, componentId: id }),
  z.strictObject({ kind: z.literal('plugin'), packageId: id, instance: id, componentId: id }),
] as const;
export const stageBinding = z.discriminatedUnion('kind', stageBindings);

export type StageBinding = z.infer<typeof stageBinding>;

export type ResolveStageCaller = (
  binding: StageBinding,
  worldId: string,
) => { kind: 'world' | 'plugin'; ownerId: string; componentId: string };
