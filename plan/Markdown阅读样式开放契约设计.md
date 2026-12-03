# Markdown 阅读样式开放契约

本方案已实施。当前选择器索引见 [SDK 阅读样式](../docs/sdk/06-rendering.md#阅读样式)，交付与验证见[任务清单](Markdown阅读样式开放实施任务.md)。

## 现状与目标

SR 已有共用的 Marked GFM 解析器、默认 CSS、导入目录和跨 frame 阅读样式通道。当前主要障碍是可选择的元素与上下文太少。SDK 生成的消息正文没有角色属性，WorldStory 的角色类在正文外。中文双引号保留为文本。导入编译器只接受少数标签、关系、属性与伪类，即使页面能显示其他元素，阅读样式也未必能选中。发布说明另有更小的 HTML 白名单。

建议保留一个样式选择和一个 SDK 排版契约。已有的 `SR.Document` 接收文档，`SR.MessageBody` 负责消息规则、指令和组件插槽，两者共用根属性、正文标注和样式编译。新接入方选择业务入口即可获得阅读样式，无需在 WorldStory 或每张世界卡里再实现一次。

## 通用样式与 WorldStory 消息角色

所有官方正文使用同一份阅读 CSS。世界介绍、角色介绍、开局的 Markdown 预览、世界书条目、发布说明、创作者备注，以及作者组件里调用的 SR.Document，共享同一组元素选择器。例如，一条 `blockquote` 规则可同时改变这些入口中实际渲染的引用块。

唯一按业务区分的点位是 WorldStory 消息正文的 `.sr-markdown[data-md-role="user"]` 和 `.sr-markdown[data-md-role="assistant"]`。计划由 WorldStory 调用 SR.MessageBody 时显式启用角色样式，MessageBody 从已有 message.role 取值。普通调用默认只输出通用正文根。开场、历史、流式和重新生成使用同一条消息路径。气泡外壳、思考区、平台通知和输入框由各自组件排版。

### 开局现有行为

* 世界详情的开局预览读取 `openings[].presentation`。作者可指定 Markdown，也可指定已登记的组件，例如 `{ "type": "component", "component": "OpeningPreview" }`。省略展示配置时，预览公开的 `opening.content`。
* 预览组件自行负责布局，其中主动使用 SR.Document 的正文自动跟随通用阅读样式。
* 创建会话时，平台将 `opening.content` 写为首条 assistant 消息，并替换用户名称占位符。在 WorldStory 阅读这条消息时可应用 assistant 样式。参见[开局创作说明](../docs/creator/world-content.md)。

## 可定制点位全集

表中的元素名可直接作为导入 CSS 的选择器。方括号为计划由 SDK 写入的语义属性。只对实际存在并通过对应入口清洗的结构生效。

| 点位 | 选择器 | 可实现的效果 |
| --- | --- | --- |
| 整篇正文及 WorldStory 消息 | `.sr-markdown`，WorldStory 根另可匹配 `[data-md-role="user"]` 或 `[data-md-role="assistant"]` | 字族、基准字号、字距、行高、底色、边线、最大行宽、内外留白 |
| 段落与行 | `p`、`p + p`、`br`、`p::first-line`、`p::first-letter` | 段距、首行缩进、首字或首行装饰；br 保留原换行 |
| 六级标题 | `h1` 至 `h6` | 逐级字号、字重、章标题装饰、标题后第一段 |
| 行内强调 | `em`、`strong`、`del`，可组合如 `strong em` | 斜体、粗体、删除线，可辅以颜色或下划线 |
| 引用块 | `blockquote`、`blockquote blockquote`、`blockquote > p` 等 | 边线、背景、层级与段落间距 |
| 有序、无序和嵌套列表 | `ol`、`ul`、`li`、`li::marker`、`li > ul` 等 | 编号和标记样式、缩进、项距 |
| GFM 任务列表 | `[data-md-part="task-list"]`（直接含任务项的列表）、`li[data-md-checked="true"]` / `"false"`、`[data-md-part="task-marker"]` | 整个列表、完成项、未完成项、静态勾选图标；兼容旧 `.sr-task-marker` |
| 表格 | `table`、`thead`、`tbody`、`tr`、`th`、`td`，以及单元格 `[data-md-align="left|center|right"]` | 表头、边框、奇偶行、指定列、GFM 对齐方式；未声明对齐时省略属性 |
| 代码 | `[data-md-part="inline-code"]`、`pre`、`pre > code`、`pre[data-md-language="js"]` | 行内代码、整块代码、内容与指定语言；语言取围栏信息首个有效标识，转小写，普通缩进代码无语言属性 |
| 链接 | `a`、`a:hover`、`a:focus-visible` | 颜色、下划线、键盘焦点轮廓 |
| 图片 | `img` | 尺寸、圆角、边框、对象适配；Markdown 图片的 alt 保留给辅助技术 |
| 水平线与文本选择 | `hr`、`::selection`（限正文） | 章节分隔、选中文字的前景和背景 |
| 允许的内嵌 HTML 排版 | `div`、`span`、`section`、`article`、`header`、`footer`、`b`、`i`、`u`、`s`、`small`、`mark`、`sub`、`sup`、`kbd`、`samp`、`var`、`abbr`、`cite`、`q`、`figure`、`figcaption`、`caption`、`tfoot`、`dl`、`dt`、`dd`、`details`、`summary` | 如图注、表题、键帽、术语、展开摘要；`details[open]` 可单独设置。均需原文实际提供 |

上表为公开点位。语法不自动生成脚注、目录、图片说明、说话人身份、代码行号或词法着色。语言属性可以选择整块代码。普通段落可按正文结构排版。

发布说明和创作者备注保持现有内容策略，只保留 p、br、strong、em、del、ul、ol、li、code、pre、blockquote、h1–h4、a、hr。保留元素可应用对应的样式，普通 code/pre 可以区分；图片、内嵌 HTML 和围栏语言不在此入口承诺范围。版本窗口外层的 details/summary 也属于平台。

### 对白与斜体的识别

* 普通中文引号照原文显示。Markdown 的 `> 引文` 生成 blockquote，经清洗保留的显式 HTML `<q>` 可以选择 q。WorldStory 沿用相同语义。
* `em` 只命中解析器产生的强调。例如截图中的 `*换身干净衣裳。*这话……` 若保留星号，CSS 无法把它们变成强调节点。可写 `*换身干净衣裳*。这话……`。改变中文标点处的 Markdown 解析规则应单独决定，避免同一份旧文档重排。

## CSS 能力与主题适配

1. **选择器**。保留旧文件的裸标签和 `.sr-markdown`。支持分组、后代、直接子级、相邻和后续兄弟、公开属性的存在与精确值、`:first/last/only-child`、`:nth-child()`、`:nth-of-type()`（an+b、odd、even）、`:hover`、`:focus-visible`、`:is()`、`:where()`、`:not()`（参数限公开简单选择器），以及表列的四种伪元素。根只能出现在选择器起点；兄弟组合符的两端必须属于同一正文，不能以根为左端。复杂关系通过已公开的语义属性表达，无需向外查找宿主元素。
2. **声明**。保留现有排版属性。扩充为字体族、大小、粗细、字形、变体，行高、字间距、词距、制表宽度、段首缩进、对齐、装饰及其线型/颜色/粗细、下划线偏移、换行、垂直对齐；前景、背景色和不含资源的线性/径向渐变；物理及逻辑边距、内距、边框及圆角；宽度、最大宽度、对应逻辑尺寸、自动行内居中；列表类型和位置、表格边框合并和间距。图片另可设高度、最大高度、object-fit；链接焦点可设 outline 与 outline-offset。表格和代码保留移动端横向溢出，由默认样式处理。根字号以已有会话字号为基准，示例优先用 em、百分比和 ch。
3. **变量与函数**。继续支持现有的 `--reading-text/bg/surface/muted/border`、`--accent` 与已有 `--sr-story-*` 公开变量；让主题作者可声明自己的 `--md-*` 并用 var 引用或回退。支持本机字体栈，常用颜色、rgb/hsl、color-mix、calc、min、max、clamp 及上项渐变。按属性解析并校验函数、单位和变量，递归验证回退；自定义属性只存允许的本地排版值，禁止重写平台令牌。明暗主题优先从现有令牌派生颜色。
4. **条件规则**。延续单项 min/max-width 与 prefers-color-scheme。明暗按 SR 实际主题解释，宽度按各渲染文档的视口解释；另支持 print 以调整纸面排版。所有条件内部继续执行相同的选择器和值校验。
5. **作用域与优先级**。原文件只在编译通过后生效。用选择器 AST 绑定到 SDK 创建的真实根，以最近的 Markdown 根作为边界，排除插槽及其作者 DOM；伪元素、分组、嵌套函数和兄弟关系都必须遵循此规则。可用原生作用域实现，发行目标若缺乏相应能力，使用逐根标识的作用域编译或等效实现，验收以相同计算样式为准。被正文包围的插槽在入口恢复平台基准继承值，嵌套 SR.Document 则独立应用通用样式。先移除输入中冒充平台的 data-md 属性和保留类，再由 SDK 赋值。任务状态和代码语言取自解析结果，不读本地化标签。
6. **级联**。平台结构与可用性规则归宿主，正文排版约定为默认样式 → 经清洗的作品排版 → 用户阅读样式。使用显式级联层解决作者高权重选择器及 stage 内后插入 style 的问题；旧作品的合法行内样式默认照常显示。要承诺用户可覆盖同一排版属性，实施时将清洗后的行内排版声明转成作用于对应元素的作品层规则，保留作品层内部的原顺序与优先级。宿主与会话主题同步沿用已验证通道；阅读样式切换只更新样式节点。
7. **导入约束**。沿用 UTF-8、每文件 256 KiB、设置页选择、本地数据目录 `themes/markdown/`、客户端保存选择及现有 API。服务端和各渲染环境执行同一个编译器。解析选择器和值的 AST，拒绝未支持的语法并报告行、列、原因，保留上个有效样式。禁止外部加载（含 URL、字体和 import）、任意 ID/类和属性探测、生成文本、脚本、固定定位、覆盖宿主交互、!important；不提供对插槽、消息 ID、资源地址等实现细节的选择。规则只控制阅读外观，不能借导入 CSS 扩展内容权限。

## CSS 示例

**当前即可使用**。给所有支持引用块的入口增加色线，并突出已经解析成功的斜体。

```css
blockquote {
  border-inline-start: 3px solid var(--accent);
  padding-inline-start: 1em;
  color: var(--reading-text);
}
em { font-style: italic; text-decoration: underline; }
```

**以下为拟议契约的完整示例文件**。实施后可作为一个 CSS 文件导入。同一份文件在浅色与深色主题下从 SR 配色派生，通用排版应用到所有 Markdown，WorldStory 用户与 AI 的正文可另行排版。

```css
.sr-markdown {
  line-height: 1.85;
}
.sr-markdown[data-md-role="user"] {
  border-inline-start: .2em solid var(--accent);
  padding-inline-start: .85em;
  color: var(--reading-muted);
}
.sr-markdown[data-md-role="assistant"] {
  font-family: "Noto Serif CJK SC", "Songti SC", "SimSun", serif;
}
blockquote {
  border-inline-start: .25em solid var(--accent);
  background-color: var(--reading-surface);
  padding: .6em 1em;
}
blockquote blockquote { border-inline-start-style: dashed; }
em { text-decoration: underline dotted; text-underline-offset: .18em; }
li[data-md-checked="true"] { color: var(--reading-muted); }
tbody tr:nth-child(even) { background-color: var(--reading-surface); }
td[data-md-align="right"] { font-variant-numeric: tabular-nums; }
[data-md-part="inline-code"] { background-color: var(--reading-surface); }
pre[data-md-language="js"] { border-inline-start: 3px solid var(--accent); }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 40em) {
  .sr-markdown { line-height: 1.7; }
}
```

建议用同样的引用、斜体和行内代码对照世界介绍、开局预览、版本说明与会话。导入示例后，所有入口的引用有相同色线。WorldStory 内用户正文另有侧线，assistant 正文使用示例字体栈；作者直接调用 SR.MessageBody 或 SR.Document 时只应用通用规则。以带组件预览的开局分别验证选卡界面和进入会话后的首条正文。

## 实施范围

标记为计划新增或修改。无需删除文件。

```text
├── pnpm-lock.yaml                                           修改，锁定 CSS 解析依赖
├── packages/sr-sdk/
│   ├── package.json                                         修改，声明选择器和值的解析依赖
│   ├── src/markdown/
│   │   ├── reading-contract.ts                              新增，定义通用点位及 WorldStory 角色选择器
│   │   ├── parser.ts、default.css                           修改，生成可信语义标记与基础排版层
│   │   └── reading-style.ts、reading-style-dom.ts            修改，编译规则、作用域与样式挂载
│   ├── src/world-document/{render.ts,WorldDocumentRenderer.tsx} 修改，清洗、级联、内联与隔离文档
│   ├── src/stage/document.tsx、src/message-content.tsx       修改，统一文档级联，MessageBody 可显式启用角色样式
│   └── test/{document-theme,world-story-roleplay,message-portal}.tsx 修改，文档、消息与插槽回归
├── data/components/sillyrealms/stage-components/WorldStory.tsx 修改，在消息正文启用角色样式
├── apps/server/src/routes/markdown-styles.test.ts            修改，覆盖旧文件与新导入语法
├── docs/sdk/06-rendering.md、docs/design/UI-SPEC.md          修改，发布选择器索引、边界与主题优先级
├── docs/sdk/examples/markdown/叙事阅读.css                    新增，经编译验证的可导入示例
└── AGENTS.md                                                修改，记录所有官方正文接入同一契约
```
