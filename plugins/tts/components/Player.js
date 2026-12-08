// Each controller owns one mounted audio element, its pending synthesis and its last playable URL.
export default function createPlayer(getInput, getAudio, synthesize) {
  const listeners = new Set();
  let state = {status:'idle', time:0, duration:0, hasAudio:false, error:''};
  let current = null;
  let url = null;
  let audioKey;
  let generation = 0;
  const update = patch => {
    state = {...state, ...patch};
    for (const fn of listeners) fn();
  };
  function stop() {
    generation++;
    current?.controller.abort();
    current = null;
    getAudio()?.pause();
    update({status:'idle', error:''});
  }
  function clear() {
    stop();
    if (url) {
      const audio = getAudio();
      if (audio) { audio.removeAttribute('src'); audio.load(); }
      URL.revokeObjectURL(url);
      url = null;
    }
    update({hasAudio:false, time:0, duration:0});
  }
  async function startAudio(ticket) {
    const audio = getAudio();
    if (!audio || ticket !== generation || !url) return;
    try {
      audio.currentTime = 0;
      await audio.play();
    } catch (failure) {
      if (ticket === generation) update(failure.name === 'NotAllowedError'
        ? {status:'blocked'} : {status:'error', error:failure.message});
    }
  }
  async function play(textOverride) {
    const input = getInput(textOverride);
    if (!getAudio() || !input.text?.trim() || !input.enabled) return;
    const key = JSON.stringify([input.identity,input.text]);
    if (state.status === 'playing' && audioKey === key) return;
    if (current?.key === key) return current.promise;
    stop();
    const ticket = generation;
    const controller = new AbortController();
    const job = {key, controller, promise:undefined};
    current = job;
    update({status:'synthesizing'});
    job.promise = (async () => {
      try {
        const audioBlob = await synthesize(input, controller.signal);
        const audio = getAudio();
        if (ticket !== generation || !audio) return;
        const previous = url;
        url = URL.createObjectURL(audioBlob);
        audioKey = key;
        audio.src = url;
        if (previous) URL.revokeObjectURL(previous);
        update({hasAudio:true, time:0, duration:0});
        await startAudio(ticket);
      } catch (failure) {
        if (ticket === generation) update({status:'error', error:failure.message});
      } finally {
        if (ticket === generation) current = null;
      }
    })();
    return job.promise;
  }
  return {
    play, stop, clear,
    replay() { if (url) { stop(); return startAudio(generation); } },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot: () => state,
    media(event) {
      const audio = getAudio();
      if (!url || !audio || (audio.currentSrc && audio.currentSrc !== url)) return;
      if (event === 'playing' && !audio.paused) update({status:'playing', error:''});
      if (event === 'pause' && audio.paused && state.status === 'playing') update({status:'idle'});
      if (event === 'ended' && audio.ended) update({status:'ended'});
      if (event === 'error' && audio.error) update({status:'error', error:audio.error.message || 'Audio playback failed'});
      if (event === 'timeupdate' || event === 'durationchange')
        update({time:audio.currentTime, duration:Number.isFinite(audio.duration) ? audio.duration : 0});
    },
  };
}
