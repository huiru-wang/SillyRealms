# 03 事件与流式输出

在会话中从 `useSRSession().events` 订阅。Host 建立一条 SSE 连接，同一 frame 内的多个组件分别登记自己关心的事件。订阅立即生效，只接收登记之后到达的匹配事件。

```ts
subscribe<K extends string>(
  types: readonly [K, ...K[]],
  listener: (event: StageEvent<K>) => void,
): () => void
```

回调收到原生 `{ event, data }`。已知事件由 `SessionEventData` 提供载荷类型，可用 `event` 收窄；其他具名事件的载荷类型是 `unknown`。名称精确匹配，调用返回的函数解除订阅。空名称、空列表或已关闭的运行时会抛出 `INVALID_SUBSCRIPTION`。

## 事件索引

下表中，“执行字段”指 `sessionId`、`runId`、`timestamp`、`provider`、`model`，后两项可以为 null。“消息字段”指 `sessionId`、`runId`、`messageId`。

| event | data | 何时消费 |
| --- | --- | --- |
| `session.created` | sessionId、tipEntryId、timestamp、opening（runId、message） | 开局已保存。首次进入可直接查询开场轮 |
| `session.configuration.updated` | sessionId | 会话或关联预设更新成功时通知，含重复提交和插件覆盖。宿主重新读取详情，组件通过 [runtimeConfig](02-session.md#读取会话配置) 获取最新快照 |
| `world.updated` | sessionId、worldId、version、revision、timestamp | 该世界的新版内容已应用 |
| `run.created` | 执行字段、messages（一个玩家消息）、tipEntryId | 本次执行已受理，开始新的流式视图 |
| `run.summarizing` | 执行字段 | 开始 Pi 摘要，可能发生在工具续调之前 |
| `run.summarized` | 执行字段、entryId | 摘要已保存 |
| `run.delta` | 执行字段、messageId、offset、status、messages（一个助手输出） | 按各自偏移合并正文与思考，定稿以 snapshot 替换 |
| `run.tool` | 执行字段、tool | 每次调用的 [ToolView](02-session.md#工具调用)，用于更新 Run.tools |
| `run.usage` | 执行字段、usage（RunUsage） | 读取本次结算的轮次用量 |
| `run.completed` | 执行字段、savedMessageIds、tipEntryId | 成功结算，此时可读取持久化结果 |
| `run.stopped` | 同 completed，另有 stop_reason（StopReason） | 中止或失败已结算，可读取已保留的消息 |
| `state.changed` | scope、path、value，轮后更新另含 runId | 有效状态变化；空 path 表示整个作用域被替换 |

组件可只订阅自己消费的事件。例如阅读器可以只关心正文和轮次终态。

## 合并流式正文与思考

以 `data.messageId` 为键为每条助手消息分别保存正文和思考文本。同一 Run 可以有多个键。`offset` 对应 `delta.content`，`reasoningOffset` 对应 `delta.reasoning_content`，两者分别按 UTF-16 码元计数。只有思考到达时，`delta.content` 为空字符串。刷新时先订阅并缓冲事件，再读取 Run 快照。用快照初始化各条消息，按到达顺序应用缓冲事件。

收到 `run.tool` 时按当前会话、runId、tool.assistantEntryId 和 tool.toolCallId 合并。终态优先于已过期的 running。查询与事件交错时同时缓冲 run.delta 和 run.tool，等待快照返回后再合并。缺少锚点或终态冲突时重读该轮。此事件不再提供全局 active 字段。

对于 `streaming` 行，每段文本独立跳过快照已包含的增量前缀。收到 `messages[0].snapshot` 时同时替换正文和思考，省略的 `reasoning_content` 视为空。缺少前缀时重新读取该 Run。消息已完成或中断时忽略重叠的旧增量。标准 `WorldStory` 实现了此读取流程。

## 语音合成事件

用现有的 session.events.subscribe 订阅完整名称，如 `sillyrealms/tts.tts.completed` 或 `world.tts.completed`。事件均带 sessionId、ownerKind、ownerId、componentId、invocationId、seq 和毫秒时间戳 timestamp。阶段为 created、persisted（assets 含一个路径）、completed（result.audio）、stopped（reason、code）。准入失败只由调用的 Promise 报错。SSE 掉线后仍可从独立的生成请求取得结果；订阅端无法按执行 ID 回放历史。[HTTP 和事件示例](../runtime/server-events.md)

## 图片生成事件

用 session.events.subscribe 订阅完整名称，例如 `world.image.completed` 或 `acme/reader.image.stopped`。StageEvent 按阶段收窄类型，persisted 的 data.assets 和 completed 的 data.result.images 指向同一批文件。并发调用用 invocationId 关联。订阅中断时，发起生成的组件仍可从自己的 Promise 取得路径。[阶段与载荷](../runtime/server-events.md#image)
