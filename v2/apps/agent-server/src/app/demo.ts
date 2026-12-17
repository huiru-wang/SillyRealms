import { createAgentRuntime } from '../agent/runtime.js'
import { Store } from '../agent/store.js'
import { localBinding, localConfig, lookup, menu } from '../infrastructure/local.js'

export async function demo(store = new Store()) {
  let requests = 0,
    calls = 0
  const tool = lookup()
  const binding = localBinding()
  const runtime = createAgentRuntime({
    store,
    agents: store.db.read('agent_definitions', 'menu') ? [] : [menu],
    models: store.db.read('model_configs', 'local') ? [] : [localConfig],
    tools: [
      {
        ...tool,
        execute(...args) {
          calls++
          return tool.execute(...args)
        },
      },
    ],
    async resolve() {
      return {
        ...binding,
        stream(...args) {
          requests++
          return binding.stream(...args)
        },
      }
    },
  })
  const thread = await runtime.threads.create()
  const base = { modelConfigId: 'local', threadId: thread.id, agentId: 'menu' }
  const runs = [
    await runtime.run({ ...base, input: '看看菜单' }),
    await runtime.run({ ...base, input: '两份多少钱？' }),
    await runtime.run({ modelConfigId: 'local', definition: { ...menu, tools: [] }, input: '简答' }),
  ]
  if (runs.some((r) => r.status !== 'completed')) throw new Error(JSON.stringify(runs))
  const history = store.history(thread.id)
  return {
    threadId: thread.id,
    requests,
    calls,
    answers: runs.map((r) => r.text),
    tokens: runs.map((r) => r.usage?.totalTokens),
    entries: runs.reduce((n, r) => n + store.record(r.runId).entries.length, 0),
    history: history.flatMap((r) => r.entries).length,
  }
}
