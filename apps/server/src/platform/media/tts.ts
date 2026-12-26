import {z} from 'zod';
import {ttsDefaultTimeoutMs,ttsMaxTimeoutMs,ttsTextLimit} from '@sillyrealms/contracts/media';
const id=z.string().min(1);

export const ttsSubmission = z.strictObject({
  modelConfigId:id,
  timeoutMs:z.number().int().positive().max(ttsMaxTimeoutMs).default(ttsDefaultTimeoutMs),
  text:z.string().refine(s => /\S/u.test(s) && Array.from(s).length <= ttsTextLimit),
  directory:z.string().optional(), textFormat:z.enum(['plain','ssml']).optional(), voiceId:z.string().optional(),
  options:z.strictObject({
    speed:z.number().optional(), language:z.string().optional(), sampleRateHz:z.number().optional(),
    outputMimeType:z.enum(['audio/wav','audio/mpeg']).optional(),
  }).optional(),
  providerOptions:z.record(z.string(),z.json()).optional(),
});
export type TtsSubmission = z.infer<typeof ttsSubmission>;
