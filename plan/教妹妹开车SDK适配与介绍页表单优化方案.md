# 《教妹妹开车》SDK 适配与介绍页表单优化方案

提案日期 2026-12-17。建议发行版本 1.1.1，沿用世界 ID `sr-world-driving-lesson` 和卡格式 0.8。版本号待实施时核对。配套 [8 项实施任务](./教妹妹开车SDK适配与介绍页表单优化任务.md)。

## 目标与边界

玩家在介绍页能看清可用的语音连接和音色，展开菜单后仍能看到作品风格、完整选项和当前选择。开始练车后，小禾能在玩家沉默时主动续接主线。玩家和插件在其他对话里的发言不能改变驾驶状态。旧会话继续使用原有车况、性格和声音。

本次改动集中在世界卡、内置分发清单与回归测试。保留封面、文案主题、驾驶规则、3D 模拟、语音队列和平台输入框。弹窗仅随共用语音表单更新，独立的性格选择器、宿主公共组件、预设、行动建议插件和制作工程均在范围外。无需修改核心链路、SDK、架构原则或 AGENTS.md。

| 项目 | 判断 | 处理 |
|---|---|---|
| 数据库 | 不涉及 | 沿用现有状态和更新流程，无迁移脚本 |
| 架构 | 不涉及 | 卡内组合公开 Hook，宿主不识别作品逻辑 |
| 接口 | 涉及 | 迁移 SDK 调用方，保持平台公开契约 |
| 依赖 | 不涉及 | 使用已有 React、CSS、浏览器 Popover 与原包资源 |
| 安全 | 涉及 | 保留预览沙箱与权限边界，只用 SDK 查询公开模型信息，选项按纯文本渲染 |
| 兼容策略 | 涉及 | 保留旧存档和原有字幕模式，仅面向当前 SDK，不增加旧接口探测、双写或静默重试 |

## 版本与依据

1. 基线为 [SR 内置 1.1.0](../data/initial/worlds/教妹妹开车-1.1.0.zip)，SHA-256 为 `71efad613ce1b1412f4ad81786ab3b17252f368ab61c6035d0a8b1afa6ebb8e6`。本次核对时，本机原包和解包文件均与它一致。旧包通过 `pnpm world:check`，该命令只验证结构、引用、语法、模块和 ZIP 导入，不会执行接口调用。
2. 同级制作工程 `../blender-workspace/projects/driving-lesson/game/card` 仍有开局 state、`lessonScene` 和 run 查询。其 `game/package.py` 按旧清单写入，无法直接加入新组件。SR 在 `f3d9fdee` 已迁移开局，`b662dcfd` 再拆分推理与模型接口。以后从制作工程发布前要比对这两处差异，防止覆盖已适配的卡。跨工程同步留作独立工作。
3. 以 [SDK 入口](../packages/sr-sdk/src/stage/index.tsx)、[会话契约](../packages/sr-sdk/src/stage-contract.ts)、[推理契约](../packages/sr-sdk/src/agent-contract.ts)、[能力绑定](../packages/sr-sdk/src/stage/capabilities.ts) 和 [会话事件分发](../packages/sr-sdk/src/stage/runtime.ts) 为准。实施前复核实际工作区，保留清单中其他并行修改。

## SDK 适配

| 位置 | 当前问题 | 拟调整与验收依据 |
|---|---|---|
| DrivingStage.tsx 第 19、138、210 行 | 从会话读取已移除的 send，失败会进入“主动回合暂停” | 由 `useSRAgent()` 提供正式调用，使用 `agent.run({threadId:'main', input:prompt}, controls)`。沿用会话预设、模型和原提示，生成一轮可回看的正式历史 |
| DrivingStage.tsx 第 240–268 行 | 共享订阅接收所有对话，其他对话能进入驾驶处理 | 在入缓冲前过滤 `data.threadId !== 'main'`，仅处理主线四类 Run 事件。历史恢复显式 `runs.get(id,{threadId:'main',signal})` |
| VoiceSettings.tsx 第 45–73 行、DrivingStage.tsx 第 293 行 | 旧 `caps.models` 使列表读取失败，已开启语音的存档还可能在挂载场景前抛错 | 两处统一 `useSRModels()`，分别用 list 和 describe。保留 `useSRCapabilities().tts` 与 `reply.result.audio`，SpeechPlayer 无需改动 |

### 主动回合与恢复

~~~mermaid
sequenceDiagram
    participant D as 驾驶舞台
    participant S as 会话状态
    participant A as Agent
    participant E as 会话事件
    D->>S: 等待在途写入并保存当前观察
    S-->>D: 保存结果
    D->>D: 复核场景、计时器、来源轮次与空闲状态
    alt 仍可发起
        D->>A: run 主线与原提示
        A-->>D: onAccepted 记录 runId
        E-->>D: 主线创建、增量与终态
        D->>S: 缺帧或终态按 runId 校准
    else 已切换、写入失败或忙碌
        D->>D: 放弃本次请求，保留手动发言
    end
~~~

- 先占用现有主动请求标记，保存后复核舞台生命周期、当前车况对象、沉默计时器、游戏阶段、设置弹窗和主线轮次。写入期间玩家已发言即放弃旧请求。对同一触发只提交一次，服务端冲突不排队重发。沿用现有暂停提示与手动输入。
- `onAccepted` 只记录受理 ID。字幕、口型、驾驶指令仅消费 `session.events`，不再从调用返回文本或 `onEvent` 追加。事件与受理回调可能乱序，玩家手动回合同样有效。沿用 runId、messageId、offset、快照与修订号去重，过期查询不得覆盖新车况。
- 区分未受理、已受理后断线、明确停止和组件销毁。受理后断线按已知 ID 读历史，主线尚活跃时等待终态。受理未知时用主线最新记录核对，不凭报错重新发言。停止沿用暂停与清理语音行为。卸载时解除订阅、取消所属请求和计时器，旧请求的 finally 不释放新舞台的标记，不主动停止其他轮次。
- 保留 `runtimeConfig.openingId` 的港口和 S 弯映射。已存 `lesson.current` 优先，保留 `base`、`observed`、`runId`、性格和既有快照读写版本，避免恢复时重复执行已消费指令。只在需要时读取对应轮次，不扫描完整历史。

### 语音与保存

- 介绍页无 Session，只使用 `useSRStateAPI()` 读写 `global.voiceDefaults` 及 `useSRModels()` 查询连接。练车弹窗沿用 `session.lesson.tts` 和 `session.xiaohePersonality`。启动时仅在没有会话声音设置时读取全局默认值，已有显式关闭选择也优先。保留已有保存时机，介绍页不发起推理或试听。
- `models.list({task:'text-to-speech',cursor,signal})` 延续分页，单次加载每页只取一次。仅对选中连接执行 `models.describe({modelConfigId,operation:'tts',signal})`。更换连接中止旧请求并清理旧型号专属参数，以请求身份和连接 ID 双重校验迟到结果。保留原有 schema 分支和 `voiceId`、`style`、`referenceAudio` 校验，未声明的参数不提交。打开菜单、移动焦点或输入文字不重复取列表。
- 读取中的配置沿用待定草稿，避免误存。未配置或参数不完整时维持原来允许保存字幕模式的规则，保存前明确显示“当前设置仅显示字幕”，成功提示区分字幕和语音。已失效的原连接保留不可选提示，读取异常提供重试，禁止后台自动写回。保存中锁定本表单并关闭菜单，失败保留草稿。启动恢复的参数校验失败沿用原语音提示与字幕路径，车辆仍可加载。

## 介绍页表单

当前为 React 19 + Vite，卡内使用局部 CSS 和 `light-dark()`。Web 安装了 Tailwind Browser 4，当前表单无 Tailwind 类或第三方组件库。按 [SR 单选规范](../docs/design/UI-SPEC.md#L137) 与 [世界组件边界](../docs/design/world-components.md) 设计。Web 的 SelectField 依赖宿主环境，SDK 未公开它。建议使用卡内 `LessonSelect`，在 `data.ui.components` 注册并按 `./LessonSelect` 默认导入，避免复制宿主的主题管理、删除行为或跨 iframe 取 DOM。以后新增枚举字段仍走同一个渲染分支。

以下为代码审查结果，尚未对实机截图做视觉验收。

| 维度 | 优先级 | 位置 | 依据 | 现状与调整 | 工作量 |
|---|---|---|---|---|---|
| 信息层级 | P1 | VoiceSettings 连接选项 | §2.1 | 名称、服务商、模型挤在同一行。首行突出连接名，次行弱化服务商与不重复的型号 | 小 |
| 布局 | P1 | ReleaseCover 和 DrivingStage 的按钮样式 | §3.6 | 宽泛的 button 规则会影响新触发器。收窄到保存、重试及弹窗底部操作，说明贴近所属字段 | 小 |
| 控件 | P2 | ReleaseCover 的 appearance:auto、VoiceSettings 两处 select | §8.1 | 替换语音配置和全部 schema 枚举的触发器及展开列表，文本参数继续用输入框 | 中 |

**布局与层级**　保留封面和“小禾的默认声音”标题，说明精简为“新会话使用这里的声音。未配置时只显示字幕。”语音连接占整行。未选择时仅显示说明，移除介绍页占位的禁用音色框。选中后按模型实际参数展示，使用默认音色时给出短提示。足够容纳两个字段时并排，窄容器单列，长地址独占一行。以表单容器宽度决定布局。沿用面板圆角 12px、字段圆角 8px、高度至少 44px、组间距 16px，保留单一主按钮“保存为默认声音”，状态文字紧邻按钮，窄屏允许换行。

**触发器与列表**　保留薄荷绿和暖白配色，复用局部 panel、field、ink、sub、edge、accent 变量，弹窗在自己的作用域映射同一组变量。触发器左侧单行显示当前值，长名称省略并提供全名，右侧固定箭头。点击整框打开，标签与行外留白不触发。弹层用主题底色、细描边和轻阴影，当前值有勾选标记，悬停和键盘活动项有独立底色。模型行可换行，普通选项 13px、最小高 34px，触摸场景扩大到 44px。保留“未配置”“请选择”“模型默认”的原有值语义。

**定位与操作**　使用同一 frame 内的 manual Popover，弹窗中的面板保持在 dialog 的 DOM 子树。参考宿主 Select，根据实际可用空间上下展开，宽度至少覆盖触发器、通常不窄于 168px，受可用宽度约束，两侧留 10px，长列表内部滚动。展开期间响应滚动、尺寸变化和焦点离开，关闭后清理监听。验收时特别检查介绍页最下方和弹窗内的裁切，以及外层滚动后的位置。若目标 WebView 缺少能力，记录阻塞并复核支持范围，不自动切回原生菜单。

**键盘与可访问性**　采用单选 combobox 和 listbox、option 语义，通过唯一 ID 关联标签、展开状态、选项、选中值、活动项和提示。方向键、Home/End、文字定位只移动高亮，Enter/Space 确认，Escape 放弃并留在触发器，Tab 顺序离开，外点关闭且不抢焦点。弹窗内第一次 Escape 只收菜单。跳过禁用项，列表变化重新校准活动项，保持高亮可见。普通文本对比度至少 4.5:1，焦点等关键非文字状态至少 3:1。覆盖浅色、深色、鼠标、键盘与触摸。

## 计划文件树与交付

以下标记均为后续实施计划。临时目录由内置 ZIP 单独展开。仓库沿用现有 ZIP 分发方式，附可审查的文本差异和资源哈希清单，不维护第二份运行时源码。

~~~text
resource/world/driving-lesson-1.1.1/             [临时] 工作副本
  world.json                                   [修改] 组件登记、版本、发行日期及说明
  components/
    DrivingStage.tsx                           [修改] 主线调用、恢复、订阅、弹窗样式范围
    VoiceSettings.tsx                          [修改] 模型查询、动态参数和共用选择器
    ReleaseCover.tsx                           [修改] 介绍页层级、布局与保存反馈
    LessonSelect.tsx                           [新增] 受控单选、弹层和键盘行为
  assets/                                      [保留] 全部资源逐文件校验
data/initial/
  worlds/教妹妹开车-1.1.1.zip                    [新增] 候选验证后纳入内置包
  worlds/教妹妹开车-1.1.0.zip                    [移出分发] 旧版由原提交保留，升级测试另留基线
  manifest.json                                [修改] 仅替换目标世界 file
apps/web/tests/
  driving-dialogue.test.mjs                    [修改] 从清单读取候选包，运行两组场景
  driving-dialogue.fixture.tsx                 [修改] 受理、跨对话、停止、恢复及 TTS
  driving-view.fixture.ts                       [修改] 可控推进模拟帧，保留真实驾驶逻辑
  driving-voice.fixture.tsx                    [新增] 介绍页与弹窗的字段、菜单及保存交互
apps/server/src/domains/
  initialize/index.test.ts                     [修改] 新装版本断言与已安装跳过
  sessions/operations/opening-context.test.ts   [复用] 两个开局与重启恢复
~~~

### 打包、升级与恢复

- 此包包含已构建的 `assets/sr-stage-npm.cjs`。按 [打包检查逻辑](../scripts/world-card-checks.mts)，含 npm 导入的目录若已占用生成路径会被拒绝。用标准 ZIP 工具从临时副本重封装 `world.json`、`components/` 和 `assets/`，保持原文件布局，排除临时文件，不覆盖基线。在 ZIP 上运行 `world:check`。逐项验证新增文件、组件图、原资源哈希和许可证，额外在真实 frame 确认依赖可解析、3D 能挂载。
- [初始化流程](../apps/server/src/domains/initialize/index.ts) 会跳过已有候选。新装验证清单安装 1.1.1，旧卡在隔离数据目录通过[原位替换](../apps/server/src/domains/worlds/operations/replace-world.ts)验证，检查全局默认值、开局、性格、车况、历史、缓存刷新及新开的会话。禁止直接编辑 `data/worlds` 或 SQLite。用户工作区的实际导入覆盖、外部发布和部署另行授权。
- 发布前失败则丢弃候选，保留旧包和清单。已分发时按本次变更反向恢复目标清单项、包和测试预期，保护其他改动。已安装副本需单独走受支持的恢复流程，先保存可恢复的工作区副本并在隔离目录验证。还原旧包会重新暴露旧接口问题，不作为新 SDK 下修复成功的依据。

验收以 [任务清单](./教妹妹开车SDK适配与介绍页表单优化任务.md) 的交互、调用次数、状态差异、实机截图和升级结果为准。具体组件内部命名、布局断点和动画时长可自主微调。若需要跨仓库同步、扩大 SDK 导出、改变存档或新增兼容机制，应单独确定范围。
