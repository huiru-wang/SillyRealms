import {contributions,references,uniqueIds} from '@sillyrealms/contracts/stage';
import { z } from 'zod';
import { parseSRAssetUri } from '../../infra/files/package-path.js';

const componentId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/);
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
  .superRefine(uniqueIds);
export const worldUI=z.strictObject({
  components:componentEntries.optional(),
  style:z.string().refine(path=>{try{return parseSRAssetUri(path,'assets').endsWith('.css');}catch{return false;}}).optional(),
  slots:contributions.slots.optional(),
  message_rules:contributions.messageRules.optional(),
}).superRefine((ui,ctx)=>references(ui.components??[],ui.slots??[],ui.message_rules??[],ctx,'message_rules'));
