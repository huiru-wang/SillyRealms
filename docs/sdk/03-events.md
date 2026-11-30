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

下表中，“执行字段”指 `sessionId`、`runId`、`assistantEntryId`、`timestamp`、`provider`、`model`，后两项可以为 null。“消息字段”指 `sessionId`、`runId`、`messageId`。“帮答字段”指 `sessionId`、`requestId`、`timestamp`。

| event | data | 何时消费 |
| --- | --- | --- |
| `session.created` | sessionId、tipEntryId、timestamp、opening（runId、message） | 开局已保存。首次进入可直接查询开场轮 |
| `session.configuration.updated` | sessionId | 会话切换叙事预设或关联叙事预设配置已保存，平台重新读取会话详情 |
| `world.updated` | sessionId、worldId、version、revision、timestamp | 该世界的新版内容已应用 |
| `run.created` | 执行字段、messages（一个玩家消息）、tipEntryId、deletedMessageIds | 本次执行已受理，开始新的流式视图 |
| `run.summarizing` | 执行字段 | 开始摘要调用 |
| `run.summarized` | 执行字段、entryId | 摘要已保存 |
| `run.delta` | 执行字段、messageId、messages（一个助手输出） | 读取正文、思考文本、工具调用增量或最终快照 |
| `run.usage` | 执行字段、usage（RunUsage） | 读取本次结算的轮次用量 |
| `run.completed` | 执行字段、savedMessageIds、tipEntryId | 成功结算，此时可读取持久化结果 |
| `run.stopped` | 同 completed，另有 stop_reason（StopReason） | 中止或失败已结算，可读取已保留的消息 |
| `message.deleted` | 消息字段、assistantEntryId、tipEntryId | 重新生成已移除旧消息。messageId 指向旧消息，assistantEntryId 指向新执行 |
| `state.changed` | scope、path、value | 有效状态变化；空 path 表示整个作用域被替换 |
| `action_suggestions.created` | 消息字段、items（字符串数组） | 收到该消息的行动建议 |
| `character_sprite.changed` | 消息字段、items（Sprite 数组） | 整组替换该消息的立绘，空数组表示清空 |
| `reply_assist.delta` | 帮答字段、delta.content | 本次帮答的文本增量 |
| `reply_assist.completed` | 帮答字段、snapshot.content | 帮答完成 |
| `reply_assist.stopped` | 帮答字段、snapshot.content、stop_reason（string） | 帮答中止 |

组件可只订阅自己消费的事件。例如阅读器可以只关心正文和轮次终态。帮答事件在会话中可见，只有发起帮答的平台输入框会将它们应用到本地草稿。

## 消费正文与思考文本

`run.delta.data.messages[0].delta` 中的 `content`、`reasoning_content` 和 `tool_calls` 均可省略。正文和思考文本各自追加。工具调用按 `index` 归并，`function.arguments` 是分段字符串。出现 `snapshot` 时使用其中的完整正文、思考文本和工具调用覆盖累计结果，避免将同一段计算两次。`finish_reason` 是输出结束标记，持久化终态由 `run.completed` 或 `run.stopped` 通知。

下面的组件只显示挂载期间接收的实时输出。新执行到来时清空上轮文字，用 `assistantEntryId` 区分同一轮的重新生成。

```tsx
import React from 'react';
import { useSRSession } from '@sillyrealms/sdk';

export default function LiveOutput() {
  const { events } = useSRSession();
  const [live, setLive] = React.useState({ id: '', body: '', thought: '' });
  React.useEffect(() => events.subscribe(['run.created', 'run.delta'], e => {
    const id = e.data.assistantEntryId;
    if (e.event === 'run.created') {
      setLive({ id, body: '', thought: '' });
      return;
    }
    const { delta, snapshot } = e.data.messages[0];
    setLive(prev => ({
      id,
      body: snapshot?.content ?? ((prev.id === id ? prev.body : '') + (delta.content ?? '')),
      thought: snapshot?.reasoning_content ??
        ((prev.id === id ? prev.thought : '') + (delta.reasoning_content ?? '')),
    }));
  }), [events]);
  return <section><aside>{live.thought}</aside><p>{live.body}</p></section>;
}
```

完整阅读器应先订阅，再读取最近一页，将持久化消息和实时输出按 ID 合并。事件可能早于发送回执到达。断线期间的增量不会重放，中途进入时先展示已持久化消息，继续消费后续增量，有完整快照时覆盖临时文本，终态后按 runId 重读即可取得结算结果。会话状态的自动校准与阅读器自己展示了多少正文是两件独立的事。[官方阅读器实现](../../data/components/sillyrealms/stage-components/WorldStory.tsx) · [服务端事件协议](../runtime/server-events.md)

下一章：[04 状态读写](04-state.md)
