import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { bearer, model, mp3, voice } from './model.js';
import { decodeAudio, events, jsonBody, post } from './transport.js';

const weights = z.array(z.strictObject({voiceId: voice, weight: z.number().int().min(1).max(100)})).min(1).max(4);
const extension = z.strictObject({volume: z.number().gt(0).max(10).optional(), pitch: z.number().int().min(-12).max(12).optional(),
  timbreWeights: weights.optional()});
const languages = {'zh': 'Chinese', 'zh-CN': 'Chinese', 'yue': 'Chinese,Yue', 'en': 'English', 'ja': 'Japanese',
  'ko': 'Korean', 'fr': 'French', 'de': 'German', 'es': 'Spanish'} as const;
const parameters = z.strictObject({language: z.enum(Object.keys(languages) as (keyof typeof languages)[]).optional(), voiceId: voice.optional(), speed: z.number().min(0.5).max(2).optional(),
  extensions: z.strictObject({'minimax.speech.v1': extension}).optional()}).refine(value => !!value.voiceId !== !!value.extensions?.['minimax.speech.v1'].timbreWeights,
    {path: ['voiceId'], message: '请指定 option.voiceId 或 timbreWeights 中的一项'})
  .meta({description: 'voiceId XOR extensions.minimax.speech.v1.timbreWeights', oneOf: [
    {required: ['voiceId']},
    {required: ['extensions'], properties: {extensions: {required: ['minimax.speech.v1'],
      properties: {'minimax.speech.v1': {required: ['timbreWeights']}}}}},
  ]});
const packet = z.object({
  base_resp: z.object({status_code: z.number()}).optional(),
  data: z.object({status: z.number().optional(), audio: z.string().nullish()}).nullish(),
});
const formats = [32000, 44100, 24000, 22050, 16000, 8000].flatMap(rate =>
  [128000, 32000, 64000, 256000].map(bitrate => mp3(rate, bitrate)));
export const minimaxSpeech = ['speech-2.8-hd','speech-2.8-turbo','speech-2.6-hd','speech-2.6-turbo',
  'speech-02-hd','speech-02-turbo','speech-01-hd','speech-01-turbo'].map(id =>
  model('minimax-cn', id, 'minimax-speech', {outputs: {sync: formats, stream: formats}, maxCharacters: 9999,
    probe: {voiceId: 'male-qn-qingse', speed: 1, extensions: {'minimax.speech.v1': {volume: 1, pitch: 0}}}}, parameters,
  async function* ({text, params, key, signal, mode, format}) {
    const controls = params.extensions?.['minimax.speech.v1'];
    const mix = controls?.timbreWeights;
    const streaming = mode === 'stream';
    const response = await post('https://api.minimax.cn/v1/t2a_v2', bearer(key), {
      model: id, text, stream: streaming, output_format: 'hex', language_boost: params.language && languages[params.language],
      stream_options: streaming ? {exclude_aggregated_audio: true} : undefined,
      voice_setting: {voice_id: params.voiceId ?? '', speed: params.speed, vol: controls?.volume, pitch: controls?.pitch},
      timbre_weights: mix?.map(item => ({voice_id: item.voiceId, weight: item.weight})),
      audio_setting: {format: 'mp3', sample_rate: format.sampleRateHz, bitrate: format.bitrateBps, channel: 1},
    }, signal);
    if (!streaming) {
      const result = packet.parse(await jsonBody(response));
      if (result.base_resp?.status_code !== 0) throw new AppError('PROVIDER_ERROR');
      yield decodeAudio(result.data?.audio ?? '', 'hex');
      return;
    }
    let emitted = false;
    for await (const event of events(response)) {
      const {base_resp, data} = packet.parse(JSON.parse(event));
      if (base_resp && base_resp.status_code !== 0) throw new AppError('PROVIDER_ERROR');
      if (data?.status === 2) {
        if (!emitted && data.audio) yield decodeAudio(data.audio, 'hex');
        return;
      }
      if (data?.audio) { emitted = true; yield decodeAudio(data.audio, 'hex'); }
    }
    throw new AppError('MODEL_OUTPUT_INCOMPLETE');
  }));
