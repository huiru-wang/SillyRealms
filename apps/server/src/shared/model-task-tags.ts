import { z } from 'zod';

export const modelTaskTags = ['text-generation', 'image-text-to-text', 'text-to-image', 'image-text-to-image', 'text-to-speech'] as const;
export type ModelTaskTag = typeof modelTaskTags[number];
export const modelTaskSchema = z.enum(modelTaskTags).exclude(['text-to-speech']);
export const taskTagsSchema = z.array(z.enum(modelTaskTags))
  .transform(tags => modelTaskTags.filter(tag => tags.includes(tag)));
