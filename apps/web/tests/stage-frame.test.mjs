import {FrameStartup} from '../src/frame-startup.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {StageBridge,stageHostOrigin} from '../src/stage-frame-protocol.ts';
test('frame command transport revokes pending requests and ignores late responses after reconnect', async () => {
  const sent = []; let closed = 0;
  const bridge = new StageBridge();
  const port = {postMessage(value) { sent.push(value); }, close() { closed++; }};
  await assert.rejects(bridge.command('runs.query', {}), /SESSION_CLOSED/);
  bridge.connect(port);
  const first = bridge.command('state.query', {});
  const rejected = assert.rejects(first, /bridge.disconnected/);
  bridge.disconnect(); await rejected;
  bridge.connect(port);
  const second = bridge.command('runs.query', {});
  assert.equal(bridge.receive({type: 'response', id: sent[0].id, data: 'stale'}), false);
  assert.equal(bridge.receive({type: 'response', id: sent[1].id, data: 'fresh'}), true);
  assert.equal(await second, 'fresh');
  bridge.disconnect(); assert.equal(closed, 2);
});

test('frame request timeouts settle callers instead of retaining pending commands forever', async () => {
  const bridge = new StageBridge(5);
  bridge.connect({postMessage() {}, close() {}});
  await assert.rejects(bridge.command('runs.query', {}), /REQUEST_TIMEOUT/);
  assert.equal(bridge.receive({type: 'response', id: 1, data: {}}), false);
  bridge.disconnect();
});

test('frame handshake accepts only the configured distinct Web origin', () => {
  const web = 'http://127.0.0.1:5176', stage = 'http://127.0.0.1:5177';
  assert.equal(stageHostOrigin('?hostOrigin=' + encodeURIComponent(web), stage, web), web);
  assert.equal(stageHostOrigin('?hostOrigin=' + encodeURIComponent(web), web, web), null);
  assert.equal(stageHostOrigin('?hostOrigin=https://other.test', stage, web), null);
  assert.equal(stageHostOrigin('?hostOrigin=https://web.test', stage, 'https://web.test'), null);
  assert.equal(stageHostOrigin('?hostOrigin=https://web.test/path', 'https://stage.test', 'https://web.test/path'), null);
  assert.equal(stageHostOrigin('?hostOrigin=javascript:alert(1)', stage, 'javascript:alert(1)'), null);
});

test('startup waits for chained reads, message replacement and the resulting commit', async () => {
  const startup = new FrameStartup();
  let inspect;
  const inspected = () => new Promise(resolve => { inspect = resolve; });
  const finishCalibration = startup.hold();
  startup.afterCommit(revision => inspect(revision));
  const first = inspected();
  finishCalibration();
  const previous = await first;
  assert.equal(startup.isIdle(previous), true);

  const work = Promise.withResolvers();
  const story = startup.track(work.promise);
  assert.equal(startup.isIdle(previous), false);
  work.resolve();
  await story;
  const finishMatch = startup.hold();
  const committed = inspected();
  finishMatch();
  finishMatch();
  assert.equal(startup.isIdle(await committed), true);
  assert.equal(startup.isIdle(previous), false);
  startup.close();
  await startup.track(Promise.resolve());
  assert.equal(startup.isIdle(previous), false);
});

test('failed reads release startup and late completions after close cannot reveal a frame', async () => {
  const startup = new FrameStartup();
  const work = Promise.withResolvers();
  const rejected = assert.rejects(startup.track(work.promise), /bad read/);
  const idle = new Promise(resolve => startup.afterCommit(resolve));
  work.reject(Error('bad read'));
  await rejected;
  assert.equal(startup.isIdle(await idle), true);
  let called = false;
  const release = startup.hold();
  startup.afterCommit(() => { called = true; });
  startup.close();
  release();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(called, false);
});
