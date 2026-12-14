import { messageRule } from './message-render.js';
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
const componentPath = z.string().refine((value) => {
  try {
    return parseSRAssetUri(value, 'components').endsWith('.tsx');
  } catch {
    return false;
  }
}, 'Expected sr-asset://components/ TSX path');
export const componentEntries = z
  .array(
    z
      .object({
        id: componentId,
        path: componentPath,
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

const commonUI = {
  components: componentEntries.optional(),
  stage_slots: extensionList.optional(),
  message_rules: z.array(messageRule).max(100).superRefine(uniqueIds).optional(),
};
const stageUI = z.object({ ...commonUI, stage_main: componentId.optional() }).strict();
function validateReferences(ui: z.infer<typeof stageUI>, ctx: z.RefinementCtx) {
  const ids = new Set(ui.components?.map(entry => entry.id));
  function check(id: string, path: (number | string)[]) {
    if (!ids.has(id)) ctx.addIssue({code:'custom', path, message:'Component not found'});
  }
  if (ui.stage_main) check(ui.stage_main, ['stage_main']);
  ui.stage_slots?.forEach((entry, index) => check(entry.component, ['stage_slots', index, 'component']));
  ui.message_rules?.forEach(({replacement}, index) => {
    if (replacement.type === 'component') check(replacement.component, ['message_rules', index, 'replacement', 'component']);
  });
}

export const worldUI = stageUI.superRefine(validateReferences);
export const pluginUI = z.object({ ...commonUI, settings: componentPath.optional() }).strict().superRefine(validateReferences);
