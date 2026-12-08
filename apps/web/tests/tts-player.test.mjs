import test from 'node:test';
import assert from 'node:assert/strict';
import createPlayer from '../../../plugins/tts/components/Player.js';

test('replays the last Blob, discards superseded results and releases it on unmount', async () => {
  let voice = 'first';
  let blocked = true;
  let calls = 0;
  const pending = [];
  const audio = {src:'',currentSrc:'',currentTime:0,paused:true,
    async play() {calls++;if (blocked) throw new DOMException('gesture','NotAllowedError');this.paused=false;},
    pause() {this.paused=true;},removeAttribute() {this.src='';},load() {}};
  const player = createPlayer(() => ({text:'hello', identity:voice,enabled:true}), () => audio,
    (_,signal) => new Promise(resolve => pending.push({resolve,signal})));
  const first = player.play();
  void player.play();
  assert.equal(pending.length,1);
  voice = 'second';
  const second = player.play();
  assert.ok(pending[0].signal.aborted);
  const blob = new Blob(['audio']);
  pending[0].resolve(blob);
  await first;
  assert.equal(audio.src,'');
  pending[1].resolve(blob);
  await second;
  assert.equal(player.getSnapshot().status,'blocked');
  blocked=false;
  const url = audio.src;
  await player.replay();await player.replay();
  assert.equal(calls,3);
  assert.equal(pending.length,2);
  assert.equal(audio.src,url);
  player.clear();
  assert.equal(player.getSnapshot().hasAudio,false);
  assert.equal(audio.src,'');
  await assert.rejects(fetch(url));
});
