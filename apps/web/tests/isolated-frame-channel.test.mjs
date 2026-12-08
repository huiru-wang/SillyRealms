import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {listenForFrame, offerFramePort} from '../src/frame/isolated-frame-channel.ts';

function frameTest(t) {
  const browser = new EventTarget();
  const child = {};
  const url = new URL('https://stage.test/frame.html#attempt');
  const frame = {src: url.href, contentWindow: child};
  const controller = new AbortController();
  const accepted = [];
  const navigations = [];
  const peers = [];
  const original = globalThis.window;
  globalThis.window = browser;
  t.after(() => {
    controller.abort();
    peers.forEach(port => port.close());
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const onLoad = listenForFrame({
    url, source: () => child, signal: controller.signal,
    onConnect: port => accepted.push(port),
    onNavigate: () => navigations.push(true),
  });
  function announce(overrides = {}) {
    const channel = new MessageChannel();
    peers.push(channel.port1, channel.port2);
    const fields = {
      origin: url.origin, source: child, ports: [channel.port2],
      data: {type: 'sr-frame-ready', version: 1, nonce: 'attempt'}, ...overrides,
    };
    browser.dispatchEvent(Object.assign(new Event('message'), fields));
    return channel.port1;
  }
  return {browser, accepted, navigations, announce, controller, url, frame, onLoad};
}

test('refuses the previous frame protocol',t=>{
  const {announce,accepted}=frameTest(t);
  announce({data:{type:'component-frame-ready',surface:'world-preview',nonce:'attempt'}});
  assert.equal(accepted.length,0);
});

for (const first of ['load', 'ready']) {
  test('first ' + first + ' allows exactly one connection and init', async t => {
    const {onLoad, frame, accepted, announce, navigations} = frameTest(t);
    if (first === 'load') onLoad(frame);
    const childPort = announce();
    if (first === 'ready') onLoad(frame);
    announce();
    assert.equal(accepted.length, 1);
    assert.equal(navigations.length, 0);
    const received = once(childPort, 'message');
    accepted[0].postMessage({type: 'init'});
    assert.deepEqual((await received)[0], {type: 'init'});
    onLoad(frame);
    assert.equal(navigations.length, 1);
    announce();
    assert.equal(accepted.length, 1);
  });
}

test('host checks source, origin, version, nonce and the one transferred port', t => {
  const {accepted, announce} = frameTest(t);
  const data = {type: 'sr-frame-ready', version: 1, nonce: 'attempt'};
  for (const bad of [{source: {}}, {origin: 'https://other.test'}, {data: {...data, type: 'ready'}},
    {data: {...data, version: 2}}, {data: {...data, nonce: 'old'}}, {ports: []}]) {
    announce(bad);
    assert.equal(accepted.length, 0);
  }
  announce();
  assert.equal(accepted.length, 1);
});

test('retired loads and aborted handshakes cannot affect the replacement', t => {
  const {onLoad, frame, accepted, announce, navigations, controller} = frameTest(t);
  onLoad({...frame, src: frame.src + '-old'});
  onLoad({...frame, contentWindow: {}});
  onLoad(frame);
  assert.equal(navigations.length, 0);
  controller.abort();
  announce();
  onLoad(frame);
  assert.equal(accepted.length, 0);
  assert.equal(navigations.length, 0);
});

test('child installs its handler before offering its port and revokes it on pagehide', async t => {
  const {browser, controller, accepted, navigations, frame, onLoad} = frameTest(t);
  const child = frame.contentWindow;
  browser.parent = {
    postMessage(data, origin, ports) {
      assert.equal(origin, 'https://host.test');
      browser.dispatchEvent(Object.assign(new Event('message'), {origin: 'https://stage.test', source: child, data, ports}));
      accepted[0].postMessage({type: 'init'});
    },
  };
  let bind;
  const initialized = new Promise(resolve => { bind = resolve; });
  offerFramePort('https://host.test', 'attempt', port => {
    port.onmessage = ({data}) => bind(data);
  });
  assert.deepEqual(await initialized, {type: 'init'});
  const received = once(accepted[0], 'message');
  browser.dispatchEvent(new Event('pagehide'));
  assert.equal((await received)[0].type, 'frame-leaving');
  onLoad(frame);
  onLoad(frame);
  assert.equal(navigations.length, 1);
  controller.abort();
});

test('retry discards a queued mounted from the previous document', async t => {
  const {accepted, announce, controller, url, frame} = frameTest(t);
  const displayed = [];
  const oldPeer = announce();
  accepted[0].onmessage = ({data}) => displayed.push(data);
  oldPeer.postMessage('old mounted');
  controller.abort();

  const replacement = new AbortController();
  try {
    url.hash = 'retry';
    listenForFrame({
      url, source: () => frame.contentWindow, signal: replacement.signal,
      onConnect: port => {
        accepted.push(port);
        port.onmessage = ({data}) => displayed.push(data);
      },
      onNavigate: () => assert.fail('unexpected navigation'),
    });
    announce();
    assert.equal(accepted.length, 1);
    const peer = announce({data: {type: 'sr-frame-ready', version: 1, nonce: 'retry'}});
    const received = once(accepted[1], 'message');
    peer.postMessage('new mounted');
    await received;
    assert.deepEqual(displayed, ['new mounted']);
  } finally {
    replacement.abort();
  }
});
