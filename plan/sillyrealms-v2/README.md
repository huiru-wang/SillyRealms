# SillyRealms V2 · Web 与 Agent Server 重构方案

**M1–M3 已在本地实现并验证。** [启动 V2](../../v2/README.md) · [运行文档](../../v2/docs/README.md) · [验证记录](../../v2/docs/acceptance.md)

后续 M4–M6 仍处于方案阶段。 在同一 Git 仓库的独立 `v2/` 工程内，从零建设可单独运行的 Agent Server，再接入 Web、World、Stage、SDK 和插件。V1 继续使用原有目录、命令和数据。只以它的产品能力和用户流程为参考，不引用旧业务源码、复刻调用链或建立兼容层。

**从这里开始**　[00 详细方案](00-workspace.md) · [00 实施清单](00-tasks.md) · [01 Agent Runtime 详细设计](01-foundation.md)

本期只交付 Web 与 Server。桌面端和 Android 不列入目录、依赖、验证条件或替换工作。范围外旧应用与数据须保留可恢复路径。方案不授权创建工程、安装依赖、调用付费模型、执行迁移、部署或清理 V1。

## 实施批次

| 批次 | 阶段 | 交付状态 |
| --- | --- | --- |
| M1 | 00–02 | 通用运行时、独立工程与持久化已落地 |
| M2 | 03–06 | 上下文、工具、生命周期与独立服务已落地 |
| M3 | 07–08 | 浏览器对话、配置管理和运行诊断已落地 |
| M4 | 09–10 | 待实施，World 与单 Stage |
| M5 | 11–12 | 待实施，SDK、插件和完整 SR 功能 |
| M6 | 13 | 待实施，验收与切换演练。正式替换另行决定 |

阶段方案保留设计时的接口示例、阶段性命令和验收目标。当前实现、差异和未验证范围以 V2 工程内文档为准。

## 交付判断

SR 的产品目标是让用户能进入一个持续变化的世界，让作者用内容、资料、规则和界面表达玩法，让插件作者能在不修改执行循环的前提下贡献能力。参阅[产品路径与系统关系](../../docs/README.md)。以下四条检验贯穿所有阶段。

| 检验 | 交付证据 | 失败判据 |
| --- | --- | --- |
| 去掉全部 SR 业务 | 01 的菜单问答、06 的行程助手，在独立目录仍能定义、执行、调用工具、恢复、取消、核账 | 需要模拟 World、空插件或客户端才能启动 |
| 从空库开始 | 08 在浏览器建立 Model Config 和 Agent，09 创建《小饭馆》，10 从开局开始行动，12 切换 VN 并验证状态 | 依赖预置用户库、手改数据库或旧服务 |
| 延续与纠错 | 一次购买后刷新、回退、换分支、切换私聊、关闭并重开。每个动作可定位来源和消耗 | 出现半轮、重复扣账、旧结果覆盖新分支或离线启动推理 |
| 无世界卡的插件 | 测试插件独立使用 Thread，并行挂载同一个 Stage 试跑其他版本 | 必须伪造 Session、创建第二个 Stage 或把工作区字段放进 Runtime |

### 已确认目标、实施建议与待决项

- **已确认**　独立工程，通用 Agent 优先，单入口推理，Pi 原生消息，五张核心表，按 Run 提交，世界卡属于核心业务，单 Stage，插件可独立使用。先不设计权限和授权体系。本地验证不等于可以公开部署。
- **建议基线**　单写入进程、工具串行、明确退出时取消当前绑定、状态依赖未完成时阻止依赖它的下一轮。具体数值用各阶段固定夹具验证，不把示例金额、数量和文案当作产品限制。
- **进入相关阶段前要解决**　09 的作品分发与跨会话状态范围、11 的第三方代码执行边界、13 的存量能力取舍。各阶段列出验证路径，未确认的高影响选择不得悄悄当作实现前提。
- **共同证据**　记录环境与提交号、可重放输入、预期和实际结果、负例、残余风险。每阶段保留可执行的前阶段回归用例。演示、协议模拟、真实供应商调用和生产切换分别记录。未联调的项目明确标注。计划文件中的方框仅在实际交付后勾选。

## 一、路线与阶段入口

00–13 共 14 个阶段，每阶段一个方案和一份任务清单。每份方案覆盖输入、执行、故障与可观察结果。未确认的业务行为和依赖单独标明。任务清单描述实施次序，不能据此认定功能已经上线。阶段命令从仓库的 `v2/` 执行。

| 方案 | 自该阶段可验证的能力 | pnpm 命令 | 任务 |
| --- | --- | --- | --- |
| [00 独立 V2 工程与构建验证](00-workspace.md) | 独立安装、构建、调试与仓库外验证 | `build`、`start`、`debug` | [清单](00-tasks.md) |
| [01 Agent Native 核心架构与完整内存运行时](01-foundation.md) | 真实 Pi 循环、工具续调、取消与用量 | `demo:memory` | [清单](01-tasks.md) |
| [02 SQLite 持久化、完整历史与 Run 字段](02-runtime.md) | 重启后继续对话、整轮分页与分支 | `demo:storage` | [清单](02-tasks.md) |
| [03 Context、Prompt 与一次 EJS 渲染](03-context.md) | 多来源渲染、历史显式读取与快照 | `dev:agent` | [清单](03-tasks.md) |
| [04 工具、续调与上下文预算](04-tools.md) | 工具、限额与整轮压缩 | `dev:agent` | [清单](04-tasks.md) |
| [05 生命周期、事件与整轮用量](05-lifecycle.md) | 事件、故障恢复、取消竞态与核账 | `dev:agent` | [清单](05-tasks.md) |
| [06 Agent Server、Protocol 与独立验收](06-standalone.md) | 真实 HTTP、SSE、无业务隔离构建 | `dev:server` | [清单](06-tasks.md) |
| [07 Web、最小 Host 与通用对话](07-web-host.md) | 浏览器直接运行通用 Agent | `dev` | [清单](07-tasks.md) |
| [08 Agent 管理与调试](08-agent-console.md) | 创建定义、配置模型、检查运行详情 | `dev` | [清单](08-tasks.md) |
| [09 World 核心业务与 Session](09-world.md) | 建卡、开局、多 Thread 与实际对话 | `dev` | [清单](09-tasks.md) |
| [10 单 Stage 与会话运行界面](10-stage.md) | 原生对话、资源、状态和切换 | `dev` | [清单](10-tasks.md) |
| [11 SDK 与插件体系](11-sdk-plugins.md) | 真实 SDK、贡献装配和测试插件 | `dev` | [清单](11-tasks.md) |
| [12 SR 完整业务与端到端验收](12-sr-agents.md) | 叙事、状态、建议、私聊、记忆、VN、卡内 UI | `dev`、`test:e2e` | [清单](12-tasks.md) |
| [13 Web 与 Server 验收、替换及回退](13-cutover.md) | 正式产物、范围对照、切换与回退演练 | `build`、`start` | [清单](13-tasks.md) |

```mermaid
flowchart LR
  A[00 工程隔离] --> B[01–06 独立 Agent Platform]
  B --> C[07–08 Web 通用 Agent]
  C --> D[09–10 世界卡与单 Stage]
  D --> E[11–12 SDK、插件和 SR 业务]
  E --> F[13 Web 与 Server 替换演练]
  V[V1 正常运行] -.用户流程对照.-> F
```

**每阶段必须留下可复验的结果。** 00 验证启动和调试，01–05 可用本地流与真实 Pi 执行，06 确认没有 World、Web、SDK 和插件仍能运行通用 Agent。07 开始真实浏览器验收。每个后续里程碑都复验独立 Agent。13 先核准范围和回退条件，再决定是否切换。新产品可以独立运行时仍保留 V1，切换与旧源码清理分开评审。

## 二、工程布局和命令

```text
仓库根/
├── apps/、packages/、docs/、pnpm-workspace.yaml …    保留 V1
├── plan/sillyrealms-v2/                             本套方案与任务
└── v2/                                              独立 pnpm workspace
    ├── apps/agent-server/                           00 创建，01 接入 Pi
    ├── packages/protocol/                           06 公开协议
    ├── apps/web/                                    07 应用、Host 和通用对话，10 增加 Stage
    ├── packages/sdk/                                11 提取已验证的客户端能力
    ├── plugins/                                     12 官方插件
    ├── scripts/、tests/                             按实际需要增加启动和跨包验证
    ├── docs/、AGENTS.md、README.md                  独立工程文档
    └── package.json、pnpm-workspace.yaml、pnpm-lock.yaml、tsconfig.base.json
```

不预建空包。`@sr/agent-server` 不依赖 Web 或 SDK。`@sr/protocol` 提供公开 HTTP 和 SSE 契约，不引用 Pi 内部状态或 Server 实现。Web Host 负责调用与订阅，Stage 复用通用对话组件。SDK 从验证过的 Host 能力中提取，不复制网络层。

| 启动位置 | 行为 |
| --- | --- |
| 仓库根 | 现有 V1 命令保持原状，V2 无需 V1 在线 |
| `cd v2` 后 | 使用自己的工具链和锁文件。从 00 起提供 typecheck、test、build、start、dev、debug |
| 01–05 | dev 与 debug 先运行内存示例，03 起默认使用交互示例。保留按阶段增加的独立演示命令 |
| 06 | dev 与 debug 切换到独立 Server。dev:server 可单独启动，建议本地端口 5321 |
| 07–08 | dev 启动 Web 和通用 Server，建议 Web 端口 5273。支持 dev:web、dev:server、test:e2e |
| 09–12 | dev 启动 Web 和产品 Server，debug 调试实际服务，dev:server 保留独立模式。build、start 从正式产物验证整条链路 |

阶段文件树默认相对 `v2/apps/agent-server/`，以 `/` 开头的**文件路径**相对 `v2/`，00 和明确写出仓库根的路径除外。HTTP 路径不适用这一约定。阶段文件树列出预期新增、修改、删除，仓库根的 V1 文件在替换前不参与 V2 工程变更。

## 三、原 Agent Server 方案如何保留

| 原阶段 | 新位置 |
| --- | --- |
| 01–06 运行时、存储、Context、工具、生命周期、独立服务 | 01–06 维持顺序，工程初始化移到 00，06 增加 protocol |
| 07 World | [09 World 与 Session](09-world.md)，加入 Web 创建与管理 |
| 08 插件与副作用 | [11 SDK 与插件](11-sdk-plugins.md) 保存贡献规则，[12 SR 业务](12-sr-agents.md) 保存辅助任务、幂等和状态处理 |
| 09 Host 与单 Stage | [07 最小 Host](07-web-host.md)、[10 单 Stage](10-stage.md)、[11 SDK](11-sdk-plugins.md) 和 [12 端到端演练](12-sr-agents.md)，保留模拟器并增加真实界面 |

## Pi 1.5.0 与 Server 的边界

| 先读 | 结论 |
| --- | --- |
| [01 原生协议与内存执行](01-foundation.md) | 直接使用 Pi AI 的消息、Usage 和 Pi Agent Core 的执行循环。一次 Server Run 可跨多个 Pi Turn。Run 和 Thread 由 Server 定义 |
| [02 持久化与完整历史](02-runtime.md) | 参考 Pi Coding Agent 的 Entry 设计。Server 以 Run 为分支、提交和分页单位，Entry 只在 Run 内排序。历史、模型上下文和累计用量分别查询 |
| [03 上下文](03-context.md) · [04 工具与预算](04-tools.md) | 按来源区分系统指令和动态工具声明。模板按次生成，历史按节点加载，压缩只影响模型视图 |
| [05 计量与恢复](05-lifecycle.md) · [06 独立验收](06-standalone.md) | 保留消息原生用量，按归属汇总到 `Run.usage: Usage \| null`。包含本轮工具自身的独立用量，独立子 Run 只结算一次。回退不冲销已发生的消耗 |

核心表只有 `agent_definitions`、`model_configs`、`threads`、`runs`、`entries`。生成参数集中在 `ModelConfig.config`。业务跟随数据写入 `Run.data`。工具调用和工具结果保留在 Pi 消息中，无独立 ModelRequest、Turn、ToolCall、Usage 或 RunData 表。05 为事件回放增加事件存储，09 起增加业务存储。首版不保存每次出网的完整请求报文。

## 先看一次使用

用户从《小饭馆》进入，选择 User、Agent、Model Config 和插件。创建 Session 时固定世界版本、初始化第一条 Thread、渲染开局，不产生模型费用。Host 取一致快照并接一条 SSE。用户输入“我进店看看菜单”，Server 读取 Session 与 Thread 配置，调用 `agentRuntime.run()`。模型可以主动读取菜单，再续调回答。若当前启用 VN，一个组件把同一份输出解释成场景和对白。

主 Run 成功入账后，World 的无 UI 监听组件可请求状态更新，行动建议插件可请求建议。每个需要推理的动作仍是普通 Run，结果写回来源 Run 的数据区。退出后停止自动触发。下一次进入可以读回完整历史、执行进度和未处理事项。详细例子见 [12](12-sr-agents.md)。

## 边界与已作选择

| 层 | 拥有 | 不承担 |
| --- | --- | --- |
| Agent Runtime | Definition、Model Config、Context/EJS、Tool、Pi 循环、Thread、Run、Entry、Run.data、Run.usage、事件、审计、结算 | 世界、Session、插件 ID 解释、UI 生命周期 |
| Server 应用层 | 配置解析、请求受理与回执、查询和 SSE，按 Run 装配 Provider 与 Tool | 自定义模型循环、重写事件或费用 |
| World 核心业务 | 世界卡、角色、世界书、开局、资源、卡内组件、状态规则、记忆、Session 与多 Thread 绑定 | 指定世界卡预设、经营第二套执行历史 |
| 插件 | 可在主站独立使用，也可为 Session 提供定义、节点、变量、工具、资源、组件、命令和事件响应 | 改写 Host 的全局方法、直接驱动 Pi |
| Host | 随应用运行，管理唯一 Stage、独立页面的 Agent 调用、各自的快照与订阅 | 独立保存执行事实或模拟后台在线 |
| SDK / Stage | SDK 声明 Agent 与 World API、Hook。Stage 提供原生对话、输入和组件挂载 | 分别为每个插件建连接、模型调用或历史仓储 |

```mermaid
flowchart LR
  subgraph Client[单个交互环境]
    S[Stage 原生对话与输入] --> D[SDK API / Hook]
    U[主站页面的独立 Agent] --> D
    V[卡内组件与插件组件] --> D
    D --> H[Host]
  end
  subgraph Server[agent-server]
    H -->|请求与命令| A[应用装配与 HTTP]
    A --> W[World / Session]
    A --> P[插件贡献]
    A -->|唯一推理调用| R[agentRuntime.run]
    W -.提供变量与工具.-> C[Context / Tools]
    P -.提供变量与工具.-> C
    R --> C
    R --> L[Pi Agent]
    R --> F[运行事实 / Run 字段 / Events]
    F -->|快照与 SSE| H
  end
```

原生产品业务和 Runtime 的依赖方向是两个问题。World 随 SR 正常启动。单独构建 Runtime 时可省去 World、插件和客户端，核心不导入它们。一个应用、一套 SQLite、模块各自维护表和写入方法。无需另一个 SR Server、跨库同步、SRTurn、通用扩展管理框架、独立工作流引擎或插件 RPC。

**已确定**　统一 User 命名。Session 是运行时配置与元数据，可有多个 Thread。世界卡不选择 Agent。只有 Context 和 Tool 向模型提供能力，事件与结果向外输出。全部推理走同一入口。先不设计身份、权限和授权逻辑。不给旧服务、前端和 SDK 做兼容层，不迁移旧数据、不切换现有应用。

**本版建议的产品默认值**　关闭 Stage 时只取消该绑定下尚在生成的交互 Run，其他仍打开页面的独立对话不受影响，已提交的结果及费用保留。SSE 意外断开不等于退出，Server 可以完成已经收到的调用。没有常驻后台自动推理。状态更新未完成且下一轮依赖它时，先解决该更新。私聊默认读取主线状态快照，不改写主线。具体竞态和失败处理见 [12](12-sr-agents.md) 与 [10](10-stage.md)。这些是首版建议，实施前可单独评审。

## 用未来的创作页检验边界

用户可以先在主站页面用独立 Thread 对话，尚无世界卡时也能运行 Agent。未来构建出世界版本后，页面可挂载唯一 Stage，创建绑定该版本的测试 Session。重新构建只需更换预览会话，创作对话继续。两边各自保留历史和费用，调试信息通过明确的查询工具按需读取。

未来创作助手仍用普通 Agent Definition。插件可把 SR 文档作为资源按需查询，把文件操作限定在当前绑定的目录，复用 World 的格式校验与加载规则生成预览版本和导出包。启动预览由 Host 负责，Runtime 无需认识文件、ZIP 或 Stage。

本版只用现有测试夹具验证 [按 Run 绑定工具](01-foundation.md#7-工具执行与防止无限续调)、[插件脱离 Session 运行](11-sdk-plugins.md) 和 [页面与 Stage 独立关闭](10-stage.md)。不实现创作插件、创作 Tab、工作区、文件编辑、创作构建器、预览调试工具或热更新。通用 Agent 调试在 08 实施，作品导入导出的产品范围见 09、13。沿用五个核心对象，创作插件不单独立项。

## 业务能力对照

| 需求 | 由何处承担 | 验收用例 |
| --- | --- | --- |
| 创建会话、开局、角色、世界书、图片音频、卡内 UI | 09 的 World 与资源查询，10–12 的挂载与业务 | 一张卡创建两个不同配置的会话，开局一次，切换呈现不重复创建 |
| 节点顺序、混合变量、模型主动取资料 | 03、04、09 | 一段 EJS 同时用 User、世界、插件变量，正文关键词不触发资料查询 |
| 活动流、完整翻页、取消、回退、重生成 | 02、05、06 | 在工具结果之前刷新，既能看见进度，又不会把半个 Run 放进历史 |
| 状态、建议、记忆、私聊、插件数据 | 02、09、12 | 辅助任务独立计费，重投不重复，分支和历史隔离 |
| 插件定义、工具、节点、资源、自定义交互、命令 | 11、12 | 同名命令可区分，混合变量可渲染，VN 切换不新增推理 |
| 技能目录与操作指引 | 03、04、11 | 目录由变量提供，正文按需用工具读取，不加技能专用循环 |

## 工程约定与恢复

阶段实施时同步 V2 运行文档。内部文件拆分与测试夹具可按需求调整。改变执行语义、对外契约、依赖或数据边界需先评审。开发数据与 V1 隔离，不自动迁移、双写或清理用户数据。恢复时不重发模型请求或重新执行工具。最终切换方案见 [13](13-cutover.md)。
