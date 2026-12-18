# 舞台组件、命令与 Agent 调用

舞台组件从 `@sillyrealms/sdk` 导入 Hook。宿主绑定当前 Session 和组件来源。命令通过 `execute({ rawArgs, signal, agent, models, capabilities, session })` 使用同一套接口，没有会话时 `session` 为 `null`。调用异步操作时传入命令的 `signal`，并在回调中等待操作结束。

| 组件入口 | 提供的能力 |
| --- | --- |
| `useSRAgent()` | 通过 `run`、`execute` 或 `complete` 生成文本 |
| `useSRSession()` | 读取当前会话配置、主线界面状态，操作对话、历史、事件、用量和 RunData |
| `useSRModels()` | `list({ task, cursor, limit })` 分页查询公开的模型连接，`describe({ modelConfigId, operation: 'tts' })` 查询语音参数 |
| `useSRCapabilities()` | `tts` 合成语音，`generateImages` 生成图片 |

具体参数见 [Agent 契约](../../packages/sr-sdk/src/agent-contract.ts)、[会话契约](../../packages/sr-sdk/src/stage-contract.ts)和[模型与媒体契约](../../packages/sr-sdk/src/stage/capabilities.ts)。资料和工具的声明见[世界卡与插件](../reference/world-card.md)。

## 选择文本入口

| 调用 | 如何构建输入 | 对话影响 |
| --- | --- | --- |
| `agent.run({ input })` | 默认采用会话预设和 `main` 的有效历史，可指定 `agentId`、`threadId` | 占用目标，创建 Run，保存资料、消息、工具结果和摘要，结算用量 |
| `agent.execute({ agentId, input, threadId })` | 必须指定预设。显式提供 `threadId` 时带上对应历史，省略时仅使用本次指令、资料、输入和工具 | 不占用对话，摘要留在内存，返回本次结果和用量，不写入对话历史 |
| `agent.complete({ messages })` | 直接发送非空消息数组，仅接受 `system`、`user`、`assistant` 和字符串正文 | 不占用对话，不加载预设、历史、变量、模板和工具，超出容量直接失败 |

三个方法都可在请求中指定 `modelConfigId` 和 `options`。有会话时省略模型沿用会话选择。无会话时只能临时调用，并须显式提供模型。生成选项包括 `maxOutputTokens`、`temperature` 和 `thinkingLevel`，实际可用值取决于模型。

`run` 和 `execute` 只接受已注册的定义，拒绝内联定义、外部上下文、消息数组和来源轮引用。`input` 是玩家或任务的原文，写入 EJS 片段也不会求值。指定预设或模型只作用于本次调用。绑定对话后，正式执行和临时推理按相同规则组装消息。模型收到系统指令、已有摘要、有效历史、本轮动态资料和当前输入。后续工具交互由 Runtime 追加。

下面的舞台组件示例选择在主线空闲时生成行动建议，以便包含上一轮回复。这个时机由组件决定。复用相同的预设、模型和主线历史有助于保持输入前缀一致。模板变量、工具目录或摘要边界变化都可能改变前缀，实际缓存命中取决于模型服务。

```ts
const agent = useSRAgent()
const session = useSRSession()

async function play(signal: AbortSignal) {
  const turn = await agent.run({ input: '我向守灯人出示旧信。' }, { signal })
  if (turn.status === 'stopped') return turn.stopReason
  return turn.text
}

async function suggest(signal: AbortSignal) {
  const agentId = session.runtimeConfig?.agentId
  const sourceRunId = session.latestRunId
  if (!agentId || !sourceRunId || session.status !== 'idle') return
  const result = await agent.execute({
    agentId,
    threadId: 'main',
    input: '根据当前剧情生成三个行动建议。'
  }, { signal })
  if (!signal.aborted) return { sourceRunId, result }
}

async function translate(text: string, modelConfigId: string) {
  return agent.complete({
    modelConfigId,
    messages: [
      { role: 'system', content: '将用户输入翻译成英文。' },
      { role: 'user', content: text }
    ]
  })
}
```

`execute` 读取准备时的当前历史，可能包含未完成的正式轮次。平台不保证并发读取的一致性。调用方负责保存来源、取消旧请求和处理过期结果。上例返回的 `sourceRunId` 由组件记录。展示或保存前，应在最新的组件状态中核对会话、对话、来源轮次和请求是否仍然有效。切换目标或开始新一轮时，使用 `AbortController` 取消过期请求。

`execute` 和 `run` 使用相同的工具规则。预设和当前上下文决定可用工具，模型决定是否请求调用，Runtime 执行工具。工具自身可能产生副作用，取消请求不会回滚已经完成的操作。

## 管理会话内对话

创建 Session 时，服务端在同一事务中准备 `main` 和开局。即使尚未配置文本模型，玩家也可阅读开局。主线 ID 始终是 `main`，内置标准叙事的预设 ID 是 `narrative`。切换预设或模型保留对话和历史。

同一会话内的插件和世界卡均可访问所有对话。每条对话有独立的历史、摘要、用量和执行锁。宿主固定会话，不能从 SDK 传入别的 `sessionId`。不同会话可复用局部 ID。名称、头像、参与者和发言规则由作品或插件自行管理。

```ts
// 首次创建时调用一次，随后可用 session.threads.get('harbor-keeper') 找回。
const chat = await session.threads.create({ id: 'harbor-keeper' })
const threadId = chat.id
const reply = await agent.run({ threadId, input: '今天几点点灯？' })
const saved = await session.runs.get(reply.runId, { threadId })
const page = await session.runs.query({ threadId, limit: 5 })
const totals = await session.usage({ threadId })
```

- `threads.create({ id })` 仅创建空对话，返回 `{ id }`。ID 非空且无首尾空白。重复创建返回冲突。禁止自行创建或删除 `main`。未知目标、空 ID 均报错。
- `threads.list({ cursor, limit })` 列出含空对话在内的当前会话对话，默认每页 20 条，上限 100 条。用 `nextCursor` 继续，值为 `null` 时结束。
- `runs.query({ threadId, cursor, limit })` 从最近的 Run 开始分页，每页 1 至 5 轮，SDK 在页内按时间正序返回。游标仅适用于原会话和对话。重载后从 `activeRunId` 和 `items` 恢复正式运行状态，临时任务没有 Run ID。
- `session.stop({ threadId, runId })` 只停止匹配的活动 Run。临时调用通过 `AbortSignal` 取消。
- `threads.delete(id)` 清理附加对话的 Run、Entry 和 RunData。正式 Run 准备中或尚未结算时拒绝删除。临时推理不阻止删除。删除整个会话才会清理主线。
- 历史、停止、用量和 RunData 省略 `threadId` 都指向 `main`。临时推理需要读取主线时务必显式传入 `threadId: 'main'`。

## 受理、事件和用量

同一 Thread 同时只允许一个 `run`，从准备到结算期间再次提交正式请求会返回 HTTP 409 `RUN_ALREADY_ACTIVE`。绑定同一 Thread 的多个 `execute` 可以彼此并行，也可以与 `run` 并行。临时推理不占用正式执行名额，不影响 `activeRunId`。其他对话可以并行，历史和只读预览仍可访问。

三个方法的第二个参数都支持 `signal`、`timeoutMs` 和 `onEvent`。默认超时 120 秒，上限 300 秒。`run` 另支持 `onAccepted(runId)`，受理后可保存 ID 并清理本次提交的草稿。断线时按已受理的 ID 和历史恢复，避免重发。正式调用返回 `{ threadId, runId, status, stopReason, text, usage }`，状态为 `completed` 或 `stopped`。两种临时调用返回 `{ text, finishReason, usage }`。

`onEvent` 可接收当前调用的 `run.delta` 和 `run.usage`，采用预设的调用还可接收工具和摘要事件。会话内另有一条共享的 SSE 连接，分发该会话所有正式对话的事件。Thread 事件有 `data.threadId`，Run 事件另有 `data.runId`。对同一正式输出选择一个增量来源，避免将两个通道的相同内容追加两次。

```ts
function watchReply(threadId: string, runId: string, refresh: () => void) {
  return session.events.subscribe(['run.completed', 'run.stopped'], event => {
    if (event.data.threadId === threadId && event.data.runId === runId) refresh()
  })
}
```

订阅返回取消函数，切换目标或卸载组件时调用。重连后按记录刷新，不依赖历史事件重放。`session.status`、`latestRunId`、`setDraft(text)` 和 `offerComposerPrediction(text)` 服务于主线。预测方法返回撤回函数。附加对话的界面状态由扩展自行维护。

`usage.complete` 表示计量是否完整。每个正式 Run 汇总已知的摘要、正文、工具续调与重试消耗，在终态事务内一次计入所属 Thread。`session.usage()` 默认返回主线累计值和最近上下文诊断。临时推理的用量仅随本次结果返回。临时执行可调用预设中的工具，工具自身的业务写入仍按对应工具契约处理。

## 状态字段与单轮附加数据

```ts
const notes = useSRState('notes', { scope: 'session' })
const state = useSRStateAPI()

async function saveNotes(text: string) {
  const [result] = await state.update(
    { scope: 'session' },
    [{ path: 'notes', value: text }]
  )
  if (result && !result.success) throw Error(result.errorCode)
}
```

`global` 属于世界，`session` 属于本次游玩。查询 `state.query(target, paths)` 时，缺失的路径没有 `value` 字段，显式空值返回 `value: null`。更新按字段独立返回结果，仅修改已有路径。没有自动状态更新或 Run 级状态接口。

可将业务结果附在已知的正式 Run 上。下面以玩家对当前回复的备注为例。

```ts
async function annotate(threadId: string, runId: string, text: string) {
  const key = { threadId, runId, key: 'note' }
  const row = await session.runData.get(key)
  return session.runData.set({ ...key, value: text, version: row?.version ?? 0 })
}
```

服务端先核对会话、对话和 Run，再根据宿主绑定派生 `world:<世界 ID>` 或 `plugin:<插件 ID>`。同一对话内不同来源的同名键互不覆盖。键不存在时 `get` 返回 `null`，已存在时返回 `{ key, value, version }`，其中 `value` 可以是 JSON 空值。版本从 1 递增，指定 0 表示仅允许首次写入。版本不匹配返回 `REFERENCE_CONFLICT`。`session.runData.delete({ ...key, version })` 只删除指定键。
