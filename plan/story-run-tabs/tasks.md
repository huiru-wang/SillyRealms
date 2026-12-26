# 叙事附属区与伴随栏 · 实施及验收任务

历史任务清单，对应[原双位置方案](design.md)。正文末尾现已统一使用 [`story.after`](../../docs/runtime/stage.md#叙事附属区)，以下旧任务不再作为当前验收依据。仅涉及 SillyRealms 平台，测试使用中性、可控的合成插件和世界卡夹具。无需访问相邻仓库、真实模型或线上数据。

## 实施顺序

```mermaid
flowchart LR
  T1["1 契约"] --> T2["2 阅读目标"]
  T1 --> T3["3 标签与实例"]
  T1 --> T4["4 Host 通道和偏好"]
  T3 --> T5["5 附属区"]
  T2 --> T6["6 伴随栏"]
  T3 --> T6
  T4 --> T5
  T4 --> T6
  T5 --> T7["7 管理与定位"]
  T6 --> T7
  T7 --> T8["8 集成、文档与交付"]
```

### T1 · 共享声明与 SDK 接口

- [ ] 在共享位置枚举增加 `story.run.after`、`story.run.aside`，同步补齐所有穷举映射、三语位置名及示意，保证类型检查通过。继续严格校验四个声明字段，不引入新的声明参数。
- [ ] 导出 `StoryRunSlotProps`，为空和有目标分别约束状态。保留其他位置的现有调用方式。
- [ ] 对两个导入入口分别验证新位置、旧位置、重复 ID、未知位置、丢失组件引用和非法字段。同一组件两个不同 ID 的贡献应当通过。

验收时能独立导入中性夹具，原有清单和 `story.after` 行为不变。此阶段尚未连通 UI，不单独发版。

### T2 · 阅读目标

- [ ] 给 `StoryView` 增加可选的阅读 ID 回调，透传至既有阅读滚动控制器。按设计实现跟底、参考线、相邻项、空态、锚点修正与重新校准。保留单写入者。
- [ ] Frame 将阅读 ID、主线最新 ID 和历史状态投影成两个独立目标。确保同 ID 状态变化可传达，目标失效时立即中止展示，历史前插不导致目标漂移。
- [ ] 覆盖超长轮、连续短轮、空挡、顶部加载控件、滚到底仅见附属内容、同帧多次更新与无回调路径。清理观察器及待处理帧。

验收时记录回调序列。滚动同一轮内不重复通知，历史追更不抢读，阅读位置计算不发起额外请求，不破坏旧滚动测试。

### T3 · 标签容器与组件生命周期

- [ ] 将 Frame 现有分组扩展为可传 props 的贡献描述，沿用身份、版本、`Dynamic`、错误边界和单项启停。所有已启用贡献每项仅保留一个稳定实例。
- [ ] 实现共享标签条的横向滚动、单行截断、边界按钮、键盘导航、焦点恢复、主题样式与未选面板隔离。实现显式首选项和临时回退的分离。
- [ ] 构造两个来源同名、单个极长名、20 个标签、空返回和渲染异常。用挂载计数和局部输入值验证选择、隐藏、重新展开、换轮均保留实例。停用必须触发清理。

验收时两处各只有一项可见可交互。横移不会挤宽舞台、滚动正文、切换选择或改变组件启用状态。

### T4 · Host 通道与选择记忆

- [ ] 扩展协议、初始化与双向分发，核对当前协议基线后统一更新 Host、Frame 和测试握手。严格校验消息体、来源、声明版本和所属位置。
- [ ] Host 采用独立本机偏好键，按会话与位置读写。覆盖无存储权限、损坏、超期、重复、超限、临时缺失和跨会话隔离。只在主动选择后保存。
- [ ] 顶部连接状态右侧增加伴随栏按钮。处理连接、可用、收起、展开、模式变化、连续点击、断开和旧实例迟到消息。验证无目标的反馈不会误入包含 `target` 的分支。

验收时两处选择跨刷新、跨宽窄模式保持，开合仅在当前舞台有效。滚动期间桥上不出现 Run、正文或业务数据。

### T5 · 最新轮附属区

- [ ] 将稳定附属区插在 `StoryView.after` 的旧尾部扩展之前，在最新已结束轮次的操作行接入按钮。独立判断附属区与重新生成资格。
- [ ] 覆盖纯助手开场、生成、停止中、停止、完成、删除、重新生成、历史翻阅及无启用项。收起之后下一轮仍保持收起，重新展开后展示当下最新目标。
- [ ] 检查复制、恢复、再生成确认、停止说明、跟底与历史锚点。新位置为空时无占位、无多余按钮。

验收时无论历史页数多少，只有最新已结束的轮次可显示入口，附属区最多一处。旧尾部扩展依然可用。

### T6 · 伴随栏及阅读布局

- [ ] 以中间可用内宽驱动并排和抽屉，测量正文实际边界。复用同一组件树，保证正文、输入区和回到底部按钮对齐，右栏有独立纵向滚动。
- [ ] 接入阅读目标和伴随栏状态回报。处理左右侧栏、Host 会话面板互斥、Esc 优先级、焦点归还和无障碍背景隔离。
- [ ] 在参考阈值两侧反复调整尺寸，测试字体缩放、长内容、输入区增高、已有双侧栏和打开会话面板引起的宽度变化。抽屉打开前校准阅读目标。

验收时布局切换无振荡、实例不重挂、输入区无遮挡。正文滚动改变目标，右栏独立滚动不反向改变目标。

### T7 · 组件管理面板与定位

- [ ] 按最新面板结构核对新分组、来源信息、逐行开关与错误重试。检查三个语言环境和既有各组。保持规则拖动逻辑，位置组无批量启停开关。
- [ ] 增加新容器的定位标记，覆盖可见面板、隐藏标签、横向裁切、容器收起、临时无目标、停用及来源失败。Host 仅高亮匹配的伴随栏入口。
- [ ] 校验定位、取消定位、重试和关闭面板都不重写玩家选择，不改变阅读位置或打开意愿。重试只影响失败实例。

验收时可以从当前组件面板识别目标位置，所有行都关闭时能逐项开启。既有侧栏、输入区和规则定位保持正常。

### T8 · 端到端、文档与发布准备

- [ ] 运行下文矩阵，使用真实双源 Host 与 Frame 记录桌面、窄屏、浅深色和长标签截图。对照挂载次数、阅读回调、正文滚动偏移和通道消息，留存失败前后的诊断。
- [ ] 更新作者契约、舞台运行时、交互和 Web 布局文档。同步项目与 Web 工作约定中受影响的长期规则，避免把一次性任务、阈值或具体插件写进 AGENTS。确认协议版本和实际发行兼容要求。
- [ ] 验证同版部署、旧缓存不匹配、无新声明的老会话、使用新声明后的回退流程。确认回退前已恢复旧平台可读取的来源包，保留全部业务数据。

验收时记录命令结果、未覆盖环境和剩余风险。仅方案阶段不执行构建、发布和业务代码变更。

## 计划文件树

下表按仓库根目录列出计划。`+` 为新增，`~` 为修改，`=` 为核查复用。无删除项。测试文件可按现有职责细分。

```text
packages/contracts/src/
  ~ stage.ts                         增加两个位置
  ~ frame.ts                         会话初始化、控制、反馈和协议版本
packages/sr-sdk/src/
  ~ types.ts                         StoryRunSlotProps
  ~ index.ts                         公共类型导出
  ~ story.tsx                        StoryView 可选阅读回调
  ~ reading-viewport.tsx             连接回调和阅读控制器
  ~ reading-scroll.ts                可见轮计算、合并测量、去重
apps/server/src/
  = platform/plugins/manifest.ts      插件 ui.slots 共享校验
  = world/content/stage-ui.ts         世界卡 data.ui.slots 共享校验
apps/web/src/frame/
  ~ layout.tsx                       编组、稳定挂载、双容器编排
  + run-slots.tsx                    选择、目标和开合上下文
  + run-slot-tabs.tsx                共享标签条及可访问面板
  + run-aside.tsx                    伴随列、抽屉及状态同步
  ~ root.tsx                         控制分发、最新轮 Actions 接线
  ~ turn-actions.tsx                 附属区图标按钮
  ~ sidebars.tsx                     中央工作区与抽屉协调
  ~ composer.tsx                     正文测量和遮挡对齐
  ~ locator.tsx                      新位置及隐藏项定位
  = state.ts                         最新 ID 与 historyWatch
  = controls.ts                      UIControl 订阅
  = extensions.tsx                   Dynamic 传参
  = boundaries.tsx                   贡献隔离、重试和清理
apps/web/src/host/stage/
  ~ StageHost.tsx                    入口、初始化、反馈和焦点
  ~ ComponentPanel.tsx               分组、示意图、翻译键及定位状态
  ~ preferences.ts                   选择偏好读写和清理
  = channel.ts                       核查既有反馈路由及通道隔离
  ~ preferences.test.ts              损坏、过期、隔离与回退
apps/web/src/ui/
  ~ frame.css                        标签、附属区、伴随列和抽屉
  ~ styles/Sessions.module.css       工具栏入口和定位反馈
  ~ i18n/locales/stage.ts             三语位置、空态和操作名称
  ~ i18n/locales/sessions.ts          三语顶部入口
tests/
  ~ session-ui.test.ts               声明、启用项及旧位置兼容
  ~ stage/bridge.spec.ts             握手、协议与非法消息
  ~ stage/reading-scroll.spec.ts     阅读目标、锚点及回底
  ~ stage/stage-layout.spec.ts       并排、抽屉、输入区和断点
  + stage/story-run-tabs.spec.ts     双位置、身份、异步与无障碍
  ~ product/session-components.spec.ts   单项管理和定位
  ~ product/session-panel.spec.ts    顶部状态、面板互斥与选择恢复
docs/
  ~ authoring.md                     声明、props、示例与兼容要求
  ~ runtime/stage.md                 双目标、偏好、生命周期与通道
  ~ product.md                       玩家入口和开合行为
  ~ web-ui.md                        宽窄布局及键盘行为
= AGENTS.md                          核查平台通用约定，原则变化时同步
= apps/web/AGENTS.md                 核查 Host、Frame 与 SDK 边界，变化时同步
```

## 集成验收矩阵

| 场景 | 操作与判定 |
|---|---|
| 两处协作 | 最新 R18，向上阅读 R12，后台完成 R19，再回底。附属区只对应最新，伴随栏依次为 R18、R12、R19。两处选择互不影响 |
| 新旧兼容 | 同时挂载旧尾部、两个新位置和左右栏。旧尾部仍在新附属区之后，旧贡献既不改位置也不自动获得新 props |
| 长历史 | 对 1 轮与 100 轮分别统计挂载。反复翻页、切换、折叠、重新进入宽屏。启用声明数相同则稳定实例数相同，无逐轮重复挂载 |
| 异步乱序 | 连续切换 R5、R6、R7，按相反顺序返回，删除 R7 后再返回旧请求。可见数据始终属于当前有效目标 |
| 标签压力 | 0、1、2、20 项，含三语、同名及超长标题。各尺寸下舞台无横向滚动，最后一项可点击和键盘选择，正文不被横移操作带动 |
| 尺寸压力 | 320、390、820、1280、1600px 视口，以及中间可用宽度 935、936、937px。左右栏、面板、输入框增高后重新测量，正文与伴随栏无重叠 |
| 访问与焦点 | Tab、左右键、Home/End、Enter、空格、Esc、触摸和减少动画。隐藏内容不可聚焦，关闭抽屉可返回 Host，定位不改变选择 |
| 选择与启停 | 选中 B、停用 B、临时回退 A、启用 B 恢复。再次停用 B 后明确选择 A，再启用 B 仍选 A。换语言、刷新、切会话互不污染 |
| 错误与断线 | 单个组件崩溃后换标签并重试，断线时点入口，旧 Frame 回报、坏偏好及伪造来源均不会改变当前会话 |
| 恢复 | 在只含旧来源的会话验证成套回退。含新声明时先恢复旧来源后再回退。重新进入并核对历史和原有组件配置 |

## 实施阶段验证命令

在 SillyRealms 根目录先跑针对性测试，再跑完整门禁。使用构建后的当前 Host 和 Frame，避免旧打包结果造成误判。

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm exec vitest run tests/session-ui.test.ts
pnpm exec vitest run --no-file-parallelism tests/stage/story-run-tabs.spec.ts tests/stage/reading-scroll.spec.ts tests/stage/stage-layout.spec.ts tests/stage/bridge.spec.ts tests/stage/regeneration.spec.ts tests/stage/composition.spec.ts
pnpm exec vitest run --no-file-parallelism tests/product/session-components.spec.ts tests/product/session-panel.spec.ts
pnpm test
pnpm smoke
pnpm test:stage
pnpm test:product
```
