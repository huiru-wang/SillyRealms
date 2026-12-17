import { createInterface } from 'node:readline'
import { Store } from './agent/store.js'
import { createAgentRuntime } from './agent/runtime.js'
import { localConfig, menu, localBinding, lookup } from './infrastructure/local.js'
import { render } from './infrastructure/render.js'

const store = new Store()
const runtime = createAgentRuntime({
  store,
  agents: [menu],
  models: [localConfig],
  tools: [lookup()],
  render,
  resolve: async () => localBinding(),
})
const thread = store.createThread()
runtime.subscribe((e) => console.log(e.type, e.data))
const lines = createInterface({ input: process.stdin, output: process.stdout })
console.log('本地演示 · 输入「看看菜单」开始，Ctrl+D 退出')
for await (const input of lines) {
  if (input.trim())
    console.log(await runtime.run({ agentId: 'menu', modelConfigId: 'local', threadId: thread.id, input }))
}
