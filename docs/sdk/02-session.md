# 舞台组件、命令与 Agent 调用

使用 [SDK 的 SRCapabilities](../../packages/sr-sdk/src/stage/capabilities.ts) 调用文本模型。组件通过 `useSRCapabilities()` 获取绑定对象，命令使用回调提供的 `capabilities`。宿主负责关联实例、世界和会话。声明定义和配置开局见[世界卡与插件](../reference/world-card.md)。

## 如何选择入口

| 调用 | 持久化与用途 |
| --- | --- |
| `await thread.run({agentId, input})` | 在当前对话执行一轮，保存输入、回复和工具记录，推进 Thread |
| `await thread.getContext()` | 获取最近成功完成的一轮的只读引用 `{threadId, runId}`，仅有开局时返回开局 |
| `await agent.execute({agentId, input, context})` | 临时推理，直接返回 `text`、`finishReason` 和 `usage`，不创建 Run |
| `await runs.start({agentId, input, context})` | 显式创建独立 Run，仅保存本次新增内容，用量单独结算 |
| `await runs.get(runId)`、`await runs.stop(runId)` | 查询或停止有记录的执行 |

`agent.execute` 和 `runs.start` 均可省略 `context`，也可传入 `{messages: [{role: 'user', content: '…'}]}`，显式消息仅接受 `user` 和 `assistant`。绑定 Thread 时使用 `thread.run` 自动取得对话上下文。一个 Thread 同时只允许一个活动 Run，按钮与命令也应在提交期间阻止重复调用。

```ts
const { thread, agent, runs } = useSRCapabilities()

async function play(signal: AbortSignal) {
  const turn = await thread.run({
    agentId: 'narrative',
    input: '我走进餐馆'
  }, { signal })
  if (turn.status !== 'completed') return
  const context = await thread.getContext()
  if (context.runId !== turn.runId) return
  return agent.execute({
    agentId: 'action-suggestions',
    context,
    input: '生成三个行动建议'
  }, { signal })
}
```

示例运行在已声明 `action-suggestions` 的插件组件中。上下文已包含来源轮的最新答复，调用方无需重新拼接历史。引用固定来源，即使接下来主线推进，也不能将先前的建议自动关联到新一轮。

三个推理方法都可在第二个参数传入 `signal`、`timeoutMs` 和 `onEvent`。SDK 默认超时 120 秒，上限 300 秒。`onEvent` 接收本次调用的 `run.delta`、`run.usage`、`run.tool`、`run.summarizing` 和 `run.summarized` 等进度，事件名中的 `run` 不代表一定有持久记录。最终结果以 Promise 返回值为准。两种有记录的执行还提供 `onAccepted(runId)`，可提前拿到停止目标。

```ts
const result = await runs.start({
  agentId: 'action-suggestions',
  context: await thread.getContext(),
  input: '只给出一条行动建议'
}, {
  signal,
  onAccepted: id => setActiveRun(id),
  onEvent: event => {
    if (event.event === 'run.delta') appendText(event.data.messages[0].delta.content)
  }
})
```

`usage.complete` 表示用量是否完整。记录内汇总摘要、工具续调和重试等已知消耗。直接执行只返回本次汇总，独立 Run 不累计到来源 Thread。

## 输入框候选

手动命令可展示候选列表，由玩家点击时调用 `useSRSession()` 返回的 `setDraft(text)` 或 `send(text)`。自动预测只响应实时 `run.completed`，接到完成事件后获取上下文，核对来源 ID，再发起一次临时推理。恢复历史和重连只刷新视图。

- `session.offerComposerPrediction(text)` 提供一条候选，并返回撤回函数。宿主管理候选和玩家草稿，空草稿上接收候选的交互由输入框处理。
- 在下一轮开始、停止、配置变化或组件卸载时，撤回已展示的候选并取消在途请求。异步完成时再次核对来源与配置，避免旧结果覆盖当前选择。
- 内置插件的手动建议与自动预测只用于当前界面，两者均不自动写入 `run_data`。

## 状态字段与单轮附加数据

```ts
const notes = useSRState('notes', { scope: 'session' })
const state = useSRStateAPI()

async function saveNotes(text: string) {
  const [result] = await state.update(
    { scope: 'session' },
    [{ path: 'notes', value: text }]
  )
  if (!result.success) throw Error(result.errorCode)
}
```

用 `global` 读取世界共享状态，用 `session` 读取会话状态。更新按字段独立返回结果，仅修改已有路径。缺失路径会被忽略，调用方不能依赖写入自动创建字段。查询 `state.query(target, paths)` 时，缺失的路径没有 `value` 字段，显式 JSON 空值则返回 `value: null`。

若某项结果需要长期附在一轮对话上，可以使用 `runData`。下面假定 `context` 是发起本次推理前取得的来源，`result` 是临时推理结果。

```ts
const key = { runId: context.runId, key: 'suggestions' }
const row = await runData.get(key)
if (result.finishReason === 'stop') {
  await runData.set({ ...key, value: result.text, version: row?.version ?? 0 })
}
```

宿主与服务端从当前绑定派生 `world:<世界 ID>` 或 `plugin:<插件 ID>` 命名空间。调用方只指定 Run、键和 JSON 值。`get` 在键不存在时返回 `null`，存在时返回 `{key, value, version}`。版本从 1 起递增，传 0 表示仅在键不存在时写入，传已有版本表示条件写入，不匹配时返回 `REFERENCE_CONFLICT`。`delete({...key, version})` 只删除该键，删除 Run 时会一并删除其全部附加数据。
