import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { startServer } from '../../server/src/app/server.ts';
import { stageOrigin, stagePort, webOrigin, webPort } from './config.ts';
import { remoteVault, type CredentialReply } from './credentials.ts';
import { surface } from './surfaces.ts';

type Settings = { type: 'start'; parentPid: number; root: string; resources: string; token: string };
const parent = process.parentPort;
const vault = remoteVault(call => parent.postMessage(call));

async function start(settings: Settings) {
  const stage = createServer(surface(join(settings.resources, 'dist-preview')));
  const listening = once(stage, 'listening');
  stage.listen(stagePort, '127.0.0.1');
  await listening;
  try {
    const running = await startServer({
      dataRoot: settings.root, bundledDataRoot: join(settings.resources, 'data'),
      webOrigin, stageOrigin, port: webPort,
      credentialStore: process.platform === 'win32' ? vault.store : undefined,
      wrapHttpListener: listener => surface(join(settings.resources, 'dist'), { listener, secret: settings.token }),
    });
    running.server.once('close', () => { if (!stopping) void stop(1); });
    return async () => {
      try { await running.close(); } finally { stage.close(); stage.closeAllConnections(); }
    };
  } catch (error) { stage.close(); stage.closeAllConnections(); throw error; }
}

let startup: ReturnType<typeof start> | undefined;
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  try { await (await startup)?.(); } catch { code = 1; }
  process.exit(code);
}

parent.on('message', ({ data }: { data: Settings | { type: 'stop' } | CredentialReply }) => {
  if (data.type === 'result') return vault.receive(data);
  if (data.type === 'stop') return void stop(0);
  if (data.type !== 'start' || startup) return;
  setInterval(() => {
    try { process.kill(data.parentPid, 0); } catch { void stop(1); }
  }, 2000).unref();
  startup = start(data);
  void startup.then(() => {
    if (!stopping) parent.postMessage({ type: 'ready' });
  }, error => {
    parent.postMessage({ type: 'error', message: error instanceof Error ? error.message : '服务初始化失败' });
    void stop(1);
  });
});
