# 02 会话与轮次

在会话组件顶层调用 `useSRSession(): SessionView`。得到的对象绑定当前会话。查询、发送和事件订阅均无须传入 sessionId。

| 成员 | 返回 | 用途 |
| --- | --- | --- |
| `status` | `'unknown' \| 'idle' \| 'generating'` | 当前叙事会话的只读状态 |
| `latestRunId` | `string \| null` | 当前会话最新逻辑轮次的 ID，随 SDK 确认的轮次变化更新 |
| `runs.query(params?, options?)` | `Promise<RunPage>` | 以轮为单位向前分页 |
| `runs.get(runId, options?)` | `Promise<Run>` | 读取本会话的一轮 |
| `events.subscribe(types, listener)` | 取消订阅函数 | [接收原生会话事件](03-events.md) |
| `send(text)` | `Promise<Accepted>` | 提交新的玩家输入 |
| `setDraft(text)` | `Promise<SetDraftResult>` | 替换平台输入框当前草稿 |

连接建立和重连时由 SDK 查询最近一轮校准状态，连接断开或等待校准时为 `unknown`。受理执行后为 `generating`，匹配的终态结算后回到 `idle`。作者只需读取 `status`。

`latestRunId` 与 `status` 都是响应式字段。连接失效时 SDK 将 ID 清为 `null`；校准后取服务端按 `runs.seq` 排序的最新一轮，有开场轮也计入，没有轮次时仍为 `null`。运行期间由发送受理响应或 `run.created` 更新，完成或停止后仍可用该 ID 读取结果。读取历史页不会改变它。需要在同一轮重生成完成时刷新内容的组件应同时观察 `status` 和 `latestRunId`。

## 读取轮次

`RunQuery` 的 `limit` 可取 1 至 5，默认 5；省略 `cursor` 读取最近一页。`ReadOptions` 支持 `{ signal?: AbortSignal }`。跨会话游标无效。查询失败时 Promise 拒绝。

| RunPage 字段 | 含义 |
| --- | --- |
| `items: readonly Run[]` | SDK 将每一页排为从早到晚；最近一页的末项是最新轮 |
| `hasMore: boolean`、`nextCursor: string \| null` | 向更早轮次翻页。保留服务端返回的游标，尾页为 null |
| `activeRunId: string \| null` | 会话内正在执行的逻辑轮次 |
| `tipEntryId: string \| null` | 当前持久化条目链的末端，可能指向摘要条目 |

例如最近页为第 8、9、10 轮，再向前取 3 轮得到第 5、6、7 轮。展示时将旧页插到列表开头。以下是读取两页的函数片段，适合在组件 effect 内调用并在清理时取消请求。

```ts
import type { SessionView } from '@sillyrealms/sdk';

async function readRecent(runs: SessionView['runs'], signal: AbortSignal) {
  const page = await runs.query({ limit: 3 }, { signal });
  if (!page.hasMore || page.nextCursor === null) return page.items;
  const older = await runs.query({ limit: 3, cursor: page.nextCursor }, { signal });
  return [...older.items, ...page.items];
}
```

## 插件 KV 与轮次记录

插件组件在顶层调用 `const plugin = useSRPlugin()`。插件设置和被导入的插件组件均可用 `plugin.kv.get(key)`、`set(key, value)`、`delete(key)`、`list(pattern)` 和 `use<T>(key, fallback)` 访问该插件的 KV。缺失键返回 `undefined`，已保存的 JSON `null` 保留原值。`list('view/*')` 按 SQLite GLOB 匹配，按键排序，一次返回全部匹配的 `{items, nextCursor: null}`。React 组件用 `const [value, setValue] = plugin.kv.use('limit', 3)` 订阅一个键。

会话舞台通过 `plugin.runData.getRecord(runId)` 读取本插件在指定轮次的记录。需要最新轮次的组件用 `useSRSession()` 取得 `latestRunId` 和 `status`，在状态为 idle 且 ID 非空时发起读取。历史组件可直接传入所选 Run 的 ID。在 effect 清理时忽略过期响应。

结果为 `Promise<PluginRunRecord[]>`。每项为 `{id: string, revision: number, data: Value}`，按追加顺序排列。空轮次返回 `[]`，保存 JSON null 后对应项的 `data` 为 null。旧插件从读取单对象改为逐项读取 data。设置页调用轮次接口会以 SESSION_UNAVAILABLE 失败。宿主绑定当前会话和插件，舞台内的世界与插件组件共用文档。

```ts
const { runData } = useSRPlugin();
const row = await runData.addRecord(runId, { text: '留下' });
const saved = await runData.updateRecord(runId, row.id, { text: '去北门' }, row.revision);
const records = await runData.getRecord(runId);
await runData.deleteRecord(runId, saved.id, saved.revision);
```

重复调用 addRecord 会产生独立记录。修改和删除携带最近读取的 revision，遇到 PLUGIN_RECORD_REVISION_CONFLICT 时重新读取列表后再决定如何处理。

## Run 与 Message

`Run.id` 标识一次发送。通过 `createdAt` 和 `finishedAt` 读取毫秒时间戳。可按 `status` 收窄类型。

| Run.status | finishedAt | stopReason |
| --- | --- | --- |
| `running`、`stopping` | null | null |
| `completed` | number | null |
| `stopped` | number | 原始 `StopReason` |

`messages` 按顺序包含本轮普通消息。开场轮可以只有助手消息，生成中或中止的轮次可以只有玩家消息。`Run.hasRunState` 表示本轮已保存的快照至少有一个状态根，值为 null、false 或 0 的根也计入。该标记随列表和单轮查询返回。每条 `Message` 有 `id`、`timestamp`、`role`、`content`、`status`。玩家消息为 `complete`，助手消息可以是 `streaming`、`complete` 或 `partial`。助手消息的可选字段 `reasoning_content` 保存可展示的思考文本，含生成中的当前前缀。同一 Run 可包含多条助手消息，各有独立 ID。

`RunUsage.knownUsage` 汇总 inputTokens、outputTokens、totalTokens、cacheReadTokens、cacheWriteTokens。`recordedRequestCount` 是已记录请求数，`unknownUsageRequestCount` 是其中用量未知的请求数。

**StopReason 完整取值**（分类仅用于查找）

| 场景 | 原始值 |
| --- | --- |
| 中止 | `cancelled`、`server_shutdown`、`provider_aborted` |
| 服务商与配置 | `provider_error`、`provider_context_window_exceeded`、`model_not_found`、`model_capability_unsupported`、`credential_not_configured`、`credential_unavailable` |
| 上下文与摘要 | `context_budget_exceeded`、`invalid_context`、`summary_capacity_exceeded`、`summary_failed` |
| 模型输出 | `output_limit_reached`、`output_incomplete`、`model_output_invalid` |
| 结算 | `message_persist_failed`、`tip_conflict`、`session_deleted`、`internal_error` |

## 发送、草稿

`send(text)` 要求会话为 `idle`，文本去除两端空白后非空，原字符串长度最多 100,000 个 UTF-16 码元。服务端展开 EJS 后按同样规则校验最终正文。Promise 在玩家消息已保存时返回，含 runId、userEntryId、tipEntryId 和 userMessage。模型结果通过事件或 Run 查询读取。状态、输入或服务端校验失败时捕获异常。发送只提交文本，服务端从存储最新末端开始。草稿由当前 frame 管理。

`setDraft(text)` 只替换本 frame 的草稿，允许空串。调用者可等待结果：成功为 `{ ok: true }`，失败为 `{ ok: false, reason }`。`draft_too_long` 表示长度超过 100,000 或运行时传入非字符串，`session_closed` 表示 frame 会话运行时已关闭。

[会话类型](../../packages/sr-sdk/src/stage-contract.ts) · [运行时实现](../../packages/sr-sdk/src/stage/runtime.ts) · 下一章：[03 事件与流式输出](03-events.md)

## 模型目录

世界预览、插件设置和会话舞台共用 `useSRCapabilities()`。组件通过 `models.list({task, limit, cursor, signal})` 读取当前工作区已保存的模型连接，按返回的 nextCursor 加载下一页。

## 会话语音合成

世界或插件组件通过 `useSRCapabilities().tts(input, controls?)` 合成一条音频。舞台命令也可使用 `call.capabilities.tts()`。设置页和预览可先用 `models.list({task:'text-to-speech'})` 选择已保存的配置，再用 `models.describe({modelConfigId, operation:'tts'})` 查询该型号的输入 JSON Schema。生成需要会话。

~~~tsx
const caps = useSRCapabilities();
const [audioPath, setAudioPath] = React.useState<string | null>(null);
const src = useSRAssetUrl(audioPath);

async function speak() {
  const reply = await caps.tts({modelConfigId, text, voiceId, directory:'voices'});
  setAudioPath(reply.result.audio);
}
// 在组件中渲染 src && <audio controls src={src} />
~~~

根据型号传入 voiceId、textFormat、options、providerOptions。MiMo 克隆的 referenceAudio 是平台资源路径字符串，可指向任意世界或插件。每次请求最多 4,000 个 Unicode 码点，参考音频及输出各最多 10 MiB，同时遵循型号自身约束。可通过第二个参数指定 signal 和 timeoutMs（默认 60,000，最大 180,000）。调用方处理 Promise 的返回值或异常；多个朗读按钮各自等待自己的调用。会话广播用于观察进度。重新提交会发起新的合成。[事件](03-events.md) · [音频路径](05-world.md)

## 临时 Agent 调用

会话舞台中的世界组件和插件组件通过 `useSRCapabilities().runAgent(request, controls?)` 获取一次文本生成结果。

```ts
const capabilities = useSRCapabilities()

// 在按钮或命令的处理函数中调用。
const result = await capabilities.runAgent({
  context: { kind: 'session', input: '为<%- user.name %>给出三个调查后院的办法。' },
  options: { maxOutputTokens: 400 },
}, { signal })

showSuggestions(result.text)
```

- `context.kind: 'session'` 按已结算会话和可选的 `presetId` 编译消息。临时 input 使用会话 EJS 展开一次，展开后的文本供预设的 user.input 使用。临时调用使用常驻资料和当前历史中已有的资料，跳过新的关键词激活。正式 Run 活动期间返回忙碌。
- `context.kind: 'messages'` 接受可选的 systemPrompt 和显式的非空 user/assistant 文本数组，末条为 user。所有字段共用同一会话快照，各自独立执行一次 EJS。user.input 取末条 user 消息原文。要发送字面模板标记，可用 `<%%` 输出 `<%`。正式剧情生成期间也可执行。
- 显式 modelConfigId 优先，省略时取绑定会话选中的模型。options.maxOutputTokens 必填，temperature 和 thinkingLevel 按模型支持情况传入。两种输入均省略工具。Server 直接请求模型，超窗时返回错误。
- 结果字段为 invocationId、text、finishReason、usage、model 和 effective。length 表示带输出上限标记的部分文本。组件决定展示或保存。两种调用都不写剧情历史。
- controls 支持 signal 与 timeoutMs，默认 120 秒，最长 300 秒。过程可通过已有 session.events.subscribe 精确订阅。帧关闭或插件实例被替换时，宿主取消对应绑定的请求。

在 `useSRCommand` 的回调中使用 `call.capabilities.runAgent(request)`，模型请求会继承命令的取消信号和追踪标识。组件可以用 `session.setDraft(text)` 将建议填入草稿，或用 `session.send(text)` 把指定建议直接提交为正式叙事。send 将斜杠开头的文本也作为正式玩家输入提交。组件可以通过同一包的 KV 从会话中读取设置面板保存的提示词。

[行动建议插件包](../../data/initial/plugins/action-suggestions-1.2.5.zip) 随应用初始化安装，默认启用，可在插件页停用。在包含 WorldStory 的会话中输入 `/行动建议`。设置页可模拟输入并直接编辑提示词模板。高亮片段代表 `{{args}}`，保存时保留原占位符。模拟输入仅作用于预览，恢复默认后点击保存才生效；建议显示在正文下方。点击建议文字填入草稿，点击同行箭头直接发送该建议并保留已有草稿。推进剧情后清除建议。
