# Web UI SPEC

## 范围与实现入口

本规范适用于平台管理界面、会话宿主和官方 WorldStory。作者组件可以保留自己的美术风格、字体和布局，不能影响平台外壳。

Web 使用 React、CSS Modules 和 CSS 自定义属性。共享组件负责视觉状态和尺寸，页面负责排列、内容和业务行为。Web 不以作者 iframe 中的 Tailwind 运行时作为组件样式基础。

| 契约 | 入口 |
|---|---|
| 颜色、内置主题、主题校验、外观快照 | [theme.ts](../../apps/web/src/styles/theme.ts) |
| 尺度、响应式尺寸、材质阴影、层级 | [tokens.css](../../apps/web/src/styles/tokens.css) |
| 公共控件样式 | [components.css](../../apps/web/src/styles/components.css) |
| Button / IconButton / UploadButton / ActionLink | [Button.tsx](../../apps/web/src/components/ui/Button.tsx) |
| 加载状态 | [Loading.tsx](../../apps/web/src/components/ui/Loading.tsx) 在内容区居中显示主题色加载指示和本地化状态文字，支持减少动态效果。舞台启动期间覆盖整个舞台区域。 |
| 操作通知 | [NotificationProvider / useNotify](../../apps/web/src/components/ui/Notifications.tsx) |
| 页面标题栏 | [PageHeader.tsx](../../apps/web/src/components/ui/PageHeader.tsx) |
| Field / Input / Textarea / Panel / Badge | [Field.tsx](../../apps/web/src/components/ui/Field.tsx) |
| Select / Switch / Menu / Modal | [ui 目录](../../apps/web/src/components/ui) |
| 会话条目 | [SessionRow.tsx](../../apps/web/src/features/sessions/SessionRow.tsx) |

## Token 使用规则

界面通过 `--canvas`、`--text` 等语义变量取色；主题在 theme.css 中直接声明这些变量，旧配色 JSON 由共享解析器映射到语义变量。页面不得定义自己的浅色／深色色板。CSS mask 的黑白遮罩不属于界面配色。

| 用途 | Token |
|---|---|
| 页面、分组、浮层、悬停、按下 | `canvas`、`surface`、`surface-raised`、`surface-hover`、`surface-active` |
| 主文字、次文字、辅助文字、禁用文字 | `text`、`text-secondary`、`text-muted`、`text-disabled` |
| 分隔线、较强分隔线、控件边界、焦点 | `stroke`、`stroke-strong`、`control-border`、`focus` |
| 主操作 | `action-primary-bg/fg/hover/pressed` |
| 次操作 | `action-secondary-bg/fg/hover/pressed` |
| 选中项 | `selection-bg/fg/border` |
| 错误与危险动作 | `danger`、`danger-bg`、`danger-action-bg/fg` |
| 成功、警告、信息 | `success`、`warning`、`info` 及各自 `-bg` |
| 连接指示灯 | `connection-online`（绿）、`connection-offline`（红），与 canvas 对比度至少 3:1 |
| 玻璃面板、无模糊回退、阴影、模态遮罩 | `glass-bg/border/fallback`、`shadow-color`、`shade` |
| 阅读区域 | `reading-bg/surface/text/muted/border/speech` |
| 用量图表 | `usage-system/summary/history/input/cache-read/cache-write/output/ink` |
| 封面上的文字、渐变与底色 | `media-text/muted/bg/scrim-soft/scrim-mid/scrim-strong` |

封面文字始终配合遮罩；不能直接把普通浅色主题文字用于照片。普通选中态不随 hover 再次加深。错误、选中和成功状态必须同时提供文字、图标或 ARIA 语义。

新增语义 token 必须进入主题类型与解析器。不得在组件内重复颜色常量或创建仅服务某一个页面的主题。

## 尺度与排版

间距尺度：4、8、12、16、20、24、32、40、48、64px，分别使用对应 `--space-*`。1px 边框、图片比例、滚动测量和连续折叠的计算值属于几何约束。

| 项目 | 桌面 | 移动端（≤760px） |
|---|---|---|
| 主页面左右 inset | 24px | 12px |
| 标题栏顶部 | 20px | 8px + safe-area top |
| 标题栏最小高度 | 40px | 40px |
| 主标题字号／行高 | 24／32px | 24／32px |
| 标题栏与内容间隔 | 16px | 12px |
| 标准控件最小高度 | 36px | 36px |
| compact 操作最小高度 | 32px | 32px |
| prominent 操作最小高度 | 44px | 44px |
| 图标按钮触控区 | 32px | 32px |
| 标准按钮内边距 | 上下 4px、左右 12px | 上下 4px、左右 12px |
| 输入内容字号 | 14px | 16px |
| Panel／弹层内容内边距 | 16px | 12px |
| 共享操作组／按钮图文间距 | 8px | 4px |
| 分组间距 | 16px | 12px |
| 标准条目内边距 token | 12px | 8px |

常规控件在移动断点和粗指针设备上保持相同尺寸，不使用 `pointer:coarse` 将整组控件放大。图标按钮统一使用 `--touch-target`（32px）；标准按钮/输入框/选择器使用 `--control-height`（36px），紧凑工具栏使用 `--control-compact-height`（32px）。紧凑按钮保持左右 8px 内边距，图标按钮不叠加文字按钮内边距。操作组间距复用 `--control-gap`；不通过重叠的透明区域扩大命中范围。显式 prominent 操作仍为 44px，底部主导航、会话输入条和安全区按各自布局契约保留。

世界分类在窄屏横向滚动。详情页签横向排列。更多、会话设置及用量等工具栏操作使用共享尺寸。

字段标签与控件间距为 4px，表单字段间距为 12px，普通分组间距为 16px；均消费共享 token。表单网格按内容从顶部排列，不拉伸标签与说明之间的空隙。说明文字不得再与表单 gap 叠加额外段落外边距。带分隔线的分组可在线两侧各保留 12px。设置行在手机上保留标签与控件同排，各行使用一致的标签列与选择器列，选择器宽度不随标签或选项内容变化，最大宽度为 320px。长选择值省略，展开后显示完整选项；语言说明另占跨列的一行。默认配置中的预设标签按类型显示为「叙事预设」「帮答预设」。

界面使用系统无衬线字体栈。主标题字重 600，普通文字 400；分组标题使用 16px，主要控件文字 14px，辅助说明 12px。compact 用于紧凑工具栏，文字 12px，触控区不随字号缩小。故事正文服从独立阅读字号，不套用管理界面字号。

控件与列表项使用 6px 圆角，卡片与面板 8px，浮层 10px。操作菜单与模态框分别使用 shadow-popover 和 shadow-dialog。

## 操作层级

每个当前操作上下文只突出一个主要动作。按钮的视觉等级、危险语义、尺寸相互独立。

| 属性 | 用途 |
|---|---|
| `variant="primary"` | 保存、确认、开始；使用实色背景和配对前景色 |
| `variant="secondary"`（默认） | 导入、编辑、取消等常规操作；带边界 |
| `variant="ghost"` | 工具栏、更多、轻量操作；透明背景 |
| `variant="text"` | 低优先级文字操作 |
| `variant="tab"` | 章节导航页签。悬停和按下时以文字对比反馈，当前项用加粗文字及标签下方的细线标示。键盘焦点环内收，在横向滚动区内完整可见。 |
| `intent="danger"` | 删除等危险语义；确认删除使用 primary + danger |
| `size="compact"` | 开局等紧凑工具栏 |
| `size="standard"`（默认） | 常规表单和页面操作 |
| `size="prominent"` | 需要更大操作区的独立入口 |
| `loading` | 显示忙碌指示，设置 `aria-busy` 并禁止重复触发 |

世界详情开局工具栏的「创建会话」和预设页头的「新建预设」使用 primary。「初始状态」「导入预设」「测试连接」「设为默认」使用 secondary。连接成功后仍可点击重测，文字、勾选图标和 success 配色共同表达结果。模型已是默认时，详情按钮显示「当前默认」并禁用。模型与预设列表通过 Badge 展示默认项。

主题可按 `.sr-button[data-variant="secondary"]` 调整整个等级，也可用 `.sr-button[data-action="…"]` 选择具体操作。开局支持 `view-initial-state`、`create-session`，预设支持 `import-preset`、`create-preset`，模型支持 `test-connection`、`set-default-model`。连接测试进行中使用 `[aria-busy="true"]`，成功使用 `[data-status="success"]`。「当前默认」按钮和「默认」徽标均提供 `[data-status="default"]`。例如：

```css
.sr-button[data-action="test-connection"][data-status="success"] {
  color: var(--success);
  border-color: var(--success);
}
[data-model-list] .sr-badge[data-status="default"] {
  border: 1px solid var(--selection-border);
}
```

使用 `IconButton` 时必须提供 `aria-label`。上传使用 `UploadButton`，不要用带不同尺寸的文件 label 模拟按钮。路由链接保持链接语义；需要操作外观时使用同一 `sr-button` recipe。禁止通过 `.page button` 或页面内的 `button` 后代选择器重定义共享按钮尺寸、颜色和状态。

开局翻页使用 `IconButton inset`：32px 点击区及焦点环保持不变，背景每边内收 4px，形成 24px 视觉色块；hover、active 和 disabled 背景保持同一范围，避免紧贴页码。该表现由共享按钮 recipe 实现。

```tsx
<PageHeader title="模型" actions={
  <Button variant="primary" icon={<Plus size={16}/>} onClick={openCreate}>添加模型</Button>
}/>
<Button variant="primary" intent="danger" loading={deleting} onClick={remove}>确认删除</Button>
```

## 表单、选择与状态

- 单行与多行输入使用 `Input`、`Textarea`。多行输入尊重 `rows` 与内容用途，共享最小高度为 64px；长提示词编辑器保留自己的编辑高度，不把短标签输入框撑成大文本区。`Field` 关联可见 label、说明和错误；错误通知显示在视口右下角，错误说明通过 `aria-describedby` 与控件关联，控件设置 `aria-invalid`。
- Web 弹窗关闭后恢复触发控件焦点：鼠标/触摸关闭不留下键盘焦点环，键盘关闭保留可见提示；后续键盘交互清除指针恢复标记。不用全局取消 outline 或 blur 焦点替代。
- 控件边框使用 `control-border`；只有 focus-visible 显示 2px 焦点环，offset 3px。会话编辑器使用整个输入条的焦点反馈，不给内部编辑区域重复加边框。
- 带字段名的单选下拉使用共享 `SelectField`。字段名通过 aria-labelledby 提供可访问名称；点击或轻触框内当前值、箭头和留白可展开，字段名与行内空白不触发展开。箭头固定在控件内部；弹出列表使用主题颜色与 Popover 顶层，按可用空间向上或向下打开。面板最小宽度 168px，窄视口保留边距。选项字号 13px，最小高度 34px。触发器当前值和所有选项名称均单行显示，超宽时显示省略号，悬停名称可查看全文。右侧淡色勾表示当前值；鼠标打开时仅悬停项有底色，键盘操作时底色跟随导航项。支持清除的字段在有值时于箭头左侧显示带无障碍名称的 × 按钮。清除恢复空选项，焦点回到选择器。
- 预设的每个采样参数使用独立的「自定义」开关。关闭时显示「模型默认」并省略该字段；开启时显示共享 Range 和紧凑数值按钮，显式零是有效值。点击数值可原位精确输入，Enter 或合法值失焦确认，Escape 撤销本次手输。未完成或越界的草稿逐项提示，保存和复制均校验。滑轨显示两端和对称区间的零点，方向键步长 0.01，Home/End 到达端点，手输保留合法精度。模型参数区通过名称旁的信息按钮查看已有说明，采样参数在默认和自定义两种状态下都可查看。深度思考和思考深度共用此交互。宽面板依次排列参数名称、调节区和开关，窄面板将调节区放在标题与开关下方。深度思考开启时显示思考深度选择器。
- Select 支持方向键、Home/End、Enter/Space、文字检索和 Escape；禁用选项不可选，收起后焦点保留在触发器。
- Web 的应用默认和世界默认配置允许选择“未设置”，并保存 null；会话创建仍必须明确选择有效预设和模型。
- 布尔设置使用 `Switch`，提供可读名称和 `aria-checked`。互斥策略保留原生 radio 语义；选中态同时显示选择标记，不能只改变底色。
- Badge 是信息标签，不承担选择或点击行为。成功、警告、危险标签消费各自语义颜色。
- 请求错误通过共享通知显示，支持重试的内容区保留重试按钮。加载使用 `role="status"`，错误通知使用 `role="alert"`。加载、空结果、失败不能使用相同文案。

## 页面与列表

Web 的五个管理入口使用 `PageHeader`。主标题位于固定标题锚点，操作在同一行右侧；辅助描述在下一行。页面不单独修改标题字号和顶部位置。手机上避免为了两个按钮挤压主标题；优先缩短操作文案或使用有名称的图标按钮。

预设与模型使用同一工作区布局：左列表 240px、列间隔 16px；可用容器宽度 ≤744px 时切换为列表／详情单栏。断点针对可用工作区，不能只根据整个浏览器宽度判断。预设与模型列表的选中背景仅在双栏布局标识当前编辑项；单栏列表保持普通背景，默认标记与类型标签独立显示。

模型详情操作依次为测试连接、默认、编辑、删除，四项在移动端保持同一行；标题空间不足时可以移到操作行上方。测试成功在按钮内显示，失败原因通过右下角通知显示，当前默认项显示“当前默认”，编辑和删除可使用带名称的图标按钮。

列表行的主点击区域与右侧独立操作分开。长名称省略并保留完整名称提示。

桌面侧栏与手机抽屉共用世界库、预设、模型入口，设置固定在底部。“会话”仅显示含可见会话的世界，按组内最近更新时间倒序。展开后最多显示五行，其余会话在文件夹内滚动查看。侧栏宽度为 208–360px，实际最大值受可用视口限制。支持拖动、方向键及 Home/End 调整。

桌面和手机上的所有平台错误（包括表单校验、请求、渲染、会话舞台和作者预览错误）与操作确认均使用同一视口右下角通知。每条通知自显示起停留 7 秒。点击或轻触通知可立即关闭该条，键盘聚焦后也可按 Enter 或空格关闭。通知预留安全区，跨页面显示，保持当前焦点。加载状态、字段无效标记和恢复操作保留在对应控件或内容区。

窄屏管理页（≤760px）支持单指跟手拖动抽屉。从距左边缘 24px 到屏幕中线起手右拖打开，在侧栏或遮罩上左拖关闭；两侧各预留 24px 给系统边缘手势。遮罩深浅随拖动进度变化。慢拖松手以抽屉宽度的一半为分界，快速甩动按松手方向吸附，多指或取消手势恢复原状态。会话舞台、隔离作者组件、弹窗、输入控件及横向滚动或拖拽区域保留自身交互。

侧栏收起时，导航按钮与当前页标题同一行，位于标题左侧。手机使用同一按钮打开抽屉。会话详情遵循同一规则；侧栏展开时，收起按钮仅显示在侧栏内。页面内容使用剩余视口高度。预设详情在所有宽度下将预设名称置于左侧，更多菜单与保存按钮在同一行靠右；窄屏将保存状态放在名称下方。通过侧栏的「预设」入口打开列表。模型的单栏详情提供返回列表入口。

世界卡列表封面按卡内 `extensions.cover_mosaic_enabled` 开关显示马赛克。仅封面图层使用 Canvas 缩小采样、关闭放大平滑；颜色取自封面，透明区域使用原卡片底色，名称、标签、数量和渐变独立显示。加载/绘制失败保持底色，不先显示原图。世界配置中使用共享 Switch，保存时保留其他扩展项，普通导出保留开关。

世界配置直接显示叙事预设、帮答预设、模型和封面马赛克控件，不附预填用途说明。设置页语言控件和默认配置分组不附用途说明文字。

设置页在外观区显示「马赛克密度」、共享 Range 和当前整数；范围 8–64、默认 24，表示封面短边的采样格数，越大颗粒越细。不显示示例图片。拖动立即更新共享显示值，结束操作或短防抖后保存；不与默认预设表单的保存按钮绑定。封面 Canvas 的 CSS 尺寸由列表封面容器明确约束，不能由 backing size 反向撑大布局。

世界卡详情与世界库、预设、模型列表共用 PageHeader，导航按钮的位置、标题起点及字号一致。世界名称单行省略并保留全名提示，更多菜单位于标题行右端。标题下方常驻展示封面，封面左缘与正文对齐，右侧显示标签和作者署名。版本号位于作者行最右侧，点击可在版本弹窗中获取或刷新版本列表。介绍之后是角色页签，点头像切换下方作者内容。角色列表的名称单行省略，缺图使用带独立底色和描边的首字占位。开局首行左侧横向列出当前开局的可选角色，超宽时仅列表滚动，右侧依次为「初始状态」和「创建会话」。次行左侧是开局标题，多开局时右侧显示翻页和页码。通过上一开局、下一开局按钮切换，支持首尾循环。翻页保留仍在新开局名单中的选择，否则选中首个候选。

会话顶栏桌面和移动端统一为 48px，文字只占一行：显示会话名称（缺省时使用世界名称），超长省略，完整名称与所属世界通过 title 提示保留，不额外显示第二行世界名。顶栏高度与 `--session-toolbar-height` 使用同一值。

舞台会话设置按会话标题、API 模型、叙事预设、帮答预设、帮答目标、字体大小排列。字体大小使用同一行的标签、共享 Range 滑块和随字号变化的短示例；不显示解释文案、当前像素数或两端范围，保留可访问名称与当前值。

会话连接指示灯由会话 SSE 的连接状态决定：已连接为绿色，未连接（包括连接中）为红色；生成或整理上下文时不改成强调色。状态文字保留，指示灯本身不重复朗读。

平台 Composer 固定挂在舞台 iframe 底部，与作者根共享草稿及按钮登记。输入框上方的工具栏与输入框等宽，最大 600px。左侧胶囊按登记顺序及标签自然宽度单行排列，超出可用宽度时裁切并支持横向滑动。右侧的「回到最新」与胶囊同高，固定在滚动区域之外，按钮中心与下方发送按钮中心纵向对齐。到达底部后箭头隐藏，胶囊可以使用整行。输入框收起时隐藏胶囊，翻看前文时仍可回到最新。

世界卡编排状态面板与阅读器。

会话工具栏在“用量”左侧提供“上下文激活”。两个入口均支持鼠标悬停、触屏点击和键盘激活。悬停时可将鼠标移入面板查看，移出入口及面板后收起。面板锚定入口下方。高度取 560px、80dvh 和下方可用空间中的最小值。世界书和角色默认同时展开，分组按钮显示数量，可独立折叠，长列表各自滚动。世界书条目在标题上方显示 ID，右侧为激活条件。角色列表各屏宽均为两列，名称和 ID 在列内换行。累计用量及用量明细在“用量”面板内展示。用量面板锚定触发按钮并限制在可视窗口内，内容超高时内部滚动。通过触屏或键盘展开后，点击面板外部（包括故事 iframe 区域）收起，该次点击只关闭面板，不透传给底层操作；面板内部点击和滚动保持展开。Escape 收起并恢复触发按钮的键盘焦点；指针关闭恢复焦点时不显示键盘焦点环。官方阅读区使用独立滚动容器。正文和状态栏各自滚动到舞台底边。Composer 居中悬浮，输入框采用半透明模糊背景。操作区周围透明并允许指针穿透。整列内容之后保留实际输入区高度和 24px 阅读余量。状态栏只预留自己的尾距及可能覆盖该列的输入区高度。读者翻看前文时，可用工具栏右端的圆形玻璃按钮回到最新并恢复自动跟随。箭头和输入框在减少透明度模式下使用实色背景。

WorldStory 直接展示 AI 与用户消息的正文。用户消息靠阅读列右侧排列。两类消息的外层均为透明、零内边距，正文背景与边框由阅读样式控制。实际 Markdown 内容的首尾块不额外增加上下外边距。公开思考内容默认收起，接收时标题显示「思考中」，结束后显示「思考完成」。标题右侧箭头在收起时朝右、展开时朝下。展开内容用左侧细线与缩进区分，按内容自适应，最多显示六行。打开正在生成的思考时显示最新一行，向上滚动暂停跟随，回到底部恢复跟随。流式更新只调整思考框内部的滚动位置，并保留用户选择的折叠状态。打开历史思考时从首行阅读。消息之间以留白区分，不重复显示“我／故事”标签，保留可访问名称。

WorldStory 在内部渲染首次读取历史和等待首段输出的提示。完整文案自挂载起占位；按字素每隔 60ms 入场，单字 400ms，从透明、2px 模糊及轻微下移平滑恢复，单次播放。最后一字结束后停顿 200ms，再按 2 秒周期循环：白色柔和高光从左向右扫过 1.2 秒、在文字右侧停顿 0.8 秒；中灰底字始终保留，只对文字笔画应用高光，不在背景绘制光带。同文案重渲染不重启，文案变化重新入场；减少动态效果时直接显示静态文字。终态、错误和内容完整性提示不播放等待动画。

## 弹层、材质与动效

`Modal` 负责标题、关闭按钮、正文滚动与操作区。普通宽度上限 440px，编辑型上限 760px；弹窗按内容决定高度，并受可用视口最大高度限制，手机上的短内容也不强制撑满屏幕。标题使用 18px，标题区与操作区上下内边距为 8px，正文为 16px。长内容在正文区域滚动，操作区允许换行。

弹窗只管理直属说明段落的间距，不覆盖 Field、自定义表单或内容组件内部的段落样式；正文末项不额外保留底部外边距。创建会话的只读摘要使用标签与内容并排的两列，角色头像 32px、行间距 12px，长名称自然换行。

弹窗打开后限制背景交互，Tab 保持在弹窗内；Escape 关闭，关闭后归还触发器焦点。业务保存中可通过 `onBeforeClose` 阻止关闭，不能重新挂载弹窗来更新表单。

操作菜单锚定按钮，使用共享 Menu。指针打开时焦点留在菜单容器，方向键在可用项间移动。居中弹窗以 shade 覆盖整个应用。导航、操作菜单和模态框的层级分别为 20、40、50。

动作反馈使用 `motion-fast` 130ms，布局过渡 270ms，弹层 200ms。共享按钮不通过缩放／位移改变布局。`prefers-reduced-motion` 下取消布局动画与平滑滚动。

## 主题契约与隔离渲染

设置页通过公共下拉框列出基础与个性化主题，按当前语言显示名称，每项右侧从左至右用三个小方块展示页面底色、选中底色和强调色。新工作区提供「暗色」和「亮色」两个内置主题。导入的主题单独保存在可写数据目录中。

[暗色和亮色](../../data/initial/interface-themes/)各自包含 `manifest.json` 与 `theme.css`。在「设置 → 主题」旁的导入按钮选择一个 ZIP，导入成功即应用。每个主题固定一种外观；亮色与暗色各用独立 ID 和 ZIP，在同一个主题列表中分别选择。基础主题优先，其余按可写目录 `styles/themes/` 中的文件名排列。主题 ID 和明暗模式保存在本机，移除主题后回退到同模式的基础主题。历史配色 JSON 仍可读取和导入。

主题和阅读样式下拉框在每个导入项右侧显示删除按钮。主题选项统一预留最右侧的按钮列，色卡逐行对齐，与按钮点击区域间隔 4px。点击名称选择该项，点击垃圾桶直接打开 `ConfirmDeleteDialog`。键盘可用上下键定位选项，右键移至删除按钮，Enter 打开确认。内置项只提供选择操作。取消或删除未启用项时保留当前外观。确认删除当前项后，主题回退到同模式的内置主题，阅读样式回退到默认。

### 主题包

ZIP 中的 `manifest.json` 与 `theme.css` 必填，可选的 `reading.css` 提供配套阅读样式。所有文件均为 UTF-8，放在 ZIP 根目录或以主题 ID 命名的同一层目录。导入时，清单与界面 CSS 安装到 `styles/themes/<id>/`，阅读样式单独安装到 `styles/markdown/theme-<id>.css`。携带阅读样式时，当前客户端同时选中这两项；仅含主题时保留当前阅读样式。之后两项可独立切换、删除。[奶油狂野像素亮色](examples/themes/cream-wild-pixel-light/)和[暗色](examples/themes/cream-wild-pixel-dark/)展示了完整写法。

```json
{
  "id": "cream-wild-pixel-light",
  "name": {
    "zh-CN": "奶油狂野像素 · 亮色",
    "en": "Wild Cream Pixel · Light",
    "ja": "ワイルドクリームピクセル · ライト"
  },
  "version": "1.0.0",
  "author": "SillyRealms"
}
```

这四个字段均为必填。ID 以小写英文字母开头，可含小写字母、数字和连字符，最长 64 个字符。名称三种语言各最多 80 个字符，作者最多 120 个字符。版本使用三个非负整数组成的稳定版本号。SR 按实际主题契约校验兼容性，清单无 `minAppVersion` 字段。

### 颜色与公共组件

在 `theme.css` 中用 `.theme-light` 或 `.theme-dark` 声明这份主题的外观。未声明时固定为亮色。`body` 和 `:root` 可以直接定义变量。一个文件同时出现两种外观选择器时，整个主题会被拒绝。未指定的颜色沿用同模式的基础配色与派生规则。接受公开语义变量的十六进制或数值 RGB/RGBA；普通文字配对至少 4.5:1，焦点和关键边界的指定配对至少 3:1。下表中的名称均为 CSS 类名。

| 位置 | 公开组件选择器 |
| --- | --- |
| 公共操作 | `.sr-button`、`.sr-icon-button`、`.sr-row-button`、`.sr-spinner` |
| 模型 → 配置列表、预设 → 预设列表 | `.sr-workspace-item`，父级分别为 `[data-model-list]` 和 `[data-preset-list]` |
| 世界 → 世界列表、会话 → 会话列表 | `.sr-world-card`、`.sr-session-row` |
| 页面标题与说明 | `.sr-page-header`、`.sr-page-title`、`.sr-page-description` |
| 表单与选择 | `.sr-field`、`.sr-field-caption`、`.sr-field-description`、`.sr-input`、`.sr-textarea`、`.sr-select-trigger`、`.sr-select-panel`、`.sr-select-option`、`.sr-switch`、`.sr-switch-track`、`.sr-switch-thumb`、`.sr-range` |
| 面板、弹窗、菜单与通知 | `.sr-panel`、`.sr-badge`、`.sr-flyout`、`.sr-menu`、`.sr-menu-item`、`.sr-dialog`、`.sr-dialog-header`、`.sr-dialog-footer`、`.sr-dialog-backdrop`、`.sr-toast` |
| 会话 → 输入区 | `.sr-composer`、`.sr-composer-editor`、`.sr-composer-placeholder` |

普通选择器设置组件的共用外观；父级上下文限定生效位置。世界详情内容区、会话详情和设置页分别提供 `[data-world-content]`、`[data-session-detail]` 和 `.settings-page`。操作菜单通过菜单自身的 `.sr-preset-actions`、`.sr-world-actions`、`.sr-node-actions`、`.sr-session-actions` 区分来源，即使挂载到弹层容器也可区分。

```css
.sr-workspace-item {
  border: 2px solid var(--stroke-strong);
  border-radius: 0;
}

[data-model-list] .sr-workspace-item {
  box-shadow: 2px 2px 0 var(--stroke-strong);
}

[data-preset-list] .sr-workspace-item[aria-current="page"] {
  border-inline-start: 6px solid var(--accent);
}
```

- 组件可设置文字、背景和强调色，边框、圆角、阴影、字体族、字重、字距，以及 4px 内的按压平移。在根规则可设置 `--radius-control/item/panel/overlay/sm/md/xs/card`（例如 `--radius-control: 0`），取值为 0 或 0–32px 的整数。
- 选择器支持逗号分组、模式前缀、一个可选上下文及组件状态。例如 `:hover`、`:focus-visible`、`:disabled`、`[data-variant="primary"]`、`[aria-current="page"]`。组件按自身语义暴露状态。可用的颜色和样式语法见[配色契约](../../packages/sr-sdk/src/theme-palette.ts)与[样式解析器](../../packages/sr-sdk/src/theme-style.ts)。
- 所有规则在应用前验证。外部资源、任意 DOM 选择器、布局定位以及 `@import` 等 at-rule 会导致整份导入失败。每份主题的原始和展开样式均有大小上限，组件自行覆盖的文字／背景组合仍需作者检查可读性。
- Host 发送完整颜色快照和当前模式的组件规则。隔离渲染器再次校验，将组件规则限定在平台渲染的输入区、通知等界面。切换主题替换上一份样式，在同一明暗模式间切换也会生效。
- 舞台把阅读 token 映射为公开的 `--sr-story-*`，其中 `reading-border` 对应 `--sr-story-line`。SDK 独立使用时保留自身 fallback。
- 世界介绍、角色及开局组件收到相同外观变量。主题热切换更新样式，不重建组件；作者明确指定的颜色不强制覆盖。静态文档 iframe 保持安全的独立文档渲染。世界详情的封面和页签固定，页签内容区负责纵向滚动。Markdown 预览随正文高度伸缩，展开的世界书条目参与同一区域的滚动。
- 外观消息不携带原始卡片、状态、API 凭据或请求能力；现有 origin、nonce、MessagePort 与 CSP 权限边界保持有效。

## 验收命令与检查范围

```sh
pnpm --filter @sillyrealms/web test:theme
pnpm --filter @sillyrealms/web typecheck
pnpm --filter @sillyrealms/web build
pnpm --filter @sillyrealms/web test:visual
```

浏览器回归连接运行中的 Web，默认 `http://127.0.0.1:5176`；可设置 `WEB_URL` 和 `CHROME_PATH`。需要至少一个现有世界、预设、模型，以及可运行的介绍组件。测试只读取业务数据，不导入、不保存、不开始会话、不调用模型服务商。截图写入临时目录，结果输出具体路径。

浏览器回归覆盖五个主页在 320、375、820、1280px 的布局、外观选择、键盘焦点、窄屏抽屉、世界开局与隔离渲染器同步。移动尺寸仿真与真机验收分别记录。

## Markdown 阅读样式

设置页外观区的“阅读样式”使用 SelectField 和 UploadButton。导入成功后立即选用，操作结果通过 useNotify 显示。管理页文档、版本说明、官方会话正文和作者通过 SDK 展示的文档使用同一份默认排版；阅读样式只覆盖正文。默认样式用黄字标出成对的中英文引号及其间的对白，背景保持透明。深色主题用亮黄色，浅色主题用深金黄色。会话字号沿用会话设置。WorldStory 的正文可按 user 或 assistant 单独设置；开局预览等其他正文共用通用元素规则。用户阅读样式优先于作品的正文排版。公开点位见[阅读样式](../sdk/06-rendering.md#阅读样式)。
