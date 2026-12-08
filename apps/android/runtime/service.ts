import { createServer } from 'node:http';
import { Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { join } from 'node:path';
import { startServer } from '../../server/src/app/server.ts';
import { webPort, webOrigin, stagePort, stageOrigin } from '../../../scripts/runtime-origins.ts';
import { surface } from '../../../scripts/runtime-surfaces.ts';
import { remoteVault } from '../../../scripts/runtime-vault.ts';

// Only the private runtime process owns the other end of this inherited socket.
const control = new Socket({ fd: Number(process.argv[2]), readable: true, writable: true });
const send = (event: object) => control.write(JSON.stringify(event) + '\n');
const vault = remoteVault(send);
const stage = createServer();
let running: Awaited<ReturnType<typeof startServer>> | undefined;
let startup: Promise<void> | undefined;
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  try {
    await startup;
    await running?.close();
  } finally {
    stage.close();
    stage.closeAllConnections();
    control.end();
    process.exit(0);
  }
}
async function start(resources: string, root: string, token: string) {
  stage.on('request', surface(join(resources, 'dist-preview')));
  stage.listen(stagePort, '127.0.0.1');
  await once(stage, 'listening');
  running = await startServer({ port: webPort, webOrigin, stageOrigin, dataRoot: root,
    bundledDataRoot: join(resources, 'data'), credentialStore: vault.store,
    wrapHttpListener: api => surface(join(resources, 'dist'), {listener: api, secret: token}) });
  running.server.once('close', () => { if (!closing) process.exit(1); });
  send({ type: 'ready' });
}
createInterface({input: control}).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.type === 'start' && !startup) {
    startup = start(msg.resources, msg.root, msg.token);
    void startup.catch(error => {
      send({type: 'error', message: String(error.message)});
      control.end(() => process.exit(1));
    });
  } else if (msg.type === 'result') vault.receive(msg);
  else if (msg.type === 'stop') void stop();
});
control.on('end', () => void stop());
