// All playback state belongs to this mount. Saved driving state contains no audio or pending work.
export function createSpeechPlayer(tts, onBlocked, onError) {
  let generation = new AbortController();
  let queue = Promise.resolve();
  let current = null;
  let playing = false;
  function reset() {
    generation.abort();
    generation = new AbortController();
    queue = Promise.resolve();
  }
  function play(blob, signal) {
    return new Promise(resolve => {
      const audio = new Audio();
      const url = URL.createObjectURL(blob);
      current = audio;
      const finish = () => {
        signal.removeEventListener('abort', finish);
        audio.onplaying = audio.onpause = audio.onwaiting = audio.onended = audio.onerror = null;
        playing = false;
        current = null;
        retry = () => {};
        onBlocked(false);
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.onplaying = () => { playing = true; onBlocked(false); };
      audio.onpause = audio.onwaiting = () => { playing = false; };
      audio.onended = finish;
      audio.onerror = () => { onError(); finish(); };
      signal.addEventListener('abort', finish, {once: true});
      audio.src = url;
      async function start() {
        try { await audio.play(); }
        catch (error) {
          if (current !== audio) return;
          if (error.name === 'NotAllowedError') onBlocked(true);
          else { onError(); finish(); }
        }
      }
      retry = start;
      void start();
    });
  }
  let retry = () => {};
  return {
    say(text) {
      const {signal} = generation;
      queue = queue.then(async () => {
        if (signal.aborted) return;
        const {audio} = await tts.synthesize(text, {mode: 'sync', signal});
        if (!signal.aborted) await play(audio, signal);
      }).catch(error => {
        if (!signal.aborted && error.code !== 'SESSION_TTS_DISABLED') onError();
      });
    },
    mouthOpen: () => Boolean(playing && current && !current.paused && !current.ended &&
      Math.floor(current.currentTime * 12) % 2 === 0),
    resume() { if (current) void retry(); },
    reset,
  };
}
