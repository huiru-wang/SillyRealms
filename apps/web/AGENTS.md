# Web

- 本项目仅对接 Server：世界内容库、预设、模型配置、设置、会话运行。世界详情只允许名称、标签、默认配置及封面马赛克开关管理；角色、开局、世界书、状态定义和组件只读。会话详情路由 /sessions/:sessionId 挂载 SessionPage，旧列表地址 /sessions 跳转世界库，只调用 Server 已实现的接口。
- 复用本项目的 components/ui、styles/theme.ts 和 tokens.css，遵守 docs/design/UI-SPEC.md。业务对接不顺带重做视觉系统。平台错误统一由右下角通知展示，包括字段校验和隔离舞台、预览的错误；重试按钮与输入定位保留在原控件。
- 内置的「暗色」和「亮色」使用 data/initial/interface-themes 中的 manifest.json 和 theme.css。每个主题 ID 只有一种固定外观，亮暗版分别打包。设置支持 ZIP 主题和旧 JSON 配色。管理端通过 /api/v1/themes 加载、导入和删除。主题包可选配套 reading.css。成功后在当前客户端选中主题及随包样式，无配套样式时保留现有阅读选择。单独导入 CSS 也立即启用。两者单独管理。导入项在下拉选项行内提供删除按钮，复用 ConfirmDeleteDialog。删除当前项后，主题回退至同模式内置主题，阅读样式回退至默认。舞台再次校验外观，组件规则限定在平台界面。
- 主题通过 Button 的 data-variant 统一设置操作层级。开局、预设和模型操作的公开 data-action 与 data-status 见 UI-SPEC；在宿主和隔离渲染器沿用同一选择器校验。
- 管理控件跨桌面/移动/粗指针保持标准 36px、compact/图标 32px，禁止移动端或 pointer:coarse 统一放大到 44px。页面工具栏、分类与菜单使用共享尺寸 token；移动端页边距/面板留白为 12px，操作间距复用 --control-gap（4px）。显式 prominent、会话输入条、主导航和安全区按原契约保留，完整尺寸表见 UI-SPEC。
- API 使用 /api/v1、驼峰 CRUD 结构、data.item 单项和 items/hasMore/nextCursor 分页。预设文件协议仅用于导入导出，不渗透编辑器状态。
- 列表读取摘要；详情按需加载。分页错误可重试，切换查询时取消过期请求；不使用详情 N+1 或把第一页当完整选择目录。
- 世界状态是历史前的固定系统节点；所有节点编辑器列出所属预设的变量，允许省略和重复引用。保存与复制须保留节点的启停和顺序。两类预设使用 v5，只读 context 行不可点击、聚焦、编辑或拖动。用户新增节点使用 custom。提示词编辑器提供身份、角色记录、世界资源和世界书变量。
- 预设草稿与已保存基线分离，导航保留草稿；保存提交 expectedRevision，冲突时保留草稿并明确提示，重新读取需确认丢弃修改。
- 预设采样项在模型默认与自定义之间切换。滑动步长只影响拖动与键盘操作，精确输入和导入值保持原精度；未完成输入留在草稿，保存与复制均校验。模型适配由 Server 负责。
- 模型密钥只在输入时提交，不读取、存入 localStorage 或模拟连通性；默认值通过 ManagementData 统一同步。设置允许 null，PATCH 只提交变化字段。
- 模型配置列表和详情直接展示服务端保存的 taskTags 英文原值。模型目录读取 Server 的 provider 分组，先选 provider 再选目录中的模型，切 provider 清空模型；不手填目录标识或自行推断模型能力。选中模型以紧凑参数区展示上下文/输出/推理/有效思考档位/协议/输入/缓存，缺失数据明确未提供。保留旧配置目录缺项时的既有值，禁止加载或重试覆盖编辑草稿。
- 不保留初始化向导、setup 入口或依赖默认模型/凭据的准入判断。应用可直接进入管理页；默认数据只由 Server 启动时幂等补齐。
- 开发端口 5176，代理默认 127.0.0.1:3001，可配置 SR_WEB_SERVER_URL。启动和断点调试见[根目录 README](../../README.md)，部署边界见[管理工作区](../../docs/runtime/web-management.md)。
- 本轮只运行函数测试和类型检查，不启动服务，不增加浏览器/链路 mock 验证环境。

- 会话从世界详情的 CreateSessionDialog 创建，从侧栏世界分组打开；世界叙事预设/模型默认显式为空时不从应用设置补值；帮答默认从世界详情预填，null 沿会话契约表示跟随应用默认，创建必须提交 openingId，由服务端原子初始化状态并保存首条消息。两个会话表单在预设标签后显示本机绑定的模型配置名称。会话模型框支持右侧清除并提交 null，后续叙事跟随当前叙事预设。ManagementData 同步目录、会话数量和本次文件清理重试入口。
- 世界管理表单分离基线与草稿，只提交变化字段及 expectedRevision，冲突保留修改。资源走 /api/v1/worlds/:id/resources/，不请求 runtime/web-config。
- 作者预览使用独立 origin（默认 5177）、独立构建 dist-preview 和只读 global bridge；管理页默认 5176。预览无 API 代理，不与管理页同源，不开放模型、消息、会话或写操作。部署约束见管理工作区文档。
- 世界详情的 WorldComponentCache 在固定 DOM 位置按世界介绍/开局/角色身份共用最多 10 个作者 iframe，超限 FIFO 淘汰最早打开者，重访/重试不更新顺序。Tab 切换只隐藏，保留内部状态及开局选择；离开详情统一释放。源码请求归预览池共享，单实例淘汰不能取消其他实例加载；重试刷新源码且只重建本实例。组件声明内容决定失效，名称/标签/默认配置及数组引用变化不重建。隐藏通知仅控制媒体、CSS 动画与高度测量，不宣称暂停任意作者代码；不扩展 SDK 权限或会话缓存。

- 管理列表沿用现有布局，不添加常驻世界搜索表单或会话世界选择器；关联会话保留 worldId 导航上下文。弹窗恢复鼠标焦点时不显示键盘焦点环，键盘导航的焦点提示必须保留。

- 世界详情以本模块的 WorldDetailPage.tsx / WorldDetailPage.module.css 为 UI 基线，完整保留折叠头部、角色条同步、六个图标 Tab、开局导航、弹窗和滚动交互；禁止用新面板布局替换。只适配 V2 顶层领域字段、分页、刷新和管理写入约束。
- 世界状态说明由 worlds/state-description 投影已验证的规则路径与默认结构。WorldState 按非空 scope 分组，仅作用域解释使用 info。字段说明随名称展示，左侧展开入口与同级叶子预留同宽位置。数组仅展示一份元素模板；移动深层详情保留返回位置和展开状态。开局初始值由 StateInspector 独立展示。
- OpeningState 只展示 openingStateRows 验证后的 run 初始值，覆盖按完整根替换，不按 rules 补字段。字段 key/value 保持同排，数组按实际元素分批展示，来源只标根节点；与 WorldState 共用 StateBrowser 的帮助和深层导航，滚动恢复分别使用 data-modal-body / data-world-content，Escape 优先收起帮助。
- 世界入口在头部选择角色，创建确认沿用该角色；提交当前 openingId 和角色，开局名称可作为会话标题。创建后进入会话舞台，消息与正则组件替换统一在独立来源 frame 渲染，不增加开场标记或专用分支。名称标签在更多菜单弹窗编辑，叙事预设、帮答预设、模型默认项与封面马赛克在世界配置 Tab 编辑。马赛克仅替换列表封面图层，复用共享 Switch/Range；密度草稿由 ManagementData 共享并保存，封面采用 Canvas 缩小采样和最近邻放大，文字/渐变不参与像素化。

- 隔离 world-preview 服务/构建同时提供 frame.html 与 world-component.html，管理来源拒绝这两个入口。runtime/config 使用明确的 stage.origin/entryPath/debug，不接受 port 推导。SessionPage 挂载 stage-host/StageHost；后者只管理 iframe、受限 bridge 和外观，不保存业务状态，不因 frame 重载停止生成。

## 会话运行与 Stage SDK

- 舞台只向管理宿主报告语音入口的位置。宿主处理语音按钮上的可信指针、空格和辅助技术激活，管理识别生命周期；短按听写，再按停止，连续按满两秒并正常松开才允许用最终转写提交；frame 按开始时的选区更新草稿，状态条居中置于可见行动建议上方。维持 iframe 和公开 SDK 的权限边界。

- 平台「重新生成」向绑定的会话发空 POST，服务端按受理时的最新 Run 执行。停止仍传当前 runId 和 assistantEntryId。

- 打开会话时，叙事和帮答的失败终态、用户会话命令的拒绝由 Web 宿主通过 useNotify 提示。订阅复用当前 SessionChannel，按执行身份去重，主动取消静默。
- 会话顶栏的「上下文激活」位于用量左侧。首次读取、重连、世界更新及 session.context_activation.updated 均校准专用 GET。此事件仅供平台，Stage 转发时过滤。面板锚定入口，支持鼠标悬停、触屏点击及键盘激活。两组默认展开，可独立折叠和滚动。
- 三种隔离页面通过 frame/isolated-frame-channel 在子文档就绪时主动提供专用端口。宿主先监听再设置 src，只接受符合窗口、来源、用途和 nonce 的首次连接。首个 load 只记录文档加载；导航和重试撤销旧连接。
- 会话舞台和世界组件预览共用 Loading 与首屏就绪检查。首批 SDK 读取、消息替换及首屏资源结算后才通过当前端口报告 mounted。后续刷新沿已展示的 frame 更新。
- 会话 Host 负责端口生命周期、绑定命令代理、原生 SSE 转发及外观。frame 管理草稿、悬浮的平台 Composer 和作者按钮，通过 CSS 长度 `--sr-composer-inset` 提供实时底部遮挡高度。作品将 WorldStory 挂在同一阅读滚动区。阅读区在全部内容之后留出尾距，状态栏独立滚动并保留自己的余量。阅读器和作者组件使用公开 SDK，按执行身份归并临时与持久内容。
- 默认根使用 SDK 的 SR.WorldStory。StageFrame 挂载舞台扩展与平台输入框，WorldStory 管理正文滚动及前后扩展。包限定导入与卡内相对导入保持命名空间隔离，运行权限相同。预览仅开放显式 global 读取。详见 [运行契约](../../docs/runtime/web-runtime.md) 与 [作者 SDK](../../docs/sdk/README.md)。

- 世界、角色和开局的作者展示统一为 presentation（markdown.text / component.component）；角色正文仅为 prompt，介绍缺省不回退角色正文。开局缺省展示可使用公开 content，组件不替代首条会话消息。角色组件弹窗复用同一 FIFO 预览池与源码请求；Modal open=false 保留 portal/iframe DOM，但释放焦点、Escape/Tab 监听及 root inert，隐藏弹窗移除 dialog/aria-modal 并 inert；只有前台预览保持活跃。消息替换 markdown/html 载荷使用 text。

- 角色组件弹窗键盘只沿已认证 preview MessagePort 传展示层 Escape/Tab 边界与首尾焦点，不增加 SDK 或状态权限；普通介绍/开局不启用。宿主校验当前角色弹窗、可见性、iframe 焦点及激活代次，隐藏、失焦和过期实例无权关闭或移动宿主焦点；关闭/淘汰释放监听。

- 世界详情和创建确认弹窗共用开局候选角色解析。按开局 user_character_ids 排序，省略时使用世界可扮演角色。锁定的开局与角色组合失效时提示返回重选。

- Plugin details display manifest descriptions as metadata. Mount ui.setting in an isolated, size-bounded area. The plugin owns its headings, layout and decoration, and may opt into SR CSS classes and theme variables on native elements. Keep host UI components outside its module registry. Plugin settings consume validated initial and live appearance through their bound frame port.
