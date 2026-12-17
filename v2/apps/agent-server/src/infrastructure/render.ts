import { Worker } from 'node:worker_threads'
import type { Renderer } from '../agent/context.js'
import { Fault, check } from '../agent/validate.js'

// Keep template compilation, execution and cleanup off the HTTP event loop.
export const render: Renderer = async (source, values, signal) => {
  signal.throwIfAborted()
  check(Buffer.byteLength(source) <= 131072, 'template_too_large')
  if (!source.includes('<%')) return source
  const worker = new Worker(new URL('./template-worker.js', import.meta.url), {
    workerData: { source, values },
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  })
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)])
  let stop: () => void
  try {
    return await new Promise<string>((resolve, reject) => {
      stop = () => reject(new Fault('render_interrupted'))
      deadline.addEventListener('abort', stop, { once: true })
      worker.once('message', (v) => (v.error ? reject(new Fault(v.error)) : resolve(v.text)))
      worker.once('error', () => reject(new Fault('worker_failed')))
      worker.once('exit', () => reject(new Fault('worker_exited')))
    })
  } finally {
    deadline.removeEventListener('abort', stop!)
    await worker.terminate()
  }
}
