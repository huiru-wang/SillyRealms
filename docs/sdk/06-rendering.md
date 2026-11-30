# 06 文档、正文与消息组件

## SR.Document

在介绍、开局预览或舞台中渲染一段作品文档。传入 Markdown 字符串，内嵌 HTML 经文档渲染器处理，包内资源按当前世界的资源基址解析。

| prop | 类型 | 含义 |
| --- | --- | --- |
| `content` | string，必填 | 文档原文 |
| `density` | `'reading' \| 'chat'`，默认 `reading` | 写入容器的展示密度 |
| `className` | string，可选 | 附加到外层 div 的样式类 |

例如 `<SR.Document content="## 小饭馆\n今日供应麻婆豆腐。" />`。此组件只需要一段文档文本。

## SR.MessageBody

会话内自定义阅读器可直接渲染已查询的消息，也可以传入本次执行累计的流式正文。必填 props 为 `message: Pick<Message, 'id' | 'role' | 'content'>` 和所属轮次的 `runId: string`。组件按角色处理正文、Markdown、角色扮演标记和世界卡声明的消息规则。思考文本可由外层单独呈现。

```tsx
import React from 'react';
import { SR, type Run } from '@sillyrealms/sdk';

export default function TurnBody({ run }: { run: Run }) {
  return <article>{run.messages.map(message =>
    <SR.MessageBody key={message.id} message={message} runId={run.id} />
  )}</article>;
}
```

这里的 `TurnBody` 由查询到 Run 的父组件传参。把某个组件登记成作者根时，frame 直接挂载它，根组件应自行调用 SDK 取得所需数据。

## 消息替换组件

在世界卡的 `data.message_render.rules` 中用 `roles` 选择消息角色，用 `pattern`、`flags` 匹配正文。文本替换使用 `{ type: 'markdown' | 'html', text }`，可在 text 中使用 `$&`、`$1` 或 `$<name>` 引用匹配结果；组件替换使用 `{ type: 'component', component }` 指向已登记的组件 ID。规则仅影响显示。[世界卡规则格式](../reference/world-card.md)

命中后，`SR.MessageBody` 将以下 `MessageComponentProps` 传给组件。

| prop | 含义 |
| --- | --- |
| `match: string` | 整段匹配原文 |
| `groups: Array<string \| undefined>` | 从下标 0 开始的捕获组；可选组未命中时为 undefined |
| `namedGroups: Record<string, string \| undefined>` | 按命名捕获组读取 |
| `message: { id, role }` | 来源消息 ID 与 `user` 或 `assistant` 角色 |
| `runId: string` | 来源轮次，可据此查询该轮完整记录 |

例如让规则匹配 `【地点：码头】`，用 `【地点：([^】]+)】` 捕获地点。下面的组件适合嵌入段落。默认展示方式为 block；将组件静态属性 `srDisplay` 设为 `'inline'` 可声明行内展示。遇到受保护的 Markdown 结构或组件渲染失败时，渲染器可保留匹配原文。

```tsx
import React from 'react';
import type { MessageComponentProps } from '@sillyrealms/sdk';

export default function Place({ match, groups }: MessageComponentProps) {
  return <strong>{groups[0] ?? match}</strong>;
}
Place.srDisplay = 'inline' as const;
```

[正文渲染实现](../../packages/sr-sdk/src/message-content.tsx) · 下一章：[07 能力输出与舞台组件](07-components.md)
