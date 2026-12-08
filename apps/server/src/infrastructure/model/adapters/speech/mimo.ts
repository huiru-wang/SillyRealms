import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { bearer, model, pcm, wav } from './model.js';
import { decodeAudio, events, jsonBody, post } from './transport.js';

const style = z.string().trim().min(1).max(4096);
const reference = z.string().max(14_000_000).regex(/^data:audio\/(?:mpeg|wav);base64,[a-zA-Z0-9+/]+={0,2}$/)
  .refine(value => {
    const prefix = value.indexOf(',') + 1;
    const size = value.length - prefix;
    const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
    return size % 4 === 0 && size / 4 * 3 - padding <= 10 * 1024 * 1024;
  }, 'referenceAudio requires a Base64 MP3/WAV sample of at most 10 MiB');
const response = z.object({choices: z.array(z.object({message: z.object({audio: z.object({data: z.string()})})})).min(1)});
const delta = z.object({choices: z.array(z.object({delta: z.object({audio: z.object({data: z.string()}).nullish()})}))});
const endpoint = 'https://api.xiaomimimo.com/v1/chat/completions';

export const mimoSpeech = ['mimo-v2.5-tts','mimo-v2.5-tts-voicedesign','mimo-v2.5-tts-voiceclone'].map(id => {
  const clone = id.endsWith('voiceclone'), design = id.endsWith('voicedesign');
  const ext = z.strictObject({style: design ? style : style.optional(), referenceAudio: clone ? reference : z.never().optional()});
  // Omit unavailable fields entirely from both the request validator and the published schema.
  const extensions = z.strictObject({'mimo.speech.v1': clone ? ext : ext.omit({referenceAudio: true})});
  const options = z.strictObject({extensions: design || clone ? extensions : extensions.optional()});
  const params = design || clone ? options : options.extend({voiceId: z.enum(['冰糖','茉莉','苏打','白桦','Mia','Chloe','Milo','Dean','mimo_default']).optional()});
  const entry = model('xiaomi', id, 'mimo-speech', {maxCharacters: 10000,
    outputs: design || clone ? {sync: [wav]} : {sync: [wav], stream: [pcm]},
    ...(clone ? {probe: {}, probeInput: 'referenceAudio' as const} : {probe: design ? {extensions: {'mimo.speech.v1': {style: '自然清晰的旁白'}}} : {voiceId: 'mimo_default'}})},
  params, async function* ({text, params, key, signal, mode}) {
    const controls = params.extensions?.['mimo.speech.v1'];
    const source = controls && 'referenceAudio' in controls ? controls.referenceAudio : undefined;
    const voiceId = 'voiceId' in params ? params.voiceId : undefined;
    const streaming = mode === 'stream';
    const reply = await post(endpoint, bearer(key), {model: id, stream: streaming, messages: [
      ...(controls?.style ? [{role: 'user', content: controls.style}] : []), {role: 'assistant', content: text}],
      audio: {format: streaming ? 'pcm16' : 'wav', voice: source ?? (design ? undefined : voiceId ?? 'mimo_default')}}, signal);
    if (!streaming) {
      const value = response.parse(await jsonBody(reply));
      yield decodeAudio(value.choices[0]!.message.audio.data, 'base64');
      return;
    }
    for await (const event of events(reply)) {
      if (event === '[DONE]') return;
      const audio = delta.parse(JSON.parse(event)).choices[0]?.delta.audio?.data;
      if (audio) yield decodeAudio(audio, 'base64');
    }
    throw new AppError('MODEL_OUTPUT_INCOMPLETE');
  });
  if (clone) entry.probeOptions = referenceAudio => ({extensions: {'mimo.speech.v1': {referenceAudio}}});
  return entry;
});
