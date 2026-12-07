import { expect, it } from 'vitest';
import { checkedAudio } from './speech-audio.js';
import { maxAudioBytes, selectOutput, type AudioFormat, type SpeechSpec } from './speech.js';

it('rejects oversized or incomplete RAW audio before accepting it as a complete result', async () => {
  for (const chunk of [new Uint8Array(maxAudioBytes + 1), new Uint8Array(1)]) {
    const stream = checkedAudio((async function* () {yield chunk;})(), 'pcm_s16le', new AbortController().signal);
    await expect(stream.next()).rejects.toThrow(/MODEL_OUTPUT_/);
  }
});

it('negotiates delivery without silently changing an explicitly requested encoding', () => {
  const mp3: AudioFormat = {format:'mp3',mimeType:'audio/mpeg'};
  const pcm: AudioFormat = {format:'pcm_s16le',mimeType:'application/octet-stream',sampleFormat:'s16le',sampleRateHz:24000,channels:1};
  const spec: SpeechSpec = {inputKinds:['text'],maxCharacters:10000,outputs:{sync:[mp3],stream:[pcm]},parameters:{},probe:{}};
  expect(selectOutput(spec,{mode:'stream',output:{format:'mp3'}})).toEqual({mode:'sync',format:mp3});
  expect(selectOutput(spec,{mode:'sync',output:{format:'pcm_s16le'}})).toEqual({mode:'stream',format:pcm});
  expect(() => selectOutput(spec,{output:{format:'pcm_s16le',sampleRateHz:16000}})).toThrow('INVALID_REQUEST');
});
