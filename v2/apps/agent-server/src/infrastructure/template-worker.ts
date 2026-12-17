import { parentPort, workerData } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { getQuickJS } from 'quickjs-emscripten'
import type { Renderer } from '../agent/context.js'
import { Fault, check } from '../agent/validate.js'

const resolve = createRequire(import.meta.url).resolve
const ejs = readFileSync(resolve('ejs/ejs.min.js'), 'utf8')
const yaml = readFileSync(resolve('js-yaml').replace(/index\.js$/, 'dist/js-yaml.min.js'), 'utf8')
// Only JSON literals cross into the VM. EJS compilation, helpers and rendering all
// run there. A fresh context prevents mutations of globals from crossing nodes.
const render: Renderer = async (source, values, signal) => {
  signal.throwIfAborted()
  check(Buffer.byteLength(source) <= 131072, 'template_too_large')
  if (!source.includes('<%')) return source
  const quick = await getQuickJS()
  signal.throwIfAborted()
  const vm = quick.newContext()
  try {
    const end = performance.now() + 250
    vm.runtime.setMemoryLimit(16777216)
    vm.runtime.setMaxStackSize(512 * 1024)
    vm.runtime.setInterruptHandler(() => signal.aborted || performance.now() > end)
    const input = JSON.stringify(JSON.stringify(values))
    const code = `${ejs}
${yaml}
(function(){
  const freeze = o => {
    if(o && typeof o === "object"){Object.values(o).forEach(freeze);Object.freeze(o)}
    return o
  }
  const vars=freeze({...JSON.parse(${input}),yaml:v=>jsyaml.dump(v),json:v=>JSON.stringify(v)})
  return ejs.compile(${JSON.stringify(source)}, {client:true})(vars,undefined,()=>{throw Error('include disabled')})
})()`
    const result = vm.evalCode(code)
    if (result.error) {
      const message = vm.dump(result.error)?.message
      result.error.dispose()
      const line = typeof message === 'string' ? message.match(/^ejs:(\d+)/)?.[1] : null
      throw new Fault('render_failed' + (line ? '.line_' + line : ''))
    }
    const value = vm.getString(result.value)
    result.value.dispose()
    check(Buffer.byteLength(value) <= 131072, 'output_too_large')
    return value
  } finally {
    vm.dispose()
  }
}

if (parentPort) {
  try {
    const text = await render(workerData.source, workerData.values, new AbortController().signal)
    parentPort.postMessage({ text })
  } catch (e) {
    parentPort.postMessage({ error: e instanceof Fault ? e.message : 'render_failed' })
  }
}
