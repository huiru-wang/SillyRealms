import { z } from 'zod';
import { checkedMedia, decode64, mediaLimit, postJson, type Transport } from '../media.js';
import { definition, text, voice } from './definition.js';

function realtime(
  model: string,
  voiceId: string,
  text: string,
  language: string | undefined,
  io: Transport,
): Promise<Buffer> {
  io.signal.throwIfAborted();
  const url = new URL('wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input');
  url.searchParams.set('model_id', model);
  url.searchParams.set('output_format', 'mp3_44100_128');
  if (language) url.searchParams.set('language_code', language);
  return new Promise((resolve, reject) => {
    const socket = io.openSocket?.(url) ?? new WebSocket(url);
    const chunks: Buffer[] = [];
    let size = 0;
    function finish(error?: unknown) {
      io.signal.removeEventListener('abort', abort);
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, size));
    }
    const abort = () => finish(io.signal.reason);
    io.signal.addEventListener('abort', abort, { once: true });
    socket.onopen = () => {
      socket.send(JSON.stringify({ voices: [voiceId], xi_api_key: io.apiKey }));
      socket.send(JSON.stringify({ inputs: [{ text, voice_id: voiceId }] }));
      socket.send(JSON.stringify({ close_socket: true }));
    };
    socket.onmessage = (event: {data: unknown}) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.error) throw new Error('ElevenLabs dialogue failed');
        if (msg.audio) {
          const chunk = decode64(msg.audio);
          size += chunk.length;
          if (size > mediaLimit) throw new Error('Audio exceeds limit');
          chunks.push(chunk);
        }
        if (msg.is_final === true) finish();
      } catch (error) {
        finish(error);
      }
    };
    socket.onerror = socket.onclose = () => finish(new Error('Incomplete ElevenLabs dialogue'));
  });
}

export const elevenlabs = [
  'eleven_v4',
  'eleven_v4_turbo',
  'eleven_v3',
  'eleven_v3_conversational',
  'eleven_multilingual_v2',
  'eleven_flash_v2_5',
  'eleven_flash_v2',
  'eleven_turbo_v2_5',
  'eleven_turbo_v2',
].map((id) => {
  const language = z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional();
  const speed = z.number().min(0.7).max(1.2).optional();
  const options = z.strictObject({
    outputMimeType: z.literal('audio/mpeg').optional(),
    ...(id !== 'eleven_multilingual_v2' && { language }),
    ...(id.includes('_v2') && { speed }),
  });
  const limit = id === 'eleven_v4' ? 100000 : id === 'eleven_v3' ? 5000 : /flash|turbo_v2/.test(id) ? 40000 : 10000;
  return definition(
    id,
    z.strictObject({ text: text(limit), voiceId: voice, options: options.optional() }),
    (input) => async (io) => {
      const language = typeof input.options?.language === 'string' ? input.options.language : undefined;
      if (id === 'eleven_v4_turbo' || id === 'eleven_v3_conversational')
        return checkedMedia(await realtime(id, input.voiceId, input.text, language, io), 'audio/mpeg');
      const dialogue = id === 'eleven_v4';
      const path = dialogue ? 'text-to-dialogue' : 'text-to-speech/' + encodeURIComponent(input.voiceId);
      const body = dialogue
        ? { inputs: [{ voice_id: input.voiceId, text: input.text }] }
        : {
            text: input.text,
            voice_settings: input.options?.speed === undefined ? undefined : { speed: input.options.speed },
          };
      const bytes = await postJson(
        io,
        'https://api.elevenlabs.io/v1/' + path + '?output_format=mp3_44100_128',
        { ...body, model_id: id, language_code: language },
        { 'xi-api-key': io.apiKey },
      );
      return checkedMedia(bytes, 'audio/mpeg');
    },
  );
});
