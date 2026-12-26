# 产品行为对照

以下场景使用隔离数据验证。基础检查与端到端测试命令见[仓库首页](../README.md)。

| 准备 | 操作 | 应观察到 | 禁止副作用 | 验证 |
|---|---|---|---|---|
| GitHub 预装与软删除 | 离线首次启动、更新、停用、卸载、重启及手动换源 | 新 ID 安装一次，卸载后预检仅显示候选版本 | 损坏的包独立重试，不覆盖已有安装或恢复已卸载项 | [预装](preinstall.test.ts)、[发行包](release/standalone.test.mjs)、[卸载界面](product/plugin-uninstall.spec.ts) |
| 插件来源与完整 ID | 模拟仓库改名、转移、同名重建、大小写变化及同 ID 跨渠道覆盖 | 仅规范全名小写与清单 ID 一致才可在线安装，独立发行与内置保护按实际来源区分 | 错配不下载整包，旧记录不执行、不迁移，定向更新不换源 | [安装](plugin-install.test.ts)、[启动与存储](../apps/server/src/platform/plugins/store.test.ts)、[管理页面](product/plugin-install.spec.ts) |
| 通用 GitHub Release 与本地 ZIP | 安装、重启、检查缓存、更新及换源 | 只在可升级时显示版本入口，预检复核来源和标签、按提交复用清单，显示下载进度，确认使用同一包 | 无直接上传发布、无自动升级、无陈旧结果回写 | [安装接口](plugin-install.test.ts)、[管理页面](product/plugin-install.spec.ts) |
| 已启用、停用、损坏的第三方插件和同 ID 新旧实例 | 普通卸载、勾选删除数据、重启、跨渠道安装 | 有占用时拒绝删数据，普通卸载保留原任务，缺失组件和规则在会话重载时清理 | 不改历史和预设，旧确认不卸载新安装，检查响应不回写 | [卸载接口](plugin-uninstall.test.ts)、[卸载界面](product/plugin-uninstall.spec.ts)、[旧任务文件](skills.test.ts)、[后台回调](run-completed-hook.test.ts)、[舞台](stage/plugins.spec.ts) |
| 可记录请求的模型和一个有历史的 Thread | 分别 complete 和 execute | 前者只带指定消息，后者可读绑定历史 | 不生成正式记录 | P02–05 |
| 已命中关键词和两轮工具结果，缩小窗口 | 正式执行，续调中断后再读 | 准备一次、保留已提交内容、工具配对，摘要覆盖后可重命中 | 不删除原始历史、不重试 | P02、03、07 |
| 两个预设和两个纯事件插件 | 安装后直接运行，切换变量、上下文与来源白名单 | 新能力默认开启，事件与子能力独立 | 不回写预设，不读取 UI | [执行范围](preset-plugins.test.ts) |
| 原生与发行 ZIP、跨渠道更新 | 升级、重启、用户尝试覆盖、停用与重启 | 来源与展示顺序稳定，设置保留 | 更新失败不改变实例和来源 | [发行](distribution.test.ts)、[来源](plugin-runtime.test.ts) |
| 两个后台回调分别挂起和等待模型 | 继续下一轮，等满 60 秒 | 分别超时，关联请求取消，已提交值保留 | 无迟到通知或写入 | [完成回调](run-completed-hook.test.ts) |
| 两个同名工具，首轮等待模型时替换插件 | 原轮继续，下一轮停用一个来源 | 工具调用与原始来源、模型名逐项对应，后台任务继续使用原实例 | 不按裸名调度，不重放历史 | [工具与快照](preset-plugins.test.ts)、[恢复](release/faults.test.ts) |
| 桌面与窄屏，系统预设和副本 | 编辑明细、设为默认、全局停用后重开 | 系统预设的内置插件与全部子能力只读，副本例外保留 | 不覆盖草稿或重置会话界面 | [预设插件](product/preset-plugins.spec.ts)、[舞台](stage/plugins.spec.ts) |
| 预设中的四种插件选项 | 勾选、查看说明、关闭插件并用键盘恢复默认 | 类型等宽且列对齐，数量及时更新，窄屏可展开查看原名 | 查看说明不改变选项，关闭后仍能查看 | [选项布局与交互](product/preset-plugins.spec.ts) |
| 世界有开局和金币 | 建档再更新金币 | 开局原子创建，读回新值 | 不调用模型，状态更新不改变会话时间 | P05–06 |
| 延迟模型 | 受理后断线，重进，再删档 | 断线后任务继续，删除后写入失败 | 不重建目标 | P03、05、09 |
| 两个同键来源和无 World 实例 | 打开会话，挂载舞台 | 各自参数正确，无世界仍可用 | 通用顶层不出现世界字段 | P05、06、09–12 |
| 同时启用世界组件和外部命令的会话 | 组件与命令触发临时任务，输入草稿，关闭贡献 | 同一来源，保留草稿，仅卸载目标实例 | 临时请求不修改主线历史 | P08、10–12 |

P02 已用脚本模型、内存记录器与编译后的模板 Worker 验证直接请求、临时推理、两批工具续调、动态资料保留、摘要与 Hook、超限及写入失败。真实重启、协议适配、连接断开和业务来源由后续阶段验证。

P03 已用真实 SQLite 验证受理、固定窗口、工具配对、压缩范围、删档、重开、RunData、失败恢复与同一轮用量只累计一次。跨包用例在 agent-threads.test.ts。

P04 验证模型、预设和默认值。空配置时能读开场，新增媒体连接不选中，首次文本配置成为默认。临时代理或密钥故障不重发。改选默认不改已有会话。缺失插件引用可往返，标准定义原 ID 可编辑和恢复。通过回环服务及假凭据检查请求和泄漏，不连接付费供应商。

P04 已验证标准定义编辑和恢复、缺失依赖保留、默认选择、真实 Pi 回环请求、代理与凭据在续调时重新读取、断流和取消。付费协议联通、原生系统密钥与发行包的完整验证留给相应宿主和产品验收。

## P05

session-runtime 覆盖真实会话表、引用索引、局部更新、组件与插件停启、三来源六种选择、无关来源及只读配置。session-lifecycle 验证受理回执、断开观察、临时请求取消、跨会话及跨对话、摘要和工具续调、Hook 次序、结算异常与恢复。测试经公开服务组合入口执行。真实世界、插件宿主、网络和页面分别在 P06 至 P11 联测。

## P06

world-saves、world-library、world-state 使用隔离数据库，分别测建档各步失败、跨批可见分页、同名替换、编辑与导出、下载替身、状态路径及观察者异常。历史包对照见下方 P12。

## P07

world-provider 通过正式存储与调用入口验证跨版本、跨 Thread、跨摘要的同类引用去重。模块单测覆盖关键词、有效页提前结束、结果伪造、空值投影。tests/release/world-provider.test.ts 与 P06 共用只读 ZIP 样本，使用三个标准指令驱动隔离模板和脚本模型，核对正文、工具声明、消息与来源。

## P08

plugin-runtime 用真 ZIP、独立 Worker、QuickJS 和 SQLite 验证发布、动态 UI、单预设、绑定、写入与撤销。data.test 覆盖大行号、分组分页、游标隔离和删后重建。script 测试验证断开与队列清理及 Hook 不暴露操作。输入预测和切换组件的真实交互在舞台测试中复验。

## P09

distribution 通过公开入口验证数据根、退回和再启动。server-flow / faults / media 经回环监听与 Pi、插件、存储和双路 SSE 交互。session-events 按字段构造正反例。api/stream 和 infra/files/staging 验证慢观察者与批量暂存。媒体使用真实协议适配器和本地受控响应。

## P10

运行 pnpm test:stage。bridge 观察 50 次开关、导航和实例失败重试。composer 验证无 World 来源、输入法、模拟语音、拒绝、预算、停止和重进。plugins 走 SDK、命令、媒体、状态、私聊及两类压缩。world 使用发行源验证 WebGL 教学、结算与卸载。[外部命令与完成通知](stage/extension-command.spec.ts)使用单独安装的测试包验证组件卸载、取消请求和重开会话。composition 验证 CSS、跨包素材、自定义位置、惰性挂载、双侧栏与规则，stage-layout 覆盖两种视口和主题。Frame 的 history 与 Host 的 channel 单测补充校验。详见 [页面](../docs/runtime/stage.md)。

[逐轮伴随栏](stage/story-run-aside.spec.ts)覆盖双栏居中与自适应宽度、正文吸附范围、相邻轮同时激活、短轮滚动、延迟挂载与回收、两个容器的默认开合与会话记忆、输入框对齐和双来源组件。[叙事附属区](stage/story-after.spec.ts)验证最新轮上下文与独立标签。组件定位与宽度提示见[组件管理](product/session-components.spec.ts)。

[阅读滚动](stage/reading-scroll.spec.ts)在真实浏览器中逐帧检查流式跟随、滚轮、触摸惯性、分页、视口变化和会话恢复。构建后运行 `SR_SCROLL_TRACE=/tmp/sr-scroll pnpm exec vitest run tests/stage/reading-scroll.spec.ts` 可追加长文场景并导出 `scroll.json`。每帧包含时间、位置、底部、程序写入次数、内容高度读取次数和自由阅读状态。[流式正文](stage/streaming-text.spec.ts)同时核对选区、后置链接引用、正文清理与重载后排版。

## P11

pnpm test:product 使用正式 Host 和 Frame 构建，验证开局未配置模型、管理端设置、实际表单和依赖、冲突保留、工具声明、局部选择、凭据和停用。pnpm test:native 使用 Android Node 入口与 Electron，按临时数据根检查授权、两个端口与退出。Android 的 RuntimeSmokeTest、RuntimeRecoveryTest、WindowContentTest 覆盖系统凭据、拒绝录音、取消文件选择、进程单独终止、返回、横竖屏和 IME 布局。测试设备应为专用的全新安装，初始未授予麦克风权限。

## P12 独立交付验收

| 复现文件 | 实际核对 |
|---|---|
| product/licensing.spec.ts、../tools/release/licensing.test.mjs | 三语言和宽窄屏按需呈现许可全文，覆盖发行项缺失、受限与版本变更 |
| release/standalone.test.mjs | 端口占用、双来源、流订阅、强制退出与重开，原存档一次开局 |
| release/removal.test.mjs | 按四组入口实际发射 TypeScript 产物，检查禁用模块与测试装配缺席 |
| release/session.test.ts、release/observers.test.ts | 从创建到选择更改和重进，按来源记录 readUI 调用，验证 run、execute、complete 均无 UI，显式复用旧 ID 时检查占用 |
| release/world-provider.test.ts、release/content.test.ts | 真实两卡的装配、工具顺序、原文、重放与独立状态。默认只读取本工程发行物 |
| release/extensions.test.ts、stage/release.spec.ts、stage/live-state.spec.ts | 公开包的工具、记忆、联系人、独立分析、插件预设与舞台重进 |
| release/restore.test.ts、fixtures/columns.json | 关闭后复制并在新根重开，核对所有表列、生成列、上下文、来源、配置、凭据与无重发 |
| release/faults.test.ts | 外部效果已有但结果未写、SQLite 受理阶段磁盘满，恢复后新任务独立执行 |
| release/load.test.ts | 三组固定有效窗口，带索引计划和可选 SQLite 虚拟机重放 |

使用本版发行包小饭馆-SR-1.2.0.zip 和教妹妹开车-1.2.0.zip。默认读取 distribution/dist/worlds，也可指定独立的 SR_TEST_WORLDS。运行 `pnpm exec vitest run --no-file-parallelism tests/baseline/worlds.test.ts tests/release/world-provider.test.ts`。常规构建和测试不要求这个目录。见[验证矩阵](../docs/release/matrix.md)和[未测项](../docs/release/limitations.md)。
