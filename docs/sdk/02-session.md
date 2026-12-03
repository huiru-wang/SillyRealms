# 02 会话与轮次

在会话组件顶层调用 `useSRSession(): SessionView`。得到的对象绑定当前会话。查询、发送和事件订阅均无须传入 sessionId。

| 成员 | 返回 | 用途 |
| --- | --- | --- |
| `status` | `'unknown' \| 'idle' \| 'generating'` | 当前叙事会话的只读状态 |
| `capabilities` | `SessionCapabilities` | 立绘预设状态 `characterSprites` 和行动建议开关 `actionSuggestions` |
| `runs.query(params?, options?)` | `Promise<RunPage>` | 以轮为单位向前分页 |
| `runs.get(runId, options?)` | `Promise<Run>` | 读取本会话的一轮 |
| `events.subscribe(types, listener)` | 取消订阅函数 | [接收原生会话事件](03-events.md) |
| `send(text)` | `Promise<void>` | 提交新的玩家输入 |
| `setDraft(text)` | `Promise<SetDraftResult>` | 替换平台输入框当前草稿 |

连接建立和重连时由 SDK 查询最近一轮校准状态，连接断开或等待校准时为 `unknown`。受理执行后为 `generating`，匹配的终态结算后回到 `idle`。作者只需读取 `status`。`capabilities.characterSprites` 表示关联叙事预设的 `characterSprite` 节点启用；世界素材数量不参与判断。切换或编辑预设时平台会更新该值。`actionSuggestions` 读取会话配置。本轮实际产生的数据见 `run.capabilities` 或[能力输出 Hook](07-components.md)。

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

`Run.id` 标识逻辑轮次。平台点击重新生成会直接请求服务端重跑受理时的最新轮次。重跑沿用该轮 ID，分配新的 `assistantEntryId` 标识本次执行。通过 `createdAt` 和 `finishedAt` 读取毫秒时间戳。可按 `status` 收窄类型。

| Run.status | finishedAt | stopReason |
| --- | --- | --- |
| `running`、`stopping` | null | null |
| `completed` | number | null |
| `stopped` | number | 原始 `StopReason` |

`messages` 按顺序包含本轮普通消息。开场轮可以只有助手消息，生成中或中止的轮次可以只有玩家消息。每条 `Message` 有 `id`、`timestamp`、`role`、`content`、`status`。玩家消息为 `complete`，助手消息为 `complete` 或 `partial`，可包含 `reasoning_content` 和 `tool_calls`。每个 `ToolCall` 有 `index`、`id`、`type: 'function'` 及 `function: { name, arguments }`，其中 arguments 是字符串。

`RunCapabilities` 的各项结果均为可选字段。绘制历史某一轮时直接读取该轮的结果。即使轮次为 `completed`，仍须分别检查所需能力的 status。

| 字段 | 结果 | 可能的 status |
| --- | --- | --- |
| `stateUpdate` | `updates` 按行保留成功和失败记录 | `no_updates`、`success`、`partial_success`、`invalid_updates`、`invalid_tag`、`processing_error` |
| `actionSuggestions` | `items` 保存有效建议文本 | `no_suggestions`、`success`、`partial_success`、`invalid_tag`、`invalid_json`、`invalid_suggestions`、`processing_error` |
| `characterSprite` | `items` 保存这一条助手消息的立绘及其资源引用 | `success`、`partial_success`、`invalid_items`、`invalid_tag`、`processing_error` |
| `vn` | 捕获成功时保存 `rawXml`，可传给官方 VisualNovel 的 xml 属性 | `success`、`invalid_tag`、`processing_error` |

前三种结果均可带 `errors`，每项有 `errorCode`，立绘诊断还可带 `line`。状态更新成功行有 `status: 'success'`、`path`、`value` 和可选的 `reason`。失败行的 status 为 `invalid_json`、`invalid_update`、`invalid_path`、`invalid_value` 或 `processing_error`，可按行读取已有的 `errorCode`、`statePath`、`rulePath` 等诊断。

`RunUsage.knownUsage` 汇总 inputTokens、outputTokens、totalTokens、cacheReadTokens、cacheWriteTokens。`recordedRequestCount` 是已记录请求数，`unknownUsageRequestCount` 是其中用量未知的请求数。

**StopReason 完整取值**（分类仅用于查找）

| 场景 | 原始值 |
| --- | --- |
| 中止 | `cancelled`、`server_shutdown`、`provider_aborted` |
| 服务商与配置 | `provider_error`、`provider_context_window_exceeded`、`model_not_found`、`model_capability_unsupported`、`credential_not_configured`、`credential_unavailable` |
| 上下文与摘要 | `context_budget_exceeded`、`invalid_context`、`summary_capacity_exceeded`、`summary_failed` |
| 模型输出 | `output_limit_reached`、`output_incomplete`、`model_output_invalid`、`tool_execution_unsupported` |
| 结算 | `message_persist_failed`、`tip_conflict`、`session_deleted`、`internal_error` |

## 发送、草稿与输入区按钮

`send(text)` 要求会话为 `idle`，文本去除两端空白后非空，原字符串长度最多 100,000 个 UTF-16 码元。Promise 成功表示提交已受理；最终结果通过事件或 Run 查询读取。状态、输入或服务端校验失败时捕获异常。直接发送不会修改现有草稿。

`setDraft(text)` 只替换本 frame 的草稿，允许空串。调用者可等待结果：成功为 `{ ok: true }`，失败为 `{ ok: false, reason }`。`assist_active` 表示当前输入框正由 AI 帮答写入，`draft_too_long` 表示长度超过 100,000 或运行时传入非字符串，`session_closed` 表示 frame 会话运行时已关闭。

`useSRComposerButtons(buttons: readonly ComposerButton[]): void` 在挂载时登记、卸载时移除本组件的按钮。`ComposerButton` 提供 `label: string` 和 `onClick(): void | Promise<void>`，并可用 `pressed?: boolean` 声明开关状态。点击时平台执行当前 `onClick`，由创作者组件更新状态，并将新值传回 `pressed`。平台同步图标与 `aria-pressed`。显隐开关可指定 `toggleIcon: 'visibility'`，开启时显示睁眼，关闭时显示闭眼。胶囊从输入框左边缘起，按标签自然宽度单行排列，溢出时可横向滚动。停止、重新生成和发起 AI 帮答由平台输入框提供。

```tsx
import React from 'react';
import { useSRComposerButtons, useSRSession } from '@sillyrealms/sdk';

export default function AskForMenu() {
  const { setDraft } = useSRSession();
  const [failure, setFailure] = React.useState('');
  useSRComposerButtons([{ label: '问菜单', onClick: async () => {
    const result = await setDraft('我想看看今天的菜单。');
    setFailure(result.ok ? '' : result.reason);
  } }]);
  return failure ? <small role="status">{failure}</small> : null;
}
```

[会话类型](../../packages/sr-sdk/src/stage-contract.ts) · [运行时实现](../../packages/sr-sdk/src/stage/runtime.ts) · 下一章：[03 事件与流式输出](03-events.md)

读取单轮结果时，`capabilities.vn` 可包含 `{status:"success",rawXml}`、`{status:"invalid_tag"}` 或 `{status:"processing_error"}`。缺少演出块时省略该字段。rawXml 是该轮模型输出的原文，success 只确认外层边界。
