# 02 会话与轮次

在会话组件顶层调用 `useSRSession(): SessionView`。得到的对象绑定当前会话。查询、发送和事件订阅均无须传入 sessionId。

| 成员 | 返回 | 用途 |
| --- | --- | --- |
| `runtimeConfig` | `StageSessionConfig \| null` | 当前会话最近确认的只读配置，含预设元数据 |
| `status` | `'unknown' \| 'idle' \| 'generating'` | 当前叙事会话的只读状态 |
| `latestRunId` | `string \| null` | 当前会话最新逻辑轮次的 ID，随 SDK 确认的轮次变化更新 |
| `runs.query(params?, options?)` | `Promise<RunPage>` | 以轮为单位向前分页 |
| `runs.get(runId, options?)` | `Promise<Run>` | 读取本会话的一轮 |
| `events.subscribe(types, listener)` | 取消订阅函数 | [接收原生会话事件](03-events.md) |
| `send(text)` | `Promise<Accepted>` | 提交新的玩家输入 |
| `setDraft(text)` | `Promise<SetDraftResult>` | 替换平台输入框当前草稿 |
| `offerComposerPrediction(text)` | `() => void` | 在空输入框展示临时候选，返回撤回本次候选的函数 |

连接建立和重连时由 SDK 查询最近一轮校准状态，连接断开或等待校准时为 `unknown`。受理执行后为 `generating`，匹配的终态结算后回到 `idle`。作者只需读取 `status`。

`latestRunId` 与 `status` 都是响应式字段。连接失效时 SDK 将 ID 清为 `null`；校准后取服务端按 `runs.seq` 排序的最新一轮，有开场轮也计入，没有轮次时仍为 `null`。运行期间由发送受理响应或 `run.created` 更新，完成或停止后仍可用该 ID 读取结果。读取历史页不会改变它。需要在同一轮重生成完成时刷新内容的组件应同时观察 `status` 和 `latestRunId`。

## 读取会话配置

会话舞台中的世界组件、插槽和消息组件可直接读取 `useSRSession().runtimeConfig`。宿主统一刷新，组件随快照更新而重新渲染。初始化尚未校准、断线、已知绑定切换但详情尚未返回或刷新失败时，值为 `null`。插件设置和世界详情预览没有会话上下文。

```tsx
import { useSRSession } from '@sillyrealms/sdk'

export default function ReaderEntry() {
  const { runtimeConfig } = useSRSession()
  const preset = runtimeConfig?.narrativePreset
  if (preset?.id !== 'acme.vn.narrative' || preset.source !== 'acme/vn') return null
  return <span>{preset.name} · r{preset.revision}</span>
}
```

| StageSessionConfig 字段 | 内容 |
| --- | --- |
| `narrativePresetId` | 当前绑定的叙事预设 ID |
| `narrativePreset` | `NarrativePresetInfo`，包含 `id`、`source`、`type`、`name`、`description` 和 `revision` |
| `apiModelConfigId` | 已选模型连接 ID，未选择时为 null |
| `thinkingLevel` | 当前思考档位，沿用默认时为 null |
| `fontSize` | 已保存的阅读字号，13–21 |

预设的 `id` 与 `narrativePresetId` 相等。`source` 为来源插件完整 ID 或 null，`type` 为 `narrative`，`description` 可为 null。修改或覆盖同 ID 预设都会递增本地 `revision`。来源不保证提示词未经编辑。快照及其预设对象均为只读，不提供预设模板、模型凭据或按 ID 查询其他预设的能力。

此配置代表当前选择。历史消息应按实际正文解析，不能据此认定生成某条消息时的预设。配置事件表示宿主需要刷新，事件回调运行时新快照可能尚未到达。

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

## Run 与 Message

`Run.id` 标识一次发送。通过 `createdAt` 和 `finishedAt` 读取毫秒时间戳。可按 `status` 收窄类型。

| Run.status | finishedAt | stopReason |
| --- | --- | --- |
| `running`、`stopping` | null | null |
| `completed` | number | null |
| `stopped` | number | 原始 `StopReason` |

`messages` 按顺序包含本轮普通消息。开场轮可以只有助手消息，生成中或中止的轮次可以只有玩家消息。`Run.hasRunState` 表示本轮已保存的快照至少有一个状态根，值为 null、false 或 0 的根也计入。该标记随列表和单轮查询返回。每条 `Message` 有 `id`、`timestamp`、`role`、`content`、`status`。玩家消息为 `complete`，助手消息可以是 `streaming`、`complete` 或 `partial`。助手消息的可选字段 `reasoning_content` 保存可展示的思考文本，含生成中的当前前缀。同一 Run 可包含多条助手消息，各有独立 ID。

`RunUsage.knownUsage` 汇总 inputTokens、outputTokens、totalTokens、cacheReadTokens、cacheWriteTokens。`recordedRequestCount` 是已记录请求数，`unknownUsageRequestCount` 是其中用量未知的请求数。

### 工具调用

`Run.tools` 始终是只读数组。每个元素对应一次工具调用。批量读取多份资料仍占一行。列表和单轮查询使用同一结构，订阅 `run.tool` 时从 `event.data.tool` 读取变化项。

| ToolView 字段 | 含义 |
|---|---|
| assistantEntryId、toolCallId | 共同标识一次调用。不同助手消息可复用调用 ID |
| assistantSeq、order | 按两者升序展示。order 在每条助手消息中从 0 开始 |
| afterMessageId | 展示在这条可见消息之后。纯工具调用锚定此前的对白 |
| label、summary | 可公开的工具名与摘要，按纯文本显示 |
| status | running 包括等待结果提交，success 表示正常返回，failed 表示失败，interrupted 表示中断 |
| resultEntryId | 三种终态才有的结果条目 ID |

工具状态与整轮状态独立。单项资料不可用时，工具仍可正常返回，摘要标出不可用数量。WorldStory 将同一位置的多次调用折叠展示。工具不占用对白，也不进入复制和朗读文本。

### 轮次停止原因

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

### 输入框候选

`offerComposerPrediction(text)` 在当前 frame 已连接且会话空闲时保存本轮候选。平台会去除首尾空白，忽略空值、非字符串、多行、以 `/` 开头或超过 100,000 个 UTF-16 码元的候选。调用不会改变草稿、焦点或发送状态。草稿非空、输入框折叠、录音或等待提交时隐藏候选。

输入框聚焦后，单独按空格可以把可见的候选作为一次可撤销的编辑填入草稿，光标停在末尾。输入法组字、组合键和已有正文中的空格保留正常输入行为。接收、手动编辑或调用 `setDraft` 均保留本轮候选。删除或撤销至空草稿后，候选再次显示，可以重复接收。新一轮开始、校准到其他轮次或断开连接时清除候选。

最近一次有效提供的候选优先。撤回函数只清除自己提供的候选，可直接作为 React 清理函数。异步生成时，组件还要取消过时的请求，避免旧结果重新出现。

```tsx
const {offerComposerPrediction} = useSRSession()
useEffect(() => {
  if (prediction) return offerComposerPrediction(prediction)
}, [offerComposerPrediction, prediction])
```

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

在 `useSRCommand` 的回调中使用 `call.capabilities.runAgent(request)`，模型请求会继承命令的取消信号和追踪标识。组件可以用 `session.setDraft(text)` 将建议填入草稿，或用 `session.send(text)` 把指定建议直接提交为正式叙事。send 将斜杠开头的文本也作为正式玩家输入提交。

## 插件私有数据

在插件设置或舞台组件中调用 `useSRPlugin().data`。宿主按组件所属包绑定身份。插件自行定义分组、键、值和清理时机。同组同键唯一，跨组或跨插件可复用键名。scope 和 key 必填非空，scopeId 无实例时填空串，三个字段各限 256 个 UTF-16 代码单元，按原文匹配。

```tsx
const {data} = useSRPlugin()
const group = {scope: 'settings', scopeId: ''}
const address = {...group, key: 'promptTemplate'}
const saved = await data.set({...address, value: '给出四个行动建议'})
const item = await data.get(address)
const page = await data.list({...group, limit: 20})
await data.delete({...address, ifMatch: {id: saved.id, version: saved.version}})
```

`PluginDataRow` 返回 id、scope、scopeId、key、value、sort、version、createdAt、updatedAt。id 为精确的十进制字符串，时间为 Unix 毫秒。get 对缺失键返回 null，保存 JSON null 的记录仍返回一行。无条件 set 原子新增或覆盖，保留已有 ID、创建时间和省略的 sort，version 从 1 开始随成功保存递增。sort 可以是有符号安全整数。set 和 delete 可指定已读行的 `{id,version}` 作为 ifMatch；过期或已删除的记录返回冲突。无条件删除缺失键也会成功。

list 在指定分组内按 sort、id 升序返回，默认 50 条，最多 100 条。后续页原样传回 nextCursor，末页为 null。修改排序可能改变实时分页结果。设置页可在停用时使用；舞台沿用当前会话和插件实例的准入。删除 Run、会话或世界后，插件仍持有自己的记录。

## 会话组件生图

组件从 `useSRCapabilities()` 获取 `SRCapabilities`，命令回调从 `call.capabilities` 获取同一接口。调用 `generateImages(input, {signal, timeoutMs}?)` 返回本次生成的 Promise。选配置时，纯文本使用 `models.list({task:'text-to-image'})`，带参考图使用 `image-text-to-image`。生成需要有效的会话舞台绑定。

| 字段 | 约定 |
| --- | --- |
| modelConfigId | 所选工作区模型连接的 ID。 |
| prompt、references | 提示词或有序参考图至少提供一项。每张图片传 `{role,assetPath}`，role 为 source、reference 或 mask。部分型号要求非空提示词。 |
| options | 可选 size（width、height）、aspectRatio、count、seed、negativePrompt、outputMimeType。具体格式、范围与组合由型号校验。 |
| providerOptions | 型号专属的 JSON 参数，例如 NovelAI 的 strength。 |
| directory | 调用方属主下的相对目录，默认 generated。 |

返回值含 invocationId、所用 model 和 result。result.images 至少有一项，result.text 为模型附带的可选文本。组件卸载、命令取消或会话结束会中止对应请求。历史消息应在点击时取得原 runId，插件可在成功取得结果后用 `useSRPlugin().data.set({scope:'illustration',scopeId:sessionId,key:runId,value:result.images})` 保存路径，重新挂载时按相同地址读取。[限额与提交规则](../runtime/server-http.md#会话组件生图) · [组件示例](07-components.md#按参考图生成插图)
