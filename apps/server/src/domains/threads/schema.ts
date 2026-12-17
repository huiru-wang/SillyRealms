import { z } from 'zod';
export const identifier = z
  .string()
  .min(1)
  .refine((value) => value === value.trim());
