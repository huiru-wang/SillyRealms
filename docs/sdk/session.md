# 会话、轮次和事件

`useSRSession()` 提供只读 status、capabilities、send、setDraft、runs 和 events。每个会话 frame 绑定先监听、查询最近一轮，重连重新校准。status 在状态未知或断线时为 unknown，接受到终态之间为 generating，确认空闲为 idle。characterSprites、actionSuggestions、replyAssist 是会话设置中的原始开关。

```tsx
const session = useSRSession();
const page = await session.runs.query({limit: 3});
const stopped = page.items.filter(run => run.status === 'stopped');
const detail = await session.runs.get(stopped[0].id); // 有停止轮时读取
```

每页 1–5 轮，默认 5。每页按阅读顺序返回 items，向前翻页传 nextCursor。hasMore、activeRunId、tipEntryId 来自同次读取。详情和页项同型。Run 的 status 为 running、stopping、completed、stopped，停止原因 stopReason 保留服务端原值。普通消息有 complete 或 partial 状态。摘要不占消息位置，tip 可以指向摘要。再生会替换同一轮的 assistantEntryId、能力结果和助手消息。

```tsx
React.useEffect(() => session.events.subscribe(['run.delta','run.stopped'], event => {
  if (event.event === 'run.delta') {
    const {delta,snapshot} = event.data.messages[0];
    // delta.reasoning_content 为思考增量，snapshot 存在时整体替换。
  } else {
    console.log(event.data.stop_reason, event.data.savedMessageIds);
  }
}), [session.events]);
```

所有会话 SSE 按原名和完整 data 分发。按需订阅，退订幂等。断线没有回放，缺失的前缀等待定稿快照或终态补读。监听不会触发生成。Server 的用量、摘要、帮答和未来新增的命名事件同样可观察。已知事件的数据类型见 [契约](../../packages/sr-sdk/src/stage-contract.ts)。

`await session.send(text)` 表示受理，保留编辑中的草稿。`await session.setDraft(text)` 写本地草稿并报告 ok 或失败 reason。停止、重新生成和 AI 帮答由常驻平台输入框触发。跨标签可观察帮答文本，只有发起方自动写入草稿。

## useSRComposerButtons(buttons)

每项声明 label、onClick。多个组件可独立登记和卸载。平台在 iframe 内用等宽胶囊单行居中展示，溢出横向滚动。按钮点击直接执行当前回调。
