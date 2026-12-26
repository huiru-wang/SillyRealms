import { maxOutputBytes } from './compiler.mjs';
import { Worker } from 'node:worker_threads';
export interface Missing { nodeId:string; variable:string; missingAt:string; line:number; column:number; bodyId?:string }
class TemplateError extends Error {
  constructor(readonly code: string, detail?:string) { super([code,detail].filter(Boolean).join(' ')); }
}

export type TextNode = { id: string; prompt: string };
export type MaterialBody = TextNode & { path: readonly (string | number)[] };
type RenderInput = { nodes: TextNode[]; data: Record<string, unknown>; bodies: MaterialBody[]; scope?: 'isolated' | 'material' };


const pending = new Set<() => void>();
const maxActive = 4;
let active = 0;
let idle: Worker | undefined;

// Bound concurrent WASM instances across sessions. A released slot passes directly
// to the oldest waiter. Cancellation removes queued jobs before cloning any data.
function acquire(signal?: AbortSignal): Promise<void> {
  if (active < maxActive) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', stop);
      resolve();
    };
    const stop = () => {
      pending.delete(start);
      reject(new TemplateError('RUN_STOPPED'));
    };
    pending.add(start);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

function release() {
  const next = pending.values().next().value;
  if (next) {
    pending.delete(next);
    next();
  } else active--;
}

function createWorker() {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128 } });
  const forget = () => { if (idle === worker) idle = undefined; };
  worker.on('error', forget).once('exit', forget);
  return worker;
}

async function dispatch(input: RenderInput, signal?: AbortSignal, onMissing?: (issue: Missing) => void): Promise<string[]> {
  const worker = idle ?? createWorker();
  idle = undefined;
  worker.ref();
  return new Promise((resolve, reject) => {
    function finish(reuse: boolean) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      worker.off('error', fail).off('exit', exit).off('message', receive);
      if (reuse && !idle) {
        idle = worker;
        worker.unref();
      } else void worker.terminate();
    }
    function fail(error: Error) {
      finish(false);
      reject(new TemplateError('INVALID_NARRATIVE_TEMPLATE', error.message));
    }
    function exit(code: number) { fail(new Error('模板执行器退出 ' + code)); }
    function stop() {
      finish(false);
      reject(new TemplateError('RUN_STOPPED'));
    }
    function receive(message: { error?: string; output?: string[]; issues?: Missing[] }) {
      if (!message.output || message.output.length !== input.nodes.length) {
        fail(new Error(message.error ?? '模板节点输出数量无效'));
        return;
      }
      finish(true);
      try { message.issues?.forEach(issue=>onMissing?.(issue)); resolve(message.output); } catch (error) { reject(error); }
    }
    const timer = setTimeout(() => fail(new Error('模板执行超时')), 5000);
    worker.once('error', fail).once('exit', exit).once('message', receive);
    signal?.addEventListener('abort', stop, { once: true });
    try { worker.postMessage(input); } catch (error) { fail(error as Error); }
  });
}

export async function renderTemplates(input: RenderInput, signal?: AbortSignal, onMissing?: (issue: Missing) => void): Promise<string[]> {
  for (const { path } of input.bodies) {
    if (path.length < 2 || typeof path[0] !== 'string' || typeof path.at(-1) !== 'string' ||
      path.some(key => typeof key === 'string'
        ? !key || ['__proto__', 'constructor', 'prototype'].includes(key)
        : !Number.isSafeInteger(key) || key < 0)) {
      throw new TemplateError('INVALID_NARRATIVE_TEMPLATE', 'Invalid template path');
    }
  }
  if (signal?.aborted) throw new TemplateError('RUN_STOPPED');
  if (input.scope !== 'material' && input.nodes.every(node => !node.prompt.includes('<%'))) {
    const bytes = input.nodes.reduce((sum, node) => sum + Buffer.byteLength(node.prompt), 0);
    if (bytes > maxOutputBytes) throw new TemplateError('INVALID_NARRATIVE_TEMPLATE', '模板输出过大');
    return input.nodes.map(node => node.prompt);
  }
  await acquire(signal);
  try {
    if (signal?.aborted) throw new TemplateError('RUN_STOPPED');
    return await dispatch(input, signal, onMissing);
  } finally { release(); }
}
