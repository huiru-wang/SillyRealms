// The plugin owns synthesis and media. The stage queues only lines from the live turn.
export function createSpeechQueue(onBlocked) {
  let controller = null;
  let unsubscribe;
  let pending = [];
  let active = false;
  let enabled = true;
  let blocked = false;
  function pump() {
    if (!controller || active || !pending.length) return;
    active = true;
    void controller.play(pending.shift());
  }
  function observe() {
    const {status} = controller.getSnapshot();
    if (blocked !== (status === 'blocked')) {
      blocked = status === 'blocked';
      onBlocked(blocked);
    }
    if (active && (status === 'ended' || status === 'error')) {
      active = false;
      queueMicrotask(pump);
    }
  }
  function reset() {
    pending = [];
    active = false;
    controller?.clear();
  }
  function bind(next) {
    unsubscribe?.();
    if (controller) reset();
    controller = next;
    if (blocked) {blocked = false; onBlocked(false);}
    if (next) {
      unsubscribe = next.subscribe(observe);
      pump();
    }
  }
  return {
    bind, reset,
    enable(value) { enabled = value; if (!value) reset(); },
    say(text) { if (enabled && text?.trim()) {pending.push(text); pump();} },
    resume() { if (blocked) void controller?.replay(); },
    mouthOpen() {
      const state = controller?.getSnapshot();
      return state?.status === 'playing' && Math.floor(state.time * 12) % 2 === 0;
    },
  };
}
