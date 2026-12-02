# 统一 Markdown 渲染与阅读样式

本文是待实施的设计。目标是让 SR 提供的 Markdown 视图使用同一套语法、默认排版和玩家选定的阅读样式，覆盖新旧消息与流式输出。

## 当前入口与改动

| 入口 | 现状 | 目标 |
| --- | --- | --- |
| WorldStory、作者调用的 SR.MessageBody | 消息适配器复用 renderWorldDocument，但在解析前插入对白和心声标记，解析后再修改 DOM | 保留消息适配器；删除两端装饰。中英文引号按原文显示，行首引用按 Markdown 处理 |
| 世界、角色、开局详情及世界书 | 使用 WorldDocumentRenderer，独立 srcdoc 内维护一份排版 | 复用公共正文根、默认 CSS 与当前阅读样式，同时保留包内图片解析、无脚本文档、自动高度 |
| 舞台和作者预览中的 SR.Document | 已共用文档解析，在作者组件中直接输出 HTML | 套用同一个正文根，接收当前阅读样式 |
| 世界版本说明 | WorldPublication 本地调用 marked、DOMPurify，另有局部排版 | 接入公共渲染入口，保留版本说明原先的标签和链接限制 |

统一的对象是 SR 渲染的 Markdown。作者自行编写的 JSX、VN 播放器、编辑器输入态、公开思考折叠框和平台控件有各自的呈现语义。作者使用 SR.Document 或 SR.MessageBody 即获得统一排版，无须重新打包世界卡。

## 渲染契约

1. 以 SDK 的 world-document/render.ts 为事实来源，共享一个 Marked 配置及解析／分词入口。沿用 GFM 和现有软换行策略。消息范围分析也使用相同的 lexer 配置，避免流式、历史和规则匹配对同一段文字各有解释。
2. 保留 document、message 的清理策略，新增受限的 releaseNotes 策略。版本说明沿用当前标签、属性及 publicationLink 的链接协议限制。复用解析器后不得额外允许嵌入、图片或作者样式。完整 HTML 文档、包内图片、任务标记本地化继续走原有契约。
3. 移除 roleplayMarkers、applyRoleplayMarkers 及专用对白／心声 CSS。保留输入协议的转义还原、用户指令区域、消息规则匹配和组件插槽、流式 DOM 更新。玩家以前发出的对白仍显示原引号，以 > 序列化的心声使用标准引用块。消息库、导出和模型上下文继续使用原文。
4. 为正文提供稳定的 .sr-markdown 根和标准 HTML 标签。默认排版独立成 packages/sr-sdk/src/markdown/default.css。覆盖段落、六级标题、em、strong、del、引用与嵌套引用、列表与任务项、代码、表格、图片、链接、分隔线、首尾间距。原 message-body.css 只保留消息专属布局和状态。基础配色使用现有主题阅读色，正文响应已有会话字号。
5. 上轮截图的「脸上。*他醒了？*她……」按现有 CommonMark 强调边界会露星号。移除心声标记能修复嵌套引用，会话文字的这条语法边界仍然存在。本版按标准解析，列入对照验收。如果产品决定兼容这种中文写法，应作为全局语法扩展单独验收，所有入口一致，覆盖代码、转义和字面星号。

## 文件、选择与导入

运行时使用服务器实际 dataRoot。源码默认路径如下，Linux 挂载、桌面和 Android 分别映射到它们现有的可写应用数据根。

    data/
    └── themes/
        └── markdown/
            └── 夜读.css                 用户导入的文件示例

内置 default.css 随 SDK/Web 分发，是默认样式的唯一源文件。设置列表固定带有“默认样式”；目录为空、首次安装及升级均可直接使用。用户文件保存在上述目录，保留可读名称，备份或迁移数据根时可以一起复制。内置界面配色 JSON 继续由现有主题系统管理。

建议采用与界面主题一致的偏好归属。同一数据根共享样式文件，选中的样式 ID 保存在当前客户端的本机外观设置中。浏览器同源标签页同步；同一服务器上的另一台设备可独立选择。若产品要所有客户端强制同步，应改为工作区设置；当前 app_settings 是工作区单例，不能用它区分多个玩家。本方案无需数据库迁移或给会话新增字段。

| 宿主管理接口 | 用途 |
| --- | --- |
| GET /api/v1/markdown-styles | 列出可用的用户项，返回 id、显示名和内容版本。默认项由客户端固定提供 |
| POST /api/v1/markdown-styles/import | 复用现有文件上传能力，接收一个 UTF-8 CSS，验证后落盘，返回对应项。建议初始上限 256 KiB |
| GET /api/v1/markdown-styles/:id | 按列表 ID 返回经验证、可应用的样式表示及版本。宿主缓存并分发，不公开文件目录 |

目录是用户样式的来源，无需再维护样式表数据库或索引文件。ID 从规范化的文件基名确定，保留内置 default ID。限制为固定目录内普通 .css 文件，处理 Unicode、大小写冲突、保留名、分隔符、临时文件与符号链接。同名同内容导入复用已有项，同名不同内容提示改名。写入使用同目录临时文件加原子无覆盖发布，失败清理，列表不会看到半写文件。读取时同样检查和验证，以支持把文件直接放入目录后重新打开设置或刷新。文件缺失或失效回退默认；网络暂时不可用时用默认样式展示，本机保留原选择供重试。手工放入的异常文件应在设置中给出文件名及原因，其他条目仍可用。

## CSS 作者契约与隔离

- 用户编写普通 CSS，例如 p、blockquote、blockquote > p、em、pre code、table 或 .sr-markdown。引用主题提供的阅读色变量，CSS 即可随界面明暗变化。支持常用的文字、字体、段距、缩进、边线、背景色、列表及表格属性，以及受支持的屏宽／明暗条件。默认样式提供基础排版，用户规则随后覆盖。会话字号作为阅读根的基准，用户可用 em/rem 或百分比组织层级。
- 导入和读取使用同一套 DOM 无关的 CSS 语法树校验及序列化，服务端和外观消息接收端共享契约。以正文根限定选择器，支持后代、子元素与常用排版伪类；显式拒绝逃出正文的选择器、外部资源加载、远程导入和能覆盖平台交互层的定位等声明。样式使用经校验的属性和值，并限定变量用途。首版对超出支持范围的规则给出具体位置和原因，避免导入成功后部分规则悄悄失效。沿用 Typora、Obsidian 的 CSS 文件工作方式；其专用 DOM 选择器和应用主题包需要适配 SR 的公开正文结构。
- 样式不得选中消息操作区、输入框、管理页导航或插槽内作者组件。选择器限定同时处理后代、组合选择器及插槽子树，验收需实际比对控件计算样式。内嵌作者文档继续按各入口原有策略清理及隔离。用户样式覆盖同级默认排版；作者明确写入的行内声明继续遵循 CSS 层叠优先级。
- 舞台和作者预览无须访问管理 API。宿主取得有效样式，通过现有校验过的 MessagePort 分发受限样式快照，初次握手同步，后续只在有效样式变动时推送。默认模式可发空覆盖。大样式不随字号、语言或普通颜色更新重复发送。收到新样式时验证版本、大小、内容并更新一个固定样式节点。主页面与隔离文档也各持有一个节点；静态文档通过已存在的父端文档引用写入节点的 textContent。避免把用户 CSS 直接拼进 srcdoc HTML。世界预览池、消息插槽、滚动位置和会话连接在换样式时保留。
- 使用宿主当前明暗模式与阅读颜色。若支持 prefers-color-scheme 条件，按 SR 生效模式解析或映射，保证手动选择深色而系统为浅色时表现一致。并发切换只应用最后一次选择，读取失败时显示可恢复的反馈。

## 设置交互

“设置 → 外观”在界面主题下增加“阅读样式”下拉框与“导入 CSS”按钮。复用 SelectField、UploadButton、useNotify 和现有多语言文案机制。始终可选“默认样式”；成功导入后自动选用，立即刷新所有已挂载的官方 Markdown 视图。取消文件选择保持原样，失败保留先前有效选择并说明原因。刷新后恢复有效选择。移动 Web、桌面及 Android 共用同一交互与文件选择链路。

## 计划变更文件目录

括号注明计划动作及用途。运行时目录由应用创建；以下列出的源码与文档在实施阶段变更。

    .
    ├── data/themes/markdown/                         （运行时新增）用户 CSS
    ├── packages/sr-sdk/
    │   ├── package.json                              （修改）共享渲染及样式契约导出、直接解析依赖
    │   ├── src/markdown/
    │   │   ├── default.css                           （新增）默认阅读排版
    │   │   └── reading-style.ts                      （新增）作用域、CSS 校验与样式快照契约
    │   ├── src/world-document/
    │   │   ├── render.ts                             （修改）共用解析、分词及各场景清理
    │   │   └── WorldDocumentRenderer.tsx             （修改）管理页内联与隔离文档样式
    │   ├── src/stage/document.tsx                    （修改）舞台及作者预览的统一正文根
    │   ├── src/message-content.tsx、message-ranges.ts （修改）清理装饰链，保留协议、规则与插槽
    │   ├── src/world-story-roleplay.ts               （删除）原文标记插入及对白／心声装饰
    │   ├── src/message-body.css                      （修改）仅保留消息专属样式
    │   └── test/                                     （修改／新增）公共语义、正文、样式隔离和 iframe 回归
    ├── data/components/sillyrealms/stage-components/WorldStory.tsx （修改）清理对白专用颜色
    ├── apps/server/src/
    │   ├── modules/markdown-styles/service.ts         （新增）目录、枚举、校验、原子导入与读取
    │   ├── routes/markdown-styles.ts 及对应测试        （新增）宿主管理 API 与权限、文件异常测试
    │   └── app.ts、services.ts                       （修改）按实际数据根组装和挂载
    ├── apps/web/src/
    │   ├── styles/reading-style.ts                   （新增）本机选择、缓存、切换订阅
    │   ├── features/settings/SettingsPage.tsx        （修改）选择与导入交互
    │   ├── i18n/locales/settings.ts                  （修改）中英日文案与导入反馈
    │   ├── features/worlds/WorldPublication.tsx、WorldPublication.module.css （修改）版本说明走公共入口
    │   ├── features/worlds/WorldComponentView.tsx、stage-host/StageHost.tsx （修改）宿主分发
    │   └── stage-frame-protocol.ts、frame.tsx、world-component-frame.tsx    （修改）校验、挂载、热更新
    ├── pnpm-lock.yaml                                （修改）记录 CSS 解析器直接依赖
    ├── docs/design/UI-SPEC.md、docs/sdk/06-rendering.md （修改）排版及用户 CSS 的公开契约
    ├── docs/runtime/web-management.md、web-runtime.md、server-http.md （修改）入口、数据位置与接口
    └── AGENTS.md                                      （修改）全局 Markdown 和阅读样式职责

实施与验收顺序见同目录《统一Markdown渲染与阅读样式实施任务》。
