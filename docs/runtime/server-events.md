# Server 会话事件

服务端通过 EventHub 向会话 SSE 投递业务事件。事件传输位于 `infrastructure/events/`。会话、世界和状态等事件仍由各业务调用方发布。`shared/events.ts` 定义应用事件契约。narrative 在对应写入提交后发布正文、摘要和轮次终态。

EventHub 按 sessionId 同步通知监听器。事件仅包含 event 和 JSON 对象 data；不生成 SSE `id:`，没有确认或回放。单个订阅者失败不影响业务执行或其他连接。SSE 不读取数据库、不判断运行是否结束。

## HTTP 与装配

入口为 `GET /api/v1/sessions/:id/events`。路由检查真实会话及可选访问权限，不存在或无权访问统一返回 SESSION_NOT_FOUND/404。等待权限检查后再次检查停机状态和会话存在性。

SSE 握手前的错误仍用普通 HTTP JSON 包络；建立后返回原始 text/event-stream。HEAD 只检查响应头，不订阅或发送心跳。startServer 为业务发布方与 SSE 装配同一个 EventHub。

客户端应先建立事件连接再提交叙事。事件可能早于提交请求的 202 响应，使用 runId/messageId 关联，不能依赖 HTTP 响应和事件先后顺序。

`run.delta` 的正文增量保留模型原文。终态消息快照替换累积内容，标签样式的正文也按普通文本传输。

## 会话上下文激活

主叙事在成功提交激活记录并释放执行许可后发布 `session.context_activation.updated`。data 为 `{sessionId, runId}`。顺序为激活通知、run.usage、终态。Web 收到后读取本会话的 context-activation 接口。事件留在平台 Host。

## 会话创建事件

创建会话和首条消息的事务提交成功后，仅发布一次 session.created：

```ts
{
  event: 'session.created',
  data: {
    sessionId: string,
    tipEntryId: string,
    timestamp: number,
    opening: { runId: string, message: {id: string, role: "assistant", status: "complete", content: string, timestamp: number} }
  }
}
```

opening.message 是与创建响应和详情相同的公开消息，timestamp 使用开场消息的保存时间。

创建没有执行叙事，不发布 run.created/run.delta/run.usage/run.completed 或 state.changed。由于首次创建时可能没有 SSE 连接，POST 响应同时提供 item 与 opening；初始显示以响应或历史查询为准，不等待创建事件。失败回滚时不发布任何事件。

## 世界内容更新

在同一 worldId 下成功应用指定发行版后，向该世界每个关联会话发布一次：

~~~ts
{
  event: 'world.updated',
  data: {
    sessionId: string,
    worldId: string,
    version: string,
    revision: number,
    timestamp: number
  }
}
~~~

version 为实际安装的 publication.release.version，revision 为已提交的世界修订号，timestamp 为 Unix 毫秒。事件只在正式内容成功替换并提交后发布；检查目录、查看说明、下载准备及失败/回滚不发送。它不带 runId，不属于某轮模型输出，也不增加专用更新 SSE。

接收方继续通过已授权的 `/sessions/:id/events` 连接读取，验证 sessionId 与所属 worldId 后重新获取世界详情、组件及相关资源。发行版本变化重建预览或舞台，保留会话工作区、消息历史和输入草稿。事件本身不重放；初次进入、连接恢复和显式同步重读世界数据，不能只靠曾收到的通知判断版本。完整覆盖边界见[世界版本接口](server-http.md#世界版本与覆盖)。

## 运行事件契约

运行事件共享 `sessionId, runId, timestamp, provider, model`。已提交的玩家输入和每条助手消息各有独立 ID。

| 事件 | 载荷与消费方式 |
| --- | --- |
| `run.created` | `messages[0]` 为已保存的玩家消息，`tipEntryId` 为受理后的会话尾部。 |
| `run.summarizing`、`run.summarized` | 后者含新摘要的 `entryId`。 |
| `run.delta` | `messageId, offset, status, messages[0]`。按消息 ID 归并。正文增量为 `delta.content`，可展示思考增量为可选的 `delta.reasoning_content`。`offset` 与可选的 `reasoningOffset` 分别记录更新前的正文和思考长度（UTF-16 码元）。纯思考增量的正文为空字符串，正文偏移保持原值。终态 `snapshot` 同时替换两段文本，缺省的思考视为空。事件在该行写入后发送。 |
| `run.tool` | `tool` 是单次调用的 [ToolView](../sdk/02-session.md#工具调用)。Pi 开始调度时发送 running，结果提交后按声明顺序发送 success、failed 或 interrupted。 |
| `run.usage` | `usage` 汇总本轮每次模型调用和已采用的摘要。 |
| `run.completed`、`run.stopped` | 含 `savedMessageIds` 和 `tipEntryId`，后者另含 `stop_reason`。可立即读取已提交的状态及消息。 |

工具按 `assistantEntryId` 与 `toolCallId` 关联。同一批次可以并发完成，终态通知等到对应结果提交。取消可能让尚未启动的调用直接收到 interrupted。在线补记在结算提交后、run.usage 之前发送，启动恢复不补发 SSE。断线重读 Run.tools 即可恢复。旧 active 字段已删除。

Pi 的一条助手消息结束后，Run 仍可调用工具并产生后续助手消息。遇到中断时读取 Run 快照可取得最后保留的部分正文。

## 状态事件

手动更新的 `state.changed` 载荷为 `{path,scope,value}`。轮后自动更新的事件另含目标 `runId`，覆盖指定轮次的实际变化。成功提交后仅推送有效状态的实际变化：update 逐字段发布完整新值；整域快照事件使用 `path: ""` 和完整对象，接收方替换整个 scope，`{}` 清空，null 仍是普通字段值。空路径不能用于 字段更新请求。

- global 发送到该世界的全部会话；session/run 只发送到所属会话，所有连接均可接收。
- run 对应最新轮次的快照。历史写入只修改目标轮，当前状态订阅仅接收最新轮的变化。
- 缺失路径忽略、同值、失败及回滚不发布；读取和初始化也不发布。update 每项提交后推送，再处理下一项。
- 每次受理复制直接前一轮的快照。显式字段修改通过状态 API 发布。

发布由用例编排，StateService 计算变更，接收会话由 SessionService 查询；EventHub 保持独立。事件没有持久化/重放，初次装载及重连应重新读取状态快照。详见 [状态接口](server-http.md#状态接口)。桥接只传递当前投影和原生事件。

## 连接生命周期

- 一个连接覆盖会话的多轮运行，运行结束不关闭连接。
- 请求断开、响应体取消、服务关闭、积压超限或无法安全编码时清理连接。清理只退订并释放心跳，不取消叙事；生成停止使用显式 stop。
- 心跳间隔为 15 秒。ReadableStream 控制器缓冲为 256 KiB，传输通过 pull 分块输出有界队列；总未读 UTF-8 数据预算为 8 MiB，包含已进入控制器和待发送部分。大定稿快照可跨传输块，但保留原始 SSE 帧与事件顺序；单事件或慢连接总积压超预算时只关闭该连接，不阻塞业务或其他订阅者。
- HTTP 层读到字节不代表客户端已经收到。事件即时推送，不持久化、确认或回放；重连只收到新事件，以已保存历史为准。
- 同一会话可有多个订阅，但业务仍只允许一次运行。

## 服务关闭与验证

正常关闭先停止受理，取消并等待活动叙事 Run 结算，同时等待世界更新任务结束，再关闭 SSE、HTTP 与数据库。关闭 HTTP 阶段超过 3.5 秒的剩余连接会被强制断开；close 可重复调用。强制杀进程不会经过结算，内存中尚未保存的助手内容可能丢失。

验证使用有限模型流、内存或临时 SQLite、直接 EventHub 订阅和 ReadableStream reader，配合 typecheck/lint；不启动服务、访问真实模型或 Keychain，也不新增前端/HTTP 模拟环境。

## 查询配合

事件连接位于 /api/v1/sessions/:id/events。SSE 没有回放。重新连接后读取最近一页 Run，以 activeRunId 定位正在执行的轮；终态后按 runId 精确读取已提交的消息与停止原因。

## 临时能力调用

`capabilities.runAgent` 使用当前会话的 SSE。系统前缀为 sr，世界卡为 world，插件为完整包 ID（例如 example/builtin）。每个阶段名为 `<前缀>.run.<阶段>`。正式叙事目前继续发布 run.*。

所有阶段携带 sessionId、invocationId、action、contextKind、caller、从 1 递增的 seq 和毫秒时间戳 timestamp。caller 包含 kind、ownerId，舞台组件另有 componentId。action 为 capabilities.runAgent。

| 阶段 | 附加字段 |
| --- | --- |
| created | model、effective |
| delta | messageIndex、UTF-16 offset、text |
| usage | 本次已知 token 总数、已记录及未知用量请求数，与 HTTP 返回的 usage 同形 |
| completed | finishReason 为 stop 或 length |
| stopped | stop_reason 和可展示的错误码 code |

受理前错误通过 HTTP 返回。受理后先发 created，再发零到多次 delta，最后发 usage 和一个终态。完整文本随 POST 返回。订阅端可按 invocationId 区分并发调用。会话中获准监听事件的客户端都能看到可见文本增量。

### Capability 终端日志

运行 `pnpm debug` 或设置 `SERVER_DEBUG=true` 后，每个通过调用方校验的 `capabilities.runAgent` 会打印一张卡片。用 `invocationId` 与会话 SSE 对照；世界卡显示 `worldId`，插件显示 `pluginId`，系统调用显示 `ownerId=sr`。舞台组件和斜杠命令还带上对应的组件与命令标识。

`[model request]` 打印传给 Pi 的消息和生效参数。`[agent output]` 下一行起直接打印返回调用方的原始文本，保留空白和换行。停止时，已经收到的可见文本打印在 `[partial output]` 下。`[usage]` 显示 token 与缓存读写用量，供应商计量未知时显示 `usage=unknown`。准备失败显示 `[rejected]` 和错误码。卡片与主叙事日志共用输出队列。

### 行动建议组件的完整 SSE 示例

假设插件 `official/action-suggestions` 在已连接的会话中调用一次 `runAgent`，模型用一个文本分片返回三条建议。以下为这次成功调用的全部业务帧，ID、用量和分片均为示例值。SSE 的每帧以空行结束。

```text
event: official/action-suggestions.run.created
data: {"sessionId":"s1","invocationId":"7815d75a-7993-4ffa-b7fd-c7792998156a","caller":{"kind":"plugin","ownerId":"official/action-suggestions","componentId":"Suggestions"},"action":"capabilities.runAgent","contextKind":"session","seq":1,"timestamp":1800000000000,"model":{"modelConfigId":"chat","providerId":"openai","modelId":"gpt-4o-mini"},"effective":{"maxOutputTokens":160,"thinkingLevel":"off"}}

event: official/action-suggestions.run.delta
data: {"sessionId":"s1","invocationId":"7815d75a-7993-4ffa-b7fd-c7792998156a","caller":{"kind":"plugin","ownerId":"official/action-suggestions","componentId":"Suggestions"},"action":"capabilities.runAgent","contextKind":"session","seq":2,"timestamp":1800000000100,"messageIndex":0,"offset":0,"text":"1. 问掌柜谁最后离店。\n2. 去后厨找账本。\n3. 追上街口的送菜人。"}

event: official/action-suggestions.run.usage
data: {"sessionId":"s1","invocationId":"7815d75a-7993-4ffa-b7fd-c7792998156a","caller":{"kind":"plugin","ownerId":"official/action-suggestions","componentId":"Suggestions"},"action":"capabilities.runAgent","contextKind":"session","seq":3,"timestamp":1800000000200,"usage":{"knownUsage":{"inputTokens":236,"outputTokens":29,"totalTokens":265,"cacheReadTokens":0,"cacheWriteTokens":0},"recordedRequestCount":1,"unknownUsageRequestCount":0}}

event: official/action-suggestions.run.completed
data: {"sessionId":"s1","invocationId":"7815d75a-7993-4ffa-b7fd-c7792998156a","caller":{"kind":"plugin","ownerId":"official/action-suggestions","componentId":"Suggestions"},"action":"capabilities.runAgent","contextKind":"session","seq":4,"timestamp":1800000000300,"finishReason":"stop"}

```

从斜杠命令的 call.capabilities 发起时，caller 还包含 commandId（注册时的本地 ID）和 commandExecutionId（本次激活的 UUID）。同一次回调内的多次 runAgent 共用 commandExecutionId，各有一个 invocationId。两字段用于追踪；来源身份仍由组件绑定提供。纯本地命令只在 frame 中执行。

## TTS

沿用会话 SSE。世界组件的前缀为 world，插件组件为绑定的包 ID。形如 `world.tts.created`、`world.tts.persisted`、`world.tts.completed` 或 `world.tts.stopped`。每次执行的 seq 自 1 递增，多个调用按 invocationId 区分。公共 data 包含 sessionId、ownerKind、ownerId、componentId、invocationId、seq、timestamp。成功依次发送 created、persisted（assets）、completed（result）；已受理的失败发送 stopped（reason、code）。订阅连接中断可能错过通知。SSE 可继续接收同会话的其他任务，调用方从生成请求取得权威结果。

~~~text
event: world.tts.completed
data: {"sessionId":"s","ownerKind":"world","ownerId":"harbor","componentId":"Reader","invocationId":"53e25b47-e49f-45a6-b820-4a0d75fdd33a","seq":3,"timestamp":1797163200000,"result":{"audio":"sr-asset://assets/generated/53e25b47-e49f-45a6-b820-4a0d75fdd33a/1.wav"}}
~~~

## Image

世界事件使用 `world.image.<phase>`，插件事件使用 `<packageId>.image.<phase>`。每次调用以 invocationId 区分，公共字段为 sessionId、ownerKind、ownerId、componentId、invocationId、seq 和 timestamp。seq 从 1 起递增。

| 阶段 | 含义与新增字段 |
| --- | --- |
| created | 准入和模型准备已通过，即将请求供应商。 |
| persisted | 整批文件已发布，assets 为完整、有序的资源路径数组。 |
| completed | result 与成功 HTTP 信封的 data.result 一致。 |
| stopped | 已受理的调用在提交前终止。code 为标准错误码，reason 区分 cancelled、timeout、server_shutdown、provider_error、invalid_output、binding_invalid、storage_error 和 internal_error。 |

成功顺序为 created → persisted → completed，失败顺序为 created → stopped。准入错误由 HTTP 直接返回。SSE 掉线时生成请求仍可独立完成，重连只接收后续事件。
