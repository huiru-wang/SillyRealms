import {Socket} from 'node:net';
import {createInterface} from 'node:readline';
import {startEmbedded,remoteVault} from '@sillyrealms/server';
import type {Control,Boot} from '@sillyrealms/contracts/native';
// Only the private runtime process owns the other end of this inherited socket.
const control = new Socket({ fd: Number(process.argv[2]), readable: true, writable: true });
const send = (event: object) => control.write(JSON.stringify(event) + '\n');
const vault = remoteVault(send);

let running: Awaited<ReturnType<typeof startEmbedded>> | undefined;
let startup: Promise<void> | undefined;
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  try {
    await startup;
    await running?.close();
  } finally {

    control.end();
    process.exit(0);
  }
}
async function start(settings:Boot) {
  running=await startEmbedded(settings,vault.store,()=>process.exit(1));
  send({type:'ready'});
}
createInterface({input: control}).on('line', line => {
  const msg:Control = JSON.parse(line);
  if (msg.type === 'start' && !startup) {
    startup = start(msg);
    void startup.catch(error => {
      send({type: 'error', message: String(error.message)});
      control.end(() => process.exit(1));
    });
  } else if (msg.type === 'result') vault.receive(msg);
  else if (msg.type === 'stop') void stop();
});
control.on('end', () => void stop());
