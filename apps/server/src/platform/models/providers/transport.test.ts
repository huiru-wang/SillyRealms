import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelProxy, resolveModelProxy } from './transport.js';

const cleanup: (() => Promise<void>)[] = [];
async function listen(server: Server) {
  const sockets = new Set<Socket>();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}
afterEach(async () => { await Promise.all(cleanup.splice(0).map(close => close())); vi.unstubAllGlobals(); });

async function tunnel(target: string) {
  const requests: string[] = [];
  const server = createServer();
  server.on('connect', (req, client, head) => {
    requests.push(req.url!);
    const upstream = connect(Number(new URL(target).port), '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    client.on('close', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  return { url: await listen(server), requests };
}

it('preserves baseline routing for disabled/empty settings and keeps admitted requests on their original proxy', async () => {
  const origin = await listen(createServer((req, res) => res.end(req.url)));
  const a = await tunnel(origin), b = await tunnel(origin), baseline = await tunnel(origin);
  const read = vi.fn(() => a.url);
  expect(resolveModelProxy(false, read)).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  const first = resolveModelProxy(true, read)!;
  read.mockReturnValue(b.url);
  const next = resolveModelProxy(true, read)!;
  read.mockReturnValue('');
  const existing = new ModelProxy(baseline.url).fetch;
  const unchanged = resolveModelProxy(true, read)?.fetch ?? existing;
  const output = await Promise.all([first.fetch(origin + '/old'), next.fetch(origin + '/new'), unchanged(origin + '/default')]);
  expect(await Promise.all(output.map(r => r.text()))).toEqual(['/old','/new','/default']);
  for (const proxy of [a,b,baseline]) expect(proxy.requests).toEqual([new URL(origin).host]);
});

it('finishes an in-flight response on its original route and propagates caller cancellation', async () => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const origin = await listen(createServer(async (_req, res) => {
    res.write('first');
    await gate;
    res.end('last');
  }));
  const a = await tunnel(origin);
  const b = await tunnel(origin);
  let url = a.url;
  const read = () => url;
  const current = resolveModelProxy(true, read)!;
  try {
    const first = await current.fetch(origin);
    url = b.url;
    const next = resolveModelProxy(true, read)!;
    const abort = new AbortController();
    const cancelled = await next.fetch(origin, { signal: abort.signal });
    abort.abort();
    await expect(cancelled.text()).rejects.toMatchObject({ name: 'AbortError' });
    expect(next.failure).toBeUndefined();
    release();
    expect(await first.text()).toBe('firstlast');
    expect(a.requests).toEqual([new URL(origin).host]);
    expect(b.requests).toEqual([new URL(origin).host]);
  } finally {
    release();
  }
});

it('routes WebSocket upgrades through CONNECT', async () => {
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.write(Buffer.from([0x81, 2, 111, 107]));
    socket.once('data', () => socket.end(Buffer.from([0x88, 0])));
  });
  const origin = await listen(server), proxy = await tunnel(origin);
  const ws = new ModelProxy(proxy.url).openSocket(new URL(origin.replace('http:', 'ws:')));
  const value = await new Promise((resolve, reject) => {
    ws.onmessage = event => resolve(event.data);
    ws.onerror = reject;
  });
  ws.close();
  expect(value).toBe('ok');
  expect(proxy.requests).toEqual([new URL(origin).host]);
});

it('distinguishes CONNECT refusal from a provider HTTP error and never retries directly', async () => {
  let calls = 0;
  const origin = await listen(createServer((_req,res) => { calls++; res.writeHead(402).end(); }));
  const reject = createServer().on('connect', (_req,socket) => socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'));
  const failed = new ModelProxy(await listen(reject));
  await expect(failed.fetch(origin)).rejects.toMatchObject({code:'MODEL_PROXY_CONNECTION_FAILED'});
  expect(calls).toBe(0);
  const unavailable = createServer();
  await new Promise<void>(resolve => unavailable.listen(0,'127.0.0.1',resolve));
  const unavailableUrl = 'http://127.0.0.1:' + (unavailable.address() as AddressInfo).port;
  await new Promise<void>(resolve => unavailable.close(() => resolve()));
  await expect(new ModelProxy(unavailableUrl).fetch(origin)).rejects.toMatchObject({code:'MODEL_PROXY_CONNECTION_FAILED'});
  expect(calls).toBe(0);
  const good = new ModelProxy((await tunnel(origin)).url);
  expect((await good.fetch(origin)).status).toBe(402);
  expect(good.failure).toBeUndefined();
  expect(calls).toBe(1);
});

it('selects only verified Pi transports and keeps per-request Bedrock env', () => {
  const proxy = new ModelProxy('http://127.0.0.1:7897');
  expect(proxy.piOptions('openai-codex-responses')).toMatchObject({fetch:proxy.fetch, transport:'sse'});
  expect(proxy.piOptions('bedrock-converse-stream', {AWS_REGION:'test',no_proxy:'*'}).env)
    .toMatchObject({AWS_REGION:'test',https_proxy:'http://127.0.0.1:7897',no_proxy:' '});
  for (const api of ['google-generative-ai','google-vertex','unknown']) expect(() => proxy.piOptions(api)).toThrow('MODEL_PROXY_UNSUPPORTED');
});

