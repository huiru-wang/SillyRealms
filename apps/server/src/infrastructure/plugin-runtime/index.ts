import { Worker } from 'node:worker_threads';
import type { ExecutionContext } from '@sillyrealms/plugin-sdk';

type Source = { main: string; sources: Record<string, string> };
type Job = Source & { hook?: string; input?: unknown; execution?: ExecutionContext };
const waiting = new Set<() => void>();
let active = 0;
export async function executePlugin(
  job: Job,
  rpc?: (op: string, args: unknown[]) => unknown,
  cancel?: AbortSignal,
): Promise<unknown> {
  const deadline = Date.now() + 5000;
  const timeout = AbortSignal.timeout(5000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  signal.throwIfAborted();
  if (active >= 4) {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', stop);
        resolve();
      };
      const stop = () => {
        waiting.delete(start);
        reject(signal.reason);
      };
      waiting.add(start);
      signal.addEventListener('abort', stop, { once: true });
    });
  } else active++;
  let worker: Worker | undefined;
  try {
    signal.throwIfAborted();
    const wake = new Int32Array(new SharedArrayBuffer(4));
    worker = new Worker(new URL('./plugin-worker.mjs', import.meta.url), {
      workerData: { ...job, wake, deadline },
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 80 },
    });
    const running = worker;
    return await new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      running.once('error', reject);
      running.once('exit', () => {
        signal.removeEventListener('abort', stop);
        reject(Error('插件执行器已退出'));
      });
      running.on('message', (message) => {
        if (signal.aborted) return;
        if (Date.now() >= deadline) {
          reject(new DOMException('插件执行超时', 'TimeoutError'));
          return;
        }
        if (message.done) {
          resolve(message.value);
          return;
        }
        if (message.error) {
          reject(Error(message.error));
          return;
        }
        try {
          if (!rpc) throw Error('注册时不可使用 SRApi');
          running.postMessage({ value: rpc(message.op, message.args) });
        } catch (error) {
          running.postMessage({ error: String(error) });
        }
        Atomics.store(wake, 0, 1);
        Atomics.notify(wake, 0);
      });
    });
  } finally {
    if (worker) await worker.terminate();
    const next = waiting.values().next().value;
    if (next) {
      waiting.delete(next);
      next();
    } else active--;
  }
}
