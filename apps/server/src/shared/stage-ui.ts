import { z } from 'zod';
import { stageSlots } from '@sillyrealms/sdk/stage-ui';
import { parseSRAssetUri } from '@sillyrealms/sdk/assets';

const componentId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/);
function uniqueIds(items: { id: string }[], ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  items.forEach(({ id }, i) => {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'Duplicate ID' });
    seen.add(id);
  });
}
export const componentEntries = z
  .array(
    z
      .object({
        id: componentId,
        path: z.string().refine((value) => {
          try {
            return parseSRAssetUri(value, 'components').endsWith('.tsx');
          } catch {
            return false;
          }
        }, 'Expected sr-asset://components/ TSX path'),
      })
      .strict(),
  )
  .max(100)
  .superRefine(uniqueIds);
export const extensionList = z
  .array(
    z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
        slot: z.enum(stageSlots),
        component: componentId,
      })
      .strict(),
  )
  .max(100)
  .superRefine(uniqueIds);
