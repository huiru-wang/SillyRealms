# 06 文档、正文与消息组件

## SR.Document

在介绍、开局预览或舞台中渲染一段作品文档。传入 Markdown 字符串，内嵌 HTML 经文档渲染器处理，包内资源按当前世界的资源基址解析。

| prop | 类型 | 含义 |
| --- | --- | --- |
| `content` | string，必填 | 文档原文 |
| `density` | `'reading' \| 'chat'`，默认 `reading` | 写入容器的展示密度 |
| `className` | string，可选 | 附加到外层 div 的样式类 |

例如 `<SR.Document content="## 小饭馆\n今日供应麻婆豆腐。" />`。此组件只需要一段文档文本。

会话舞台组件可以渲染 `<SR.ErrorNotification message={message} />`，由宿主在右下角展示错误。该组件不占用内容布局。

## SR.MessageBody

会话内自定义阅读器可直接渲染已查询的消息，也可以传入本次执行累计的流式正文。必填 props 为 `message: Pick<Message, 'id' | 'role' | 'content'>` 和所属轮次的 `runId: string`。组件按角色应用世界卡声明的消息规则，并以 Markdown 渲染正文。标准阅读器在正文上方单独呈现可展开的思考文本，生成期间即可展开查看。自定义阅读器可使用助手消息的 `reasoning_content` 和对应的流式增量。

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

在世界卡的 `data.ui.message_rules` 或插件的 `ui.message_rules` 中用 `roles` 选择消息角色，用 `pattern`、`flags` 匹配正文。文本替换使用 `{ type: 'markdown' | 'html', text }`，可在 text 中使用 `$&`、`$1` 或 `$<name>` 引用匹配结果；组件替换使用 `{ type: 'component', component }` 指向已登记的组件 ID。规则仅影响显示。[世界卡规则格式](../reference/world-card.md)

每条规则只替换实际命中的原文范围，无 `scope` 字段。世界卡规则按声明顺序优先，随后按插件完整 ID 升序、包内声明顺序追加。总计最多 100 条，超额的插件规则跳过并输出诊断。过滤代码、链接目标等受保护区间后，重叠时保留优先级靠前的匹配，不重叠的部分可同时显示。组件 ID 只在本包内解析。

插件启停或重新导入后，在屏消息按新规则重新匹配，保留原文和输入草稿。流式文本变更后等待 60 ms 再发起匹配，连续变化会重置计时。闭合正则要等结束标记到达才能命中，组件收到的是当前匹配片段。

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

[正文渲染实现](../../packages/sr-sdk/src/message-content.tsx) · 下一章：[07 舞台组件](07-components.md)

## 阅读样式

官方 Markdown 入口共用 GFM 解析和默认排版。中英文引号照原文显示，行首 `>` 渲染为引用，支持嵌套列表、标题和引用。会话中的世界卡替换规则与组件插槽由 SR.MessageBody 处理。

样式文件使用 UTF-8 CSS，最大 256 KiB。在设置中导入，或将普通 CSS 文件放入可写数据目录的 `styles/markdown/`。单独导入后立即启用。主题 ZIP 可携带同目录的 `reading.css`，导入后与主题一同启用。服务端将这份 CSS 保存为 `styles/markdown/theme-<主题 ID>.css`，此后它与其他阅读样式一样可以独立选择和删除。文件名用作显示名称。重开设置可发现手工添加的文件。默认排版位于 [default.css](../../packages/sr-sdk/src/markdown/default.css)。

世界介绍、角色介绍、开局 Markdown、世界书、发布说明，以及组件内的 SR.Document 与普通 SR.MessageBody 共用一份样式。开局的组件预览沿用作者布局，其中的 SR.Document 应用通用样式。进入会话后的开局正文按 assistant 消息展示。官方 WorldStory 在 SR.MessageBody 调用上显式设置 `styleByRole`，将实际角色写为正文根的 `data-md-role="user"` 或 `"assistant"`。该可选参数默认关闭。

### 公开选择器

| 内容 | 可用选择器 |
| --- | --- |
| 正文、WorldStory 角色 | `.sr-markdown`、`.sr-markdown[data-md-role="user"]`、`.sr-markdown[data-md-role="assistant"]` |
| 段落与强调 | `p br hr h1 h2 h3 h4 h5 h6 em strong del s`（分别为元素名） |
| 对白引号 | `[data-md-part="quote-mark"]` 选择成对的弯引号（单双）、英文直引号（单双）以及「」和『』，`[data-md-part="quote-text"]` 选择内部文字。范围限于同一段落，可跨行内强调；代码、显式 q 和组件插槽分隔范围。流式内容收到闭引号后生效，默认深色主题中，WorldStory 的 AI 对白及引号为陶橙色，其他正文的对白及引号为亮黄色。浅色主题统一使用深金色。 |
| 引用与列表 | `blockquote ul ol li`；嵌套块可直接选择，如 `blockquote blockquote` |
| 任务 | `[data-md-part="task-list"]`、`li[data-md-checked="true"]` 或 `"false"`、`[data-md-part="task-marker"]`，也可继续使用 `.sr-task-marker` |
| 表格 | `table thead tbody tr th td`；声明了对齐的单元格带 `data-md-align`，取 left、center 或 right |
| 代码 | `[data-md-part="inline-code"]`、`pre > code`；围栏指定语言时可用 `pre[data-md-language="js"]`，语言标识转为小写 |
| 链接与图片 | `a img`，例如 `a:focus-visible` |
| 经清洗保留的内嵌 HTML | `div span section article header footer b i u small mark sub sup kbd samp var abbr cite q figure figcaption caption tfoot dl dt dd details summary`，例如 `details[open]` |

发布说明和创作者备注只保留标题 h1–h4、段落、换行、强调、删除线、列表、引用、代码、链接与水平线。选用主题不会改变各入口接收的内容格式。普通引号保持原文；行首 `>` 生成 blockquote，Markdown 强调生成 em。

### 编写阅读 CSS

可使用逗号分组、空格、`>`、`+`、`~`，以及公开属性的存在或精确值。支持 `:first-child`、`:last-child`、`:only-child`、`:nth-child()`、`:nth-of-type()`、`:hover`、`:focus-visible`、简单参数的 `:is()`、`:where()`、`:not()` 和 `::first-line`、`::first-letter`、`::marker`、`::selection`。选择器限定在所属正文；组件插槽内新建的 SDK 文档独立应用通用规则。

可调字体、行高、字距、缩进、对齐、装饰线、换行、内外边距、边框、圆角、盒阴影（`box-shadow`）、背景色与本地渐变、宽度与最大宽度、列表和表格间距。图片还可设置 height、max-height 和 object-fit，链接可设置焦点轮廓。支持自定义 `--md-*` 变量、var 回退、calc、min、max、clamp、rgb/hsl、color-mix 以及 linear/radial-gradient。主题颜色可取 `--reading-text`、`--reading-muted`、`--reading-surface`、`--reading-border`、`--reading-bg` 和 `--accent`，会话字号可取 `--sr-story-font-size`。

可用单一 min-width / max-width、print 或 prefers-color-scheme 条件。明暗条件跟随 SR 所选主题。样式表使用本地字体栈，导入时校验声明、变量、选择器及其作用域。正文按默认排版、作品样式、作品行内排版、用户阅读样式的顺序覆盖。

```css
blockquote { border-inline-start: 3px solid var(--accent); }
.sr-markdown[data-md-role="user"] { color: var(--reading-muted); }
.sr-markdown[data-md-role="assistant"] { line-height: 1.9; }
.sr-markdown[data-md-role] { border: 2px solid #594033; box-shadow: 4px 4px 0 #795c45; }
```

内置阅读样式只有默认样式。需要自定义时，可在设置中导入自己的 CSS 文件。

世界详情中的 Markdown 和世界书正文在统一 iframe 的文档根清洗后渲染。它通过端口接收主题和阅读样式，正文重排后报告高度。页内链接在文档内定位，外部链接先展示目标，由用户在宿主中打开。
