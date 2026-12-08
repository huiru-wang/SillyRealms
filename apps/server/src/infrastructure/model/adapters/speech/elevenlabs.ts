import { z } from 'zod';
import { AppError } from '../../../../platform/errors.js';
import { model, mp3, voice } from './model.js';
import { maxAudioBytes } from '../../speech.js';
import { bytes, decodeAudio, invalidAudio, post } from './transport.js';

const audio = mp3(44100, 128000);
const standard = z.strictObject({voiceId: voice, language: z.string().max(35).regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i).optional()});
const socketPacket = z.object({audio: z.string().optional(), is_final: z.boolean().optional(),
  error: z.unknown().optional(), message: z.string().optional()});

async function* dialogueStream(id: string, text: string, voiceId: string, language: string | undefined, key: string, signal: AbortSignal) {
  const url = new URL('wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input');
  url.searchParams.set('model_id', id);
  url.searchParams.set('output_format', 'mp3_44100_128');
  if (language) url.searchParams.set('language_code', language);
  signal.throwIfAborted();
  const socket = new WebSocket(url);
  let received = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let ended = false;
      const finish = (error?: Error) => {
        if (ended) return;
        ended = true;
        if (error) controller.error(error);
        else controller.close();
        socket.close();
      };
      socket.onopen = () => {
        if (ended) return;
        socket.send(JSON.stringify({voices: [voiceId], xi_api_key: key}));
        socket.send(JSON.stringify({inputs: [{text, voice_id: voiceId}]}));
        socket.send(JSON.stringify({close_socket: true}));
      };
      socket.onmessage = ({data}) => {
        if (ended) return;
        try {
          const frame = socketPacket.parse(JSON.parse(String(data)));
          if (frame.error || frame.message) throw new AppError('PROVIDER_ERROR');
          if (frame.audio) {
            const chunk = decodeAudio(frame.audio, 'base64');
            received += chunk.length;
            if (received > maxAudioBytes) throw invalidAudio();
            controller.enqueue(chunk);
          }
          if (frame.is_final) finish();
        } catch { finish(new AppError('PROVIDER_ERROR')); }
      };
      socket.onerror = () => finish(new AppError('PROVIDER_ERROR'));
      socket.onclose = () => finish(new AppError('MODEL_OUTPUT_INCOMPLETE'));
    },
  });
  const reader = stream.getReader();
  const stop = () => socket.close();
  signal.addEventListener('abort', stop, {once: true});
  try {
    for (;;) {
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      yield next.value;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    socket.close();
    reader.releaseLock();
  }
}

export const elevenSpeech = ['eleven_v4','eleven_v4_turbo','eleven_v3','eleven_multilingual_v2','eleven_flash_v2_5',
  'eleven_flash_v2','eleven_turbo_v2_5','eleven_turbo_v2','eleven_v3_conversational'].map(id => {
  const socket = id === 'eleven_v4_turbo' || id === 'eleven_v3_conversational';
  const dialogue = id === 'eleven_v4';
  const controls = id.includes('_v2') ? standard.extend({speed: z.number().min(0.7).max(1.2).optional()}) : standard;
  return model('elevenlabs', id, socket ? 'eleven-dialogue-ws' : dialogue ? 'eleven-dialogue' : 'eleven-tts',
    {outputs: socket ? {stream: [audio]} : {sync: [audio], stream: [audio]}, maxCharacters: id === 'eleven_v3' ? 5000 :
      id.includes('flash') || id.includes('turbo_v2') ? 40000 : 10000, probeText: 'Welcome to SillyRealms.', probe: {voiceId: 'JBFqnCBsd6RMkjVDRZzb'}},
    id === 'eleven_multilingual_v2' ? controls.omit({language: true}) : controls,
    async function* ({text, params, key, mode, signal}) {
      const speed = 'speed' in params && typeof params.speed === 'number' ? params.speed : undefined;
      const language = 'language' in params && typeof params.language === 'string' ? params.language.split('-')[0]!.toLowerCase() : undefined;
      if (socket) { yield* dialogueStream(id, text, params.voiceId, language, key, signal); return; }
      const path = dialogue ? 'text-to-dialogue' : 'text-to-speech/' + encodeURIComponent(params.voiceId);
      const endpoint = 'https://api.elevenlabs.io/v1/' + path + (mode === 'stream' ? '/stream' : '') + '?output_format=mp3_44100_128';
      yield* bytes(await post(endpoint, {'xi-api-key': key}, {model_id: id, language_code: language,
        ...(dialogue ? {inputs: [{text, voice_id: params.voiceId}]} : {text, voice_settings: speed === undefined ? undefined : {speed}})}, signal));
    });
});
