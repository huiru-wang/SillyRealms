# 在 V1 上建设原生 Agent Runtime

方案版本 1.0 · 2026-12-17 · 待评审 · [实施任务与验收清单](V1原生AgentRuntime改造任务.md)

## 1. 决策与交付边界

以根工程的 Server、Web、SDK、SQLite 和现有作品为演进基线。保留 V1 已能工作的执行、存储、模型与产品能力，把它们从叙事和会话中提取出来，交给一个独立于业务的 Agent Runtime。V2 提供契约和设计参考。停止把独立工程继续补齐后整体替换 V1 作为本方案的前提。无需搬入 `v2/` 的应用、数据库、锁文件或前端。既有 V2 文件保留原状。

**完成的判断依据**　同一套发布产物必须同时跑通下面四条路径，且第 3 节的十一项全部通过。通用示例、类型检查、界面可用都不能单独证明重构完成。

1. 空工作区只有模型与普通 Agent，零世界、零插件、零 Session，可以发起有历史的对话和无历史的任务，调用工具、压缩、停止、重启、查账。
2. 在旧存档继续《小饭馆》，原开局、模板、资料命中、按需查询、工具回放、历史翻页、状态和计量保持可用。切换 Agent 保留历史，旧 Run 仍指向原定义版本。
3. 插件命令、组件 Hook、用户对话、世界内请求都提交同一请求。授权相同、输入相同时，模型报文、工具循环、异常和用量语义一致。插件可以拥有独立 Thread，也可以只读某段上下文执行一次。
4. 同一来源 Run 触发状态和建议两个普通任务，各自可查、可取消、独立计费、不会写入来源对话。再增加一个与世界无关的提供方，只改贡献和装配，核心、表结构、路由及生命周期分支零改动。

**本次范围**　替换文本 Agent 底座，包含定义管理、工具、上下文、持久化、恢复、统一入口、Web 与 SDK 调用、旧数据和包的迁移方案。图片、TTS 自有媒体协议保持，模型连接测试纳入统一文本入口。保留现有世界、状态、插件、舞台与资源系统。多分支编辑、全新 VN、记忆产品、分布式调度、重写 Host、通用远程插件执行环境均不作为前置工作。首期保持线性 Thread，支持多个独立 Thread 和固定来源读取，不宣称已经支持分支切换。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及。v48 另库升级与索引 | 涉及。执行、存储、贡献分离 | 涉及。HTTP、SDK、包、配置和事件 | 不涉及新增外部依赖。复用根工程 Pi 1.5.0、SQLite、Zod、QuickJS、EJS | 涉及。主体、数据、模板和工具授权 | 涉及。存档转换、已发布包和接口退出条件待批准 |

本文是提案。用户已指定 V1 基线、统一 Agent、定义替代预设、全局工具、业务解耦、去除状态特例。数据库版本、兼容期限、状态触发方式等为本文建议，见第 14 节。未授权实施、运行迁移或部署。

## 2. 现状与取舍依据

基线为根仓库 `cc8b265b`。下表描述已读代码。V2 的提交版与正在变化的工作区分别看待。

| 证据 | 当前边界或缺口 | 处理 |
| --- | --- | --- |
| [组合根](../apps/server/src/app/usecases.ts)、[叙事](../apps/server/src/domains/narrative/runs.ts)、[插件执行](../apps/server/src/domains/capabilities/agent.ts) | 同一 Pi 工厂后有两套受理、配置、流、错误、日志和结算。另有 `createTurnExecutor` 和 `test-model.ts` 直连 | 提取叙事的完整执行能力，吸收插件参数校验和取消，删除旁路 |
| [执行](../apps/server/src/domains/narrative/execute-run.ts)、[记录](../apps/server/src/domains/narrative/record-run.ts)、[压缩](../apps/server/src/domains/narrative/compaction.ts) | 每次请求重算、真实摘要、无输出溢出重试、流式保存和工具批次均可复用。直接依赖 Preset、Session、资料 | 先保护行为，再将依赖改为平台端口。工具开始时避免重新读取整轮 |
| [会话仓储](../apps/server/src/domains/sessions/repository.ts)、[表结构](../apps/server/src/infrastructure/database/schema.ts) | `runs.session_id` 和 `sessions.world_id` 必填。Run 直接带状态，material 校验写死角色与世界书。存在 `context_checkpoint_json` 列，未见滑窗写入与恢复闭环 | 保留 SQL 模式、ID、序号、父链与约束，将执行记录归平台。状态与资料解释交给业务 |
| [会话上下文](../apps/server/src/domains/context/session-messages.ts)、[捕获](../apps/server/src/domains/context/stages/capture/index.ts)、[渲染](../apps/server/src/domains/context/stages/render/index.ts) | 捕获业务变量会连带历史、摘要与关键词查询。输入含模板时可能重复捕获。context 节点同时负责多种消息 | 按节点规划读取，业务提供只读视图。模板渲染和历史展开各一次 |
| [预设](../apps/server/src/domains/presets/schema.ts)、[工具](../apps/server/src/domains/narrative/tools/context.ts) | 仅 narrative、固定系统顺序。工具绑定已有授权和结果校验，但清单写在叙事内 | AgentDefinition 开放节点顺序，工具全局声明、按 Run 选取并授权 |
| [状态特例](../apps/server/src/domains/capabilities/run-state-update.ts)、[现有测试](../apps/server/src/domains/capabilities/agent.test.ts) | 专属事件、隐藏参数、专有构建、绕过活动判断。已有测试要求逐项跳过无效项、下一轮可先开始 | 删除特例，保留用户可见的自动更新和并发行为 |
| [V2 基础](sillyrealms-v2/01-foundation.md)、[上下文](sillyrealms-v2/03-context.md)、[工具](sillyrealms-v2/04-tools.md)、[业务](sillyrealms-v2/12-sr-agents.md) | 可借鉴 Definition、Scope、Provider、来源 Run、幂等、事件恢复。部分设计改用节选、取消关键词或要求状态阻塞 | 引入通用契约。保留 V1 真摘要、资料模式和非阻塞语义，不继承这些差异 |

V2 提交版的 `agent/context.ts` 先取 history 后定位边界、保存展开后的 messages 并做 excerpt，`app/views.ts` 有逐轮组装和列表全读。调查期间工作区另有未提交的 `history.ts`、`summary.ts`、SQLite 和测试等变化，已出现窗口、模型摘要和批量读取实现。可复用其测试情形，不能据此断言这些缺口仍全部存在，也不能把未验证的改动计入 V1 验收。

**查询计划实查**　用根工程 `SCHEMA_SQL` 在 Node 22.23.2 内存 SQLite 执行 `EXPLAIN QUERY PLAN`。分页命中 `idx_runs_session_page`，五个 Run 的批量消息查询命中 `idx_entries_run`，范围读命中 `(session_id,seq)`。最近 compaction 也走普通序号索引，摘要稀疏时可能向前扫描很多行。内存试加同谓词部分索引后命中该索引。此结果仅验证访问路径，未测真实耗时或生产数据。

## 3. 十一项合并门槛

编号供任务与验收报告逐项引用。所有次数按仓储实际执行的 SQL 与解码行数统计，包含被嵌套调用的查询。授权、事务控制单独记录，不得把额外正文读取归入授权。

| 编号 | 能力 | V1 起点 | 改造后必须观察到 |
| --- | --- | --- | --- |
| G01 | 用户历史按 Run 游标翻页 | `readRuns` 按 seq 倒序 | 每页一次键集查询，至多 limit+1 个轻量行。并发新增不重不漏，保留旧接口 1–5 限制及返回顺序 |
| G02 | 仅取本页 Entry | `#runMessages` 批量 | 非空页恰好一次批量消息查询，空页零次。多取一行不取其正文。无逐 Run 查询工具、事件或元数据 |
| G03 | 用户历史、模型上下文分读 | 独立入口，捕获有附带读 | 双向禁止调用对方的投影。无 history、summary、显式来源或激活需求时历史 SQL 为零。单独查变量不读聊天 |
| G04 | 最近摘要恢复 | 查询 tip 前最近有效项 | 先定位同 Thread、授权范围与上界内的有效检查点，再读正文。重启不重新生成摘要 |
| G05 | firstKeptEntryId 决定 SQL 下界 | 已有 floor 与保留输入 | 通过索引先解出序号，再做范围查询。保留输入单点补取且仅一次。不得读出已覆盖前缀后在 JS 截断 |
| G06 | 滚动摘要 | 模型合并已有摘要与增量 | 至少两次连续压缩、跨进程恢复、失败与取消计量。首尾节选不能代替摘要 |
| G07 | Token 预算 | 输出预留、实测基线、每次续调检查 | 加计工具声明、协议与固定节点。边界、长中文、超长工具、多次续调、强制压缩均测实际发送内容 |
| G08 | 跨 Run 复用滑窗 | `sliding_window` 只返回 tail | 持久化边界，下一轮及重启后 SQL 从该处开始。无新裁切也传递，改策略可有界重建 |
| G09 | 不重复持久化历史 | Entry 为事实源 | Run、快照、事件、辅助请求、日志均不得复制展开的聊天。固定定义的 N 轮存储随新增内容线性增长 |
| G10 | 用量只读计量 | 只选 metrics_json，仍遍历全会话 | 聚合与最近请求只读计量列和有索引的范围，普通总计定长读取。删除逐次 json_tree 扫描去重 |
| G11 | 运行记录列表数据库分页 | V1 会话列表已有 SQL 分页 | 增加覆盖无 Thread 与来源任务的授权记录列表。过滤先于 LIMIT，稳定游标，零 Entry、零详情、零快照读取 |

## 4. 目标模块和依赖

```mermaid
flowchart TD
  UI["Web 对话、独立 Agent、Hook、命令"] --> Host["Host 与 SDK"]
  Host --> API["统一 Runs API"]
  API --> App["应用受理、鉴权、贡献装配"]
  Tasks["普通任务订阅与结果处理"] --> App
  World["World / Session / State"] --> Bind["贡献目录与本次绑定"]
  Plugins["插件 / 内置 / 用户定义"] --> Bind
  Bind --> App
  App --> R["agentRuntime.run"]
  subgraph Runtime["module/agent"]
    R --> Context["节点、窗口、预算、摘要"]
    R --> Loop["Pi 循环与工具绑定"]
    R --> Life["记录、取消、结算、恢复"]
  end
  Context --> Ports["平台端口"]
  Loop --> Ports
  Life --> Ports
  Ports -.实现.-> Storage["Agent 仓储与计量"]
  Ports -.实现.-> Models["模型连接、凭据和代理"]
  Ports -.实现.-> Render["隔离模板引擎"]
  Storage --> Views["授权只读投影与已提交事件"]
  Views --> Host
  Views --> Tasks
```

- `module/agent` 只依赖 Pi、平台基础类型与自有端口。唯一执行入口控制受理、准备、循环、预算、工具、终态、恢复。禁止导入业务域、SDK、HTTP、SQLite、客户端和 V2。核心类型没有 worldId、sessionId、presetId、narrative、capability、previousRunState 或插件分支。
- `domains/agents` 拥有定义、版本和引用生命周期。`domains/agent-ledger` 拥有 Thread、Run、Entry、窗口、计量、执行事件和读取索引。各自仓储持有 SQL。应用组合根绑定端口，Session 通过公开读接口拼装业务视图。
- `domains/agent-invocations` 为应用用例，负责把已认证主体、目标、定义、来源与授权变成运行绑定。按照贡献 ID 解析 Provider、工具和定义。生命周期只存在于 Runtime。跨域写入在组合根装配的同步事务用例内完成，Runtime 只认识原子操作的返回值。
- `domains/context` 收回到世界变量、资料选择、用户输入与作品模板语义。World、插件可贡献定义、变量、工具、命令及普通事件处理器。贡献者不能取得 Agent 实例、写许可、数据库、事件发布器或修改消息数组。
- `domains/models` 等继续负责连接信息、支持的参数、凭据、代理与错误归一。公共 Agent 协议由 SDK 暴露，服务器单独做运行时校验并以契约样例交叉测试。核心无 SDK 依赖。

**增量验证**　用无世界的「清单助手」作为第二个真实调用方。提供 `inventory` 变量和只读库存查询工具，一份普通定义即可运行。移除 World 装配后，该用例和平台全套测试仍可执行。仅用空的 worldId 通过检查算失败。

### 4.1 贡献者如何接入

应用层统一接收以下贡献，目录登记时只处理声明，不读取某个会话的数据。绑定时按 ID 取得本次可用的变量、工具与定义，注册表按版本冻结，运行中的实例不被后续安装覆盖。

```ts
type Contribution = {
  id: string
  revision: string
  agents: readonly { localId: string, document: AgentDefinition }[]
  context: readonly { localId: string, readerId: string, config: JsonObject }[]
  tools: readonly { localId: string, implementationId: string, config: JsonObject }[]
  actions?: readonly { localId: string, agentId: string, receiverId: string }[]
}
```

| 来源 | 提供什么 | 谁能选择与执行 |
| --- | --- | --- |
| 平台内置 | 通用聊天定义、宿主实现和 Schema | 组合根登记可信实现，用户选择可用能力 |
| 世界卡 | 自己的定义、可公开资料、变量映射和工具配置 | 导入器将局部 ID 解析到该作品版本。会话绑定授权后使用 |
| 插件 | 自己的定义、包内只读数据、工具配置和命令 | 安装时解析，实例有效且授权时绑定。无世界时可使用自身数据 |
| 用户 | 复制或新建的定义及所选工具 | 选择声明不能授予权限，编辑不会改变他人的运行 |

以清单助手为例，宿主注册 `package.read-item`，插件包声明工具 `lookup` 并把数据范围限制在自己的目录。应用将它解析成 `inventory.lookup`，把可见分组映射为 `plugins.inventory.groups`。其定义只需 template、history、input 与该工具 ID。首轮问库存，第二轮追问上次商品。再把定义换成用户写的总结助手，沿用同一 Thread，未选工具时历史只提供原结果。整个过程不创建 Session。包中的 readerId、implementationId、receiverId 都只能从宿主授予该来源的集合解析，任意业务写回接收器不能由包自行指定。

## 5. 一套请求、一套执行语义

### 5.1 公开请求和内部绑定

以下为目标契约示意。HTTP、Host、Hook、命令和服务端任务共用相同字段与验证器。所有 ID 在服务端按主体重新解析，客户端只能表达意图。

```ts
type PromptNode = { id: string, name?: string, enabled?: boolean } & (
  | { type: "template", role: "system" | "user" | "assistant", content: string }
  | { type: "input" }
  | { type: "messages" }
  | { type: "history", lastRuns?: number }
  | { type: "summary" }
)
type AgentDefinition = {
  schemaVersion: 1
  name: string
  description?: string
  nodes: PromptNode[]
  tools: { id: string, required?: boolean }[]
  contextStrategy: {
    maxInputTokens: number
    maxHistoryRuns?: number
    compression: "sliding_window" | "rolling_summary"
    summaryPrompt?: string
  }
  defaults?: { maxOutputTokens?: number, temperature?: number, thinkingLevel?: ThinkingLevel }
}
type AgentRequest = {
  requestId: string
  modelConfigId?: string
  target: { threadId: string, expectedHead: string | null } | null
  source?: { threadId: string, throughRunId: string }
  input?: string
  messages?: { role: "user" | "assistant" | "system", content: string }[]
  options?: { maxOutputTokens?: number, temperature?: number, thinkingLevel?: ThinkingLevel }
  timeoutMs?: number
} & ({ agentId: string, revision?: number, definition?: never }
   | { definition: AgentDefinition, agentId?: never, revision?: never })

interface AgentRuntime {
  run(request: ResolvedRequest, binding: RunBinding): Promise<RunHandle>
  cancel(runId: string, reason: StopReason): Promise<RunReceipt>
  shutdown(): Promise<void>
}
type RunHandle = { receipt: RunReceipt, done: Promise<RunResult> }
```

- **写入目标与读取来源独立**。有 target 表示在该 Thread 追加，expectedHead 指上次已结算 Run，另校验活动锁。默认读取受理前该 Thread 的历史。target 为空时仍有 Run、独立 Entry、事件和费用，无共享历史。需要借用历史时显式固定 source。首版拒绝同时写 A 读 B 的请求，避免隐式跨域复制。只读来源要求已结算、身份可读，并固定到该 Run 的终点，不能自动跟随最新 tip。
- **输入与补充消息独立**。input 是本轮用户事实，至多保存一条。messages 是本轮临时补充，按原始请求仅保存一次，不自动变成历史。Thread 追加须有非空 input，无目标允许纯 messages 或模板。调用方不能伪造工具结果、思考块或历史角色，system 及内联模板需单独授权。展开后无有效消息或模型协议无法表达时请求出网数为零。
- **模型与定义独立**。定义描述任务、节点、工具和上下文策略。目录另存 ID、来源、revision、内容摘要。模型连接拥有 provider、model、credentialRef、代理及支持参数。建议优先级为授权的请求值、绑定配置、定义默认、模型与平台默认，最后施加强制上限。模型 ID 从请求、绑定、应用默认依次解析。手动选择优先，切模型重校 thinking。明确传入的不支持参数报错，不能静默丢弃。旧预设 maxOutputTokens 的模型上限裁剪与旧显式 options 的严格校验分别保留。
- **内部 RunBinding** 由服务端创建，含可信 principal、定义和模型修订、并发资源、运行限制、已授权 Provider 集、工具绑定、历史读范围和提交端口。请求无权传入函数、调用者身份、凭据、完整 scope、事件名或存储模式。业务对象通过闭包绑定，提供给扩展的 RunScope 只有 runId、threadId、固定来源、input、公开 agent/model 和 signal，按需再裁减。
- **统一返回**。run 在受理落库后返回同一个 handle。同步体验由调用者等 done，异步体验直接用 receipt 和事件。所有最终结果含 runId、status、finishReason、text、usage、公开模型和生效参数、错误码。无第二个 prompt/execute 接口。无工具、单请求、输出截断是否可接受由已批准的通用限制表达，与调用来源无关。

### 5.2 相同 API 的四种组合

| 动作 | 定义和输入 | target / source | 落点 |
| --- | --- | --- | --- |
| 普通聊天 | inventory.chat 与「查库存」 | T1 / 默认 | 追加 T1 |
| 世界主线 | 会话选中的 Agent 与「买一份面」 | T2 / 默认 | 追加 T2，世界域维护状态快照 |
| 插件根据上一轮给建议 | suggestions.generate 与建议要求 | null / T2 到 R7 | 独立 R8，插件把结果写入自己的数据 |
| 状态提案 | world.propose-state 与更新要求 | null / T2 到 R7 | 独立 R9，状态域只对 R7 应用 |

例如下列两个请求均发到 `POST /api/v1/runs`。省略 modelConfigId 时由绑定解析。示例标识代指实际生成的唯一 ID。

```json
{"requestId":"q7","agentId":"sr-default-preset","target":{"threadId":"T2","expectedHead":"R6"},"input":"买一份面"}
```

```json
{"requestId":"q8","agentId":"suggestions.generate","target":null,"source":{"threadId":"T2","throughRunId":"R7"},"input":"给出三个后续行动"}
```

`sr-default-preset` 是迁移保留的旧 ID，类型已变为普通 Agent。插件若获 T3 写权限，改用 T3 和其 head 即可持续对话。模型连接测试使用服务端受信的临时定义、空工具、无目标、无来源，沿用 30 秒及至多 64 输出 Token 等限制，费用计入测试范围。

## 6. AgentDefinition 接替预设

### 6.1 目录与运行版本

全局用户库、内置资源、世界卡和插件通过同一目录注册。定义可以没有任何世界变量。目录使用全局唯一 ID，包贡献使用来源命名空间，绑定记录来源 ID、实例和修订。导入检查重复、来源占用、引用和模板。包不能覆盖用户定义。用户复制后拥有新 ID，编辑以 expectedRevision 比较并新增不可变修订。目录删除仍检查设置、World、Session、Thread 和任务引用，历史修订按引用保留。临时定义按所属权限域和内容哈希去重，不能借此读取其他主体的定义。

工作区默认、世界推荐、Session 选择、Thread 覆盖在创建或显式更改绑定时解析，优先使用显式选择。无兼容定义时要求选择并指出缺失贡献，禁止暗换默认定义。禁用来源后阻止依赖它的新运行，保留历史展示。应用独立拥有的导入副本遵循原导入所有权。来源是否可用每次受理复核，修订固定后本轮不会被编辑改变。

### 6.2 预设 v6 的确定性转换

| 当前字段或行为 | 目标 | 验证 |
| --- | --- | --- |
| id、name、description、source、revision | 目录元数据和首个可追溯修订，保留旧 ID | 默认、手选、插件导入引用无漂移 |
| system/custom | template，保留 id、顺序、role、enabled、prompt 原文 | 禁用、空输出、示例 assistant、上下文后的模板均保真 |
| 唯一 context 占位 | 在原位置展开 summary → history → input → messages | history 截至上一轮。messages 此处绑定本轮命中资料，不能导致用户输入或资料重复 |
| maxContextTokens、maxOutputTokens、strategy、summaryPrompt | maxInputTokens、defaults.maxOutputTokens、compression、summaryPrompt | 滚动提示为空拒绝。旧数字不套 V2 示例上限 |
| 固定加载与按需读取 | 绑定世界贡献与可选 `world.read_materials` | 目录为空不声明工具，目录非空保持原协议名 |
| narrativePresetId、defaultPresetId | agentId、defaultAgentId 与相应数据库引用 | 配置、导入、删除保护、详情、刷新、导出全覆盖 |

转换器分配不与作者节点冲突的稳定 ID，记录旧节点到新节点的映射。原系统节点的资料归属保存为世界绑定的节点映射，平台不用 `characterInfo` 等名字猜含义。新定义可自由排序、禁用或重复节点类型，节点 ID 唯一。重复 input 只扩展视图，Entry 仍一条。多个 history 节点共享一个有界读取结果，应用各自 lastRuns，计费按实际展开次数。rolling_summary 要求启用 history 与明确的 summary 插入位置，建议限一个摘要位置。仅展示已有 summary 的只读任务不触发生成。模板可以独立预览，预览不创建 Run、不计费、不写激活。

**世界卡与插件确实能提供定义**。世界导入导出在版本化扩展内声明定义文档和可选推荐 ID，导入时登记包内 ID 到目录 ID 的映射。插件新 manifest 声明 agents、context 和 tools 贡献，沿用安装预览、选择、冲突确认、更新和禁用流程。包中定义是数据。旧包无声明仍可绑定全局定义。世界卡更换 Agent 不改变作品内容，Agent 也能用于多个世界。内置标准叙事是可编辑的普通定义，首次启动另提供零世界的普通聊天定义。

## 7. Context Provider、模板与消息来源

```ts
interface ContextProvider {
  id: string
  revision: string
  resolve(scope: Readonly<RunScope>): Promise<Readonly<Record<string, JsonValue>>>
}
type Span = { nodeId: string, start: number, end: number, sourceRef?: string }
```

1. **先计划，再读取**。按已启用节点形成需求，包括 history 最大范围、summary、input、补充消息、模板以及本次绑定明确要求的资料扫描。没有模板就不为模板解析 Provider。单独使用工具只初始化所需的授权读取器。禁止通过分析任意 EJS 代码猜测依赖，也禁止默认全量读取。无世界绑定不调用任何 Session 服务。
2. **先固定业务版本**。应用捕获同一时点的 Session 设置、World 修订、User、状态、语言、资源及授权插件数据。世界变量沿用 `system.language`、`user`、`characters`、`lorebook`、`state` 和现有资源变量。多个 Provider 使用同一不可变业务视图，不互调。模板求值、模型、插件 I/O 都在事务外。异步准备后校验 head、绑定和版本，变化则明确报冲突。
3. **一次合并**。Provider 只产 JSON。原生 input、messages、agent、model、函数名及内部名保留，重复顶层键给出双方 ID 并拒绝。插件由聚合提供方写 `plugins[packageId]`，限制体积、深度、键名、时间与取消。现有 worker 将键拼入变量声明，开放贡献前须改为固定受控变量入口或严格合法标识白名单，动态键只能作为 JSON 属性访问。拒绝原型污染键，不向 VM 注入宿主函数或任意对象。
4. **一次渲染**。复用 QuickJS worker、EJS、YAML、冻结、超时、输出上限和隔离。世界资料按访问取正文和循环检测保留，将 worker 内写死的角色、世界书路径换成受控的通用延迟文本槽，路径由世界适配器校验。新模板节点各自隔离，保持旧模板批量求值语义的转换需差分验证。历史、模型输出、工具结果和普通输入均按数据插入，绝不二次解释。
5. **兼顾 V1 输入模板**。现有主线在受理回执前渲染输入，旧插件 messages 使用隔离逐条模板。由有权限的输入适配器在受理准备阶段用同一捕获视图处理一次，再把生效文本交给统一请求。历史读取独立，输入渲染不预读整个会话。幂等摘要基于原始意图，回执、事件、Entry 和实际发送引用同一生效值。新原生 input/messages 默认字面量，旧行为仅限明确的旧来源或作者声明字段。
6. **按节点展开**。引擎记录来源类别、修订、半开区间与引用。附加消息可以来自受信的资料贡献。需要跨轮保留的资料由应用提交为通用 attachment Entry，带来源 ID 与业务自有引用，正文只保存一次，回放由已登记的投影器转换。当前轮资料只经 messages，旧轮资料只经 history。模板、临时补充与工具声明不自动进入下一轮。历史只回放有效 Pi 配对，禁止由内容相同推断身份。
7. **续调**。本轮模板与 Provider 结果冻结，后续仅追加新事实、调整窗口、替换摘要、重算预算。Provider 不再求值。保存初始节点范围与每次实际请求的边界、计量和哈希，不保存逐次展开列表。无法完整重放历史动态变量时明确标记只可追溯，不伪造当时的报文。

**保留 V1 的资料能力**。always 常驻，on_mention 按截至当前输入的最近两轮公开 user/assistant 文本独立扫描，保持大小写、any/all、排除词、排序和禁用规则。on_demand 仅进授权目录，never 不进入。扫描是业务显式需求，与摘要窗口互不替代。重用当前输入及已读片段，缺少的部分一次批量查，禁止从窗口外注入原始历史。按当前采用窗口中附件和工具已返回的资料 ID 去重，已裁出且重新命中的资料可再次加载。只读辅助任务默认不新增关键词资料。用最后一次实际主请求包含的常驻、命中与工具引用计算 activation，随结算提交后通知。预览和辅助运行不改主线 activation。

## 8. 全局 ToolDefinition

沿用 [SRToolDefinition 与 bindTool](../apps/server/src/module/agent/tools.ts) 的强校验和 Pi 能力。全局声明新增稳定 ID、来源、版本、协议名、所需权限、执行模式、超时、结果大小和副作用分类。动态目录和依赖只存在于本次绑定。工具名对模型保持稳定，跨包同名在绑定前检测，显式别名也必须唯一。

```ts
interface ToolDefinition<Ports> {
  id: string
  revision: string
  name: string
  permissions: readonly string[]
  effect: "read" | "write"
  bind(ports: Readonly<Ports>): BoundTool
}
```

`BoundTool` 保留参数 schema、输出 schema、authorize、execute、validateResult、display、errorDetails 与 Pi 调度配置。全局注册表只存定义工厂，禁止捕获某个用户、会话或具体目录。业务只拿最小读取器或受控命令端口。每轮以 **定义选择 ∩ 来源启用 ∩ 调用主体授权 ∩ 资源绑定 ∩ 运行限制** 计算工具集。缺少必需工具则受理失败，可选工具不可用记录原因。显式越权、同名冲突和未知实现均拒绝。发给模型的声明和实际可执行集合来自同一次解析，工具执行前再检查撤权。

- 世界提供 `world.read_materials`，Pi 名 `read_materials`。目录、说明、allowed IDs 每轮绑定。保留顺序、不可用标记、结构化结果与摘要。工具自己的校验器解释 materialRefs，通用 Entry 校验去掉对所有工具一律检查资料的逻辑。
- 插件和世界包只能声明对宿主已注册实现的引用及受限参数，如按 ID 读取自己包内的资料。平台提供至少一个通用包资源查询实现供两种来源接入。新服务端执行器需随可信代码发布。不得加载包中 JS、SQL、任意 URL 或跨包读取。旧插件命令仍只在隔离客户端执行。
- Pi 负责参数校验、并行与续调。Runtime 在副作用前持久化调用标识和开始事实，按声明顺序写结果。唯一键为 `(runId,assistantEntryId,toolCallId)`，另校验 order、name。相同结果重入无新增，冲突报错。显示结果由工具投影，外部只见获准的 label、summary、状态。历史回放不执行工具，也不恢复已撤销的权限。
- 只读工具可并行，写入工具按资源串行、使用稳定幂等键。首批上线只开放已验证的读取工具。未来写工具必须具备授权、去重与未知结果处理。崩溃时无法确认的外部副作用记为 unknown，禁止自动重试。限制执行轮数、工具次数、单工具时间、总时长、累计 Token 和输出体积，达到限制后收尾，禁止无限续调。

## 9. 执行账本与读取路径

### 9.1 一份执行事实

建议在同一 SQLite 文件内演进 V1 表。保留 `runs`、`entries` 表名和行标识，脱开 session_id 必填与世界外键。一次性任务也有持久记录。无需空 Session 或第二套存储。

| 属主与表 | 核心字段、唯一性与访问路径 |
| --- | --- |
| agents 负责 `agent_definitions`、`agent_revisions` | id、owner、currentRevision、enabled，修订主键 (id,revision)，文档和 digest 不可变。目录与文档分读 |
| ledger 负责 `threads` | id、access_scope、head_run_id、tip_entry_id、next_entry_seq、version。head 为最近已结算轮，tip 可指向活动轮。开局为同一账本的无推理 seed Run |
| `runs` | seq 自增、id 唯一、access_scope、thread_id 可空、previous_run_id、source_run_id、agent_revision_ref、model_ref 与公开参数、输入引用、status、stop_reason、时间。索引 (thread_id,seq DESC)、(access_scope,seq DESC)、(source_run_id,seq)、常用状态过滤复合索引。每个非空 thread_id 在 running/stopping 仅允许一行 |
| `entries` | id、run_id、stream_key、seq、parent_id、type、role、status、timestamp、payload、ext_data。stream_key 为受约束的 T/线程 ID 或 R/独立 Run ID，联合外键保证归属。唯一 (stream_key,seq)、索引 (stream_key,run_id,seq)、(run_id,seq)，用户输入、工具结果部分唯一索引 |
| `run_context`、`context_windows` | 前者按 run_id 保存本轮新输入补充、定义与来源引用、节点范围、工具版本和诊断。后者按 run_id 保存实际采用的窗口及摘要引用，索引 (thread_id,policy_key,run_seq DESC)。Entry 的 compaction 增加按 stream_key、seq 倒排的部分索引 |
| `model_requests`、`run_usage`、`thread_usage` | 每次真实请求有 attemptId、runId、序号、用途、已知用量或未知、时延、上下文基线和限制。新 attemptId 全局唯一，索引 (run_id,ordinal) 与最近主请求。Run 和 Thread 汇总可从事实重建 |
| `run_submissions`、`run_events` | (主体作用域,requestId) 唯一，保存意图 digest 和 runId。事件按单调 cursor 存类型、引用、偏移及必要小字段，索引 (access_scope,cursor)、(run_id,cursor)。不保存逐帧全文 |
| sessions、state 负责业务表 | Session 保存主 Thread 绑定、业务配置和 activation。旧 runs.state 转为 `session_run_state(session_id,run_id,revision,values_json)`。沿用 Session 仓储存储、State 服务校验。主线状态快照与独立任务隔离 |
| 应用负责 `run_bindings`、`run_actions` | 绑定 runId、业务资源、贡献者、调用轨迹和可见范围。任务唯一 (sourceRunId,contributionId,action,attempt)，关联子 Run、输入版本、处理状态与结果引用。插件结果仍归插件域 |

各表按需建索引，迁移与新建必须生成同一套 DDL。已有 Pi 消息保持原生块、供应商元数据和工具参数，公共投影另行过滤。扩展后的 Entry 类型为 message、attachment、compaction。附件只保存当时发送所需的一份正文及有界元数据。业务 payload 由来源校验，平台校验格式与归属。旧 `material` 转为相同 ID、seq、parent 的 attachment，旧视图可逆映射。会话详情从 Thread 获取 tip，避免两个可写指针。Session 侧更新时间与最后活动在同一事务更新。删除会话的用例先校验独立任务和活动写入，按原所有权级联清理绑定、对应线程、从属任务和计量，禁止连带删除其他主体的独立线程。

### 9.2 用户历史、记录列表与上下文

用户历史必须保留开局、活动轮、stopped、合法 partial、工具进行中和结束状态。V1 的公开历史和模型历史有不同投影。保持 V1 已保存事实的线性顺序，包括被停止轮中原来可以回放的内容，按现有规则排除 invalidCalls、未闭合或错误的工具调用及其孤立返回。不能统一改为仅 completed。无 Thread 的 Run 永不参与 Thread 历史。

```sql
-- 用户页。scope 对 Thread 的访问已在同一读视图核准
SELECT id,seq,status,stop_reason,created_at,finished_at
FROM runs WHERE thread_id=? AND seq<? ORDER BY seq DESC LIMIT ?;
-- 只绑定去除 lookahead 后的 ID。批量关联每轮计量可在上一条做 1:1 连接
SELECT run_id,id,seq,role,status,payload,ext_data,timestamp
FROM entries WHERE stream_key=? AND type='message' AND run_id IN (?,?,?)
ORDER BY run_id,seq;
-- 独立记录列表。筛选、授权均在数据库完成
SELECT seq,id,thread_id,status,created_at,finished_at,agent_revision_ref
FROM runs WHERE access_scope=? AND seq<? ORDER BY seq DESC LIMIT ?;
```

使用同一短读事务。页面以 Run 查询的顺序重组，工具按声明序号排列。active、tip 及可选业务标记使用常数次轻量读取。多范围权限用已授权范围索引或可见关系表在分页前过滤，游标绑定资源、筛选、授权范围和 beforeSeq，不接受跨域复用。详情按需取单 Run。记录列表不得在投影时调用详情接口。若未来引入分支，先设计分支成员及分页索引，禁止用全历史遍历替换该查询。

### 9.3 上下文读取与跨轮窗口

```ts
type ContextWindow = {
  threadId: string
  runId: string
  throughEntryId: string
  policyKey: string
  firstKeptEntryId: string
  retainedInputEntryId?: string
  compactionId?: string
  estimatorVersion: number
}
```

1. 固定读取的 `throughRunId` 和 tip 序号。写线程的初始 history 截至前一轮，本轮输入和续调事实单独加入。若指定来源，取该来源的终点，不能取当前 Session 最新行。没有 history 但有 summary 只查摘要，不查窗口正文。
2. 先查最近可用压缩事实。以 stream、上界、合法 `firstKeptEntryId` 定位最近 compaction，验证同流、先后关系、非 toolResult 起点和保留用户输入。旧的 `ext_data.summary.coveredThroughEntryId` 是另一种记录，不可冒充滚动摘要。已采用的摘要是历史事实，独立于滑窗优化。读取权限缩小时不得把超出范围的摘要交给调用者。
3. 再读上个已结算 Run 的窗口。policyKey 包含历史选择与压缩语义、定义相关节点修订、预算、模型和上下文长度、工具集合版本、估算器版本及权限边界。排除 runId、时间、实时状态值和本轮输入。可变模板与目录大小每次重新计量。窗口与当前摘要链不一致、换模型、定义变化、预算扩大或缩小时，从合法摘要边界或授权起点有界重算。不能因为切换模型丢掉旧摘要，也不能沿用过窄滑窗永久隐藏历史。
4. 由 ID 索引解出 floor。令下界为授权下界、摘要下界、可复用滑窗下界、显式 lastRuns 上界所对应的起点中最晚者。lastRuns 从轻量 Run 索引确定。摘要需要覆盖被新裁掉的区间时先生成新摘要或明确按节点限制省略，不得把中间缺口标成已覆盖。切点在完整工具批次前。保留输入只能在必要、同一轮且仍在授权与节点范围内时单独取回。错误链或跨流引用失败并定位，不允许回退全表读取。
5. 暖路径执行一次范围读，参数含 floor 与 tip。冷启动、无摘要、超长尾或失效重建使用索引从尾部按页读取轻量大小与配对信息，随后只取候选后缀。建议每页 128 行，按真实 token 重算，边缘不足再补一页。滑窗找到安全后缀即停。滚动摘要若必须处理尚未覆盖的旧前缀，按连续完整组分块顺序送摘要模型并单独计量，内存仅保留当前块与尾部。不能静默跳过未摘要区间，超过总调用限制明确失败。
6. 每次实际发出请求记录采用边界，窗口稳定时仍传递。主线程结算原子发布有效窗口，包含工具续调推进的切点。仅在已发出且窗口合法时可复用，拒绝溢出、只做候选计算、未发出即取消不得推进滑窗。已成功落库的摘要即使后续主请求失败也按 V1 可恢复。只读来源的临时压缩只归本 Run，绝不改变来源窗口。没有可保留历史时以本轮持久输入为锚，无可写 Thread 不发布窗口。

```sql
SELECT id,seq,ext_data FROM entries
 WHERE stream_key=? AND seq<=? AND type='compaction'
   AND json_type(ext_data,'$.firstKeptEntryId')='text'
 ORDER BY seq DESC LIMIT 1;
SELECT seq,run_id,role,type FROM entries WHERE stream_key=? AND id=?;
SELECT id,run_id,seq,role,type,status,payload,ext_data,timestamp
 FROM entries WHERE stream_key=? AND seq BETWEEN ? AND ?
 AND type IN ('message','attachment') ORDER BY seq;
```

**防回归样例**　T 有 E1 到 E10000，C 在 E9980 覆盖到 E9899，firstKept 为 E9900。恢复只取 C 和 E9900 起正文。之后采用滑窗 E9950，无新裁剪的两轮及进程重启仍从 E9950 读取。增大预算时回到合法 C 重算，可以重新取 E9900–E9949。若切点跨过同轮用户输入，独立补一条。若下一次压缩淘汰该轮，随之清除保留引用。用户仍能翻到 E1。只读任务固定到 E9700 时绝不能读取 C 或 E9700 之后的内容。

**恢复算法的两个限制**。滑窗丢弃的区间不等于摘要已覆盖。由滑窗切回滚动摘要时，上例必须从 E9900 接续，不能直接声称 E9900–E9949 已被总结。只有临时读取权限或 lastRuns 限制导致无法连续覆盖时，本次只做受限视图，不发布有缺口的共享摘要。另一个限制是旧窗口上的去重资料可能被本轮再次裁掉。预算选出尾部后，世界适配器用已捕获的命中清单和实际保留引用做差集，对缺失项至多补入一次并复算，不能重跑 Provider 或循环加载。

### 9.4 存储和可追溯性

不写入完整 prompts、旧 Entry 内容数组、每轮累积 ID 数组或可恢复出全部变量的原始 Provider 快照。节点历史用首尾锚点和过滤版本表示，例外用少量单点引用。模板保存定义修订、必要新输入、输出摘要哈希与长度；确需复查的动态值采用授权不可变引用。事件存区间与 Entry 引用，客户端缺帧读公开快照。普通日志只存标识、时延、计量与脱敏诊断。对照 V1 调试日志另给权限受控的按需单次查看，禁止默认把每轮完整历史写到磁盘。旧数据不存在的字段标为未知。

## 10. 预算、执行与故障

### 10.1 复用 V1 的算法

- 延续 `output = min(生效输出上限, model.maxTokens)`，`inputLimit = min(maxInputTokens, model.contextWindow - output)`。小于 1 提前拒绝。Pi 消息估算和中文 UTF-8 修正保留，加上未包含的工具 schema、动态说明与协议开销，每项只算一次。实际参数采用目前模型能力与 payload 校验，保留代理、凭据、取消、thinking 和缓存计量。
- 保留 [实测基线](../apps/server/src/domains/narrative/input-budget.ts) 的模型、请求、throughEntryId 和可见内容 digest 验证，加入生效工具声明和协议版本。只有完全相同的已计前缀才能使用上次实测输入加新增估算，变更则重算。基线用于估值，独立于决定 SQL 范围的窗口。总消耗约束覆盖主请求、续调、重试和所有摘要，未知用量保留预估上界用于限额，不能记作已知费用。
- 每次 Pi prepareRequest 重算，先保护固定节点、用户输入、首次动态资料、最近完整工具交互。优先淘汰旧轮，必要时在本轮已闭合批次之间切分并保留用户输入。不可拆散 assistant 与整组 toolResult。固定项超限、无合法切点、摘要容量不足分别报告 fixed、boundary、summary 和节点耗用。
- 滑窗在超硬上限时选择尽可能长的合法尾部，不发摘要。滚动摘要保留 V1 的 90% 软触发、剩余历史空间 60% 目标。达到软线、没有可压缩内容且仍能装下时继续主请求。用原 summaryPrompt、previousSummary 与仅新增淘汰的历史生成，不含固定模板、工具声明和本次保留内容。摘要请求走同一受控模型传输，作为当前 Run 的内部计量步骤，禁用工具与递归摘要。
- 只接受正常 stop、非空、无工具、重建后更短且不超限的摘要，原文保存。摘要 Entry、边界和计量关联同事务提交，失败仅记实际尝试，保留上一检查点。不将摘要 delta 发到公开正文。若需要多块，采用连续覆盖、每块恰好一次、每一步可验证的检查点。
- 供应商报上下文溢出，只有被拒的那次请求还没有公开正文、思考增量或工具执行，且无可见输出或工具声明时，才允许强制压缩并重送该请求一次。前一请求已完成的工具结果直接复用。再次溢出、未知副作用或取消均停止。

### 10.2 一次受理到结算

```mermaid
sequenceDiagram
  participant C as 调用者
  participant A as 应用与授权
  participant R as Agent Runtime
  participant D as SQLite
  participant P as Pi 与模型
  C->>A: requestId、定义、目标、来源、输入
  A->>D: 验证访问并查询幂等记录
  A->>R: run 及已授权绑定
  R->>D: 受理事务，检查 head、活动锁、版本和请求摘要
  D-->>R: Run、输入、作用域与 created 已提交
  R-->>C: receipt
  R->>D: 按窗口读取上下文
  loop 主请求与工具续调
    R->>R: 检查预算，必要时生成摘要
    R->>D: 记录请求开始
    R->>P: 推理
    P-->>R: 增量、工具批次或最终结果
    R->>D: 保存事实、请求用量、配对结果
  end
  R->>D: 唯一终态、用量、窗口、释放活动占用
  D-->>A: 已提交事件
  A-->>C: 公开结果或按游标恢复
```

- 在异步准备前预查已有 requestId，事务内再次查重。相同主体、相同规范化意图返回同一 Run，不重渲染或出网，内容不同返回冲突。先复核可见性再返回旧结果。expectedHead 不同拒绝。单进程内存许可防并发准备，数据库唯一约束保证最终正确。V1 Session/World 更新锁由应用获取和释放，独立任务不冒充主线持锁者。
- 原子写入 Run、输入、必要绑定、主线初始状态及 created 记录。配置固定早于对外通知。未受理错误无 Run 和费用，已受理失败有终态可查。无 await 的短事务，凭据、模板、模型和工具都在事务外。新生成消息和 Pi 回放由明确的请求开始边界隔开。
- 保留 running → stopping → stopped、running → completed/stopped。取消、超时、关机、输出上限、模型错误、无效输出、存储故障有区分。公共结果显式给出 finishReason，旧插件可读 length 的 partial，世界主线不把截断当成功。停止与完成用条件更新竞争，只提交一次。断开订阅不取消已受理对话，主动取消和旧同步请求的生命周期按绑定执行。
- 每次模型传输前记录计量意图，明确未发出的校验拒绝不计，已发出但无回报记 unknown。崩溃在发送边界无法证明是否出网时单列不确定尝试，不自动重发。请求结束按 attemptId 幂等更新。主请求、摘要、工具续调各算一次，工具调用本身不虚增模型请求。cacheRead/cacheWrite 已含在 input，缺失不补零。聚合保留 knownUsage、recordedRequestCount、unknownUsageRequestCount、最新有效上下文与 stale 标记。
- 首次终态事务内关闭未配对调用、写 usage、发布合法窗口、推进线程终点及应用侧 activation，提交后发 tool、usage、唯一终态。事件以 cursor 去重。结算失败进入不可继续受理状态，禁止发布虚假成功。启动先独占恢复 running/stopping，流中助手标 partial，缺结果按原办法闭合 interrupted，未知副作用保留额外标识。二次重启写入数不变，不重新推理。
- 旧 Session usage 只含主 Thread 含摘要。新查询可按授权的 Run、Thread 或来源任务集合核算。已结算用量与在途事实分开，账单不重复加总。全局统计按计量表聚合，Thread 汇总与单轮明细可定期离线对账。

## 11. 删除状态更新特例

**保留功能，移除专属执行链**。删除 `run.state_update.requested`、`subscribeRunStateUpdates`、`runUpdate` 隐参、`buildRunUpdateMessages`、对 activeRun 的特殊豁免、`includeCurrentTurn` 的状态专用布尔分支，以及引擎内所有状态提示、解析和写回。业务仍需要解释状态规则，归 World 的贡献和 State 的写入用例。

### 11.1 最小通用任务机制

复用已提交的 run.completed、应用绑定和现有事件设施。应用登记受信的订阅条件、定义引用、输入映射、结果接收器。只支持一个来源到一次普通运行及一次幂等结果处理，无需工作流 DSL。自动订阅由服务端拥有，保留 V1 关闭页面也可收尾的行为。插件主动建议仍由命令触发，不能因同时登记监听而再发一遍。

| 环节 | 世界状态提案 | 行动建议 |
| --- | --- | --- |
| 匹配 | 来源绑定为主对话、成功且存在可更新 run 字段 | 插件启用、实例有效、来源可见、命令或已配置监听 |
| 受理 | `world.propose-state`，target null，source 固定 R1 | 普通插件定义，target null，source 固定 R1 |
| 输入 | 授权历史、完整来源轮、前序值及字段规则，无新增资料和写工具 | 来源可见片段与要求，无状态写权 |
| 结果处理 | State 校验后条件更新 R1 | 插件数据域按来源和尝试号保存候选 |
| 失败 | 记录未应用及原因，原正文和费用保持 | 保留原有建议，允许用户主动重试 |

1. 事件是通知，来源账本和任务唯一键负责查重。完成事务记录待处理事实，提交后消费者按来源匹配。条件不符不创建子 Run。任务首次 attempt=0，同一来源的子任务完成不能再次命中主对话订阅。显式重试才新增 attempt，旧 attempt 结果不可覆盖新结果。回放 SSE 不启动推理。
2. 在任务受理时固定前序状态读取结果、来源状态 revision、世界规则版本和来源终点。普通来源读取支持「完整指定 Run」片段，按 run_id 单独批量取当轮输入、工具闭合组及最终答复。与 history 按 Entry ID 去重。若当轮内压缩过，使用进入该轮之前的摘要和所需尾部，避免摘要与展开事实重叠。把要求设为新的 input，前序状态由普通 Provider 提供。节点选择显式配置，不能把继续剧情的输出指令隐式带入。超限时保护本轮必要证据，无法容纳则任务失败。
3. 世界提供普通定义文档，迁入原有状态提示词和示例。模型只提出 `[{path,value,reason?}]`，没有写权限。保留 V1 数组格式、合法根、已有路径、类型、数值边界、重叠路径、空更新及逐项跳过非法项的行为。State 复用 `prepareRunPatch`。合法项一次短事务写入，结果标 applied、unchanged、invalid、conflict 或 failed，提交后仅对真实变更发 state.changed。业务失败与模型终态分列。
4. 提交复核目标 R1 的归属、有效尝试、规则修订和状态版本。即使 R2 已开始，也只能写 R1，禁止覆盖 R2 的初始快照。R1 被手改则冲突，删除或撤权则拒绝。主线不等待任务，保持现有并发，意味着下一轮可能从更新前的值开始。若产品要强一致，需另行确认阻塞下一轮或显式保持原值，不能在重构中偷换。
5. 子 Run 完成后、业务事务前崩溃，重启复用已提交结果再校验，无重复扣费。未开始的待办明示待处理，不因重启或浏览器补事件自动发起新的付费调用。已经发出但结果未知的尝试只显示状态，用户明确重试才开新 Run。状态结果处理和任务完成标记同事务写入。

### 11.2 贯穿验收

开局余额 100，菜单单价 20。R1 请求菜单再回复购买成功，R2 提案更新余额 80，R3 提供建议。固定模型共收到 4 次主推理，工具 1 次，3 个推理 Run，另有 1 个零用量开局。夹具给 R1、R2、R3 分别 330、45、10 Token。Thread 历史只见开局和 R1，主线 330，关联任务 55，授权总计 385。模拟 R2 写回前重启、并发开启下一轮、重复事件、禁用插件、输出混有非法路径、人工改值。分别核验无重发、无串写、合法项保留、冲突可见。

## 12. 接口、SDK 与产品切换

### 12.1 统一公开契约

| 目标入口 | 职责 |
| --- | --- |
| `/api/v1/agents` 与 `/:id`、修订、导入导出、预览 | 目录、详情、创建、复制、带版本更新、引用检查删除、渲染诊断 |
| `GET /api/v1/tools` | 当前主体可见的声明、权限需求、可用原因，不返回执行句柄和私有目录 |
| `POST /api/v1/threads`、`GET /api/v1/threads/:id` | 可独立创建，返回 head、tip、activeRun、绑定摘要和事件游标 |
| `POST /api/v1/runs` | 返回 202、runId、requestId、目标、状态、输入引用和 cursor。幂等重放返回原受理标识与当前状态 |
| `GET /api/v1/runs`、`/:id`、`POST /api/v1/runs/:id/stop` | 授权记录列表、单轮公开详情、幂等取消。可按主体和 requestId 找回丢失回执 |
| `GET /api/v1/threads/:id/runs`、`/usage` | 用户历史与计量两个独立投影。全局记录列表和历史不能共用全量详情加载器 |
| `GET /api/v1/events` | 授权范围的订阅与 afterCursor 恢复，支持 Thread、无目标 Run、业务绑定。保留 Session SSE 的既有非 Agent 事件 |

错误沿用统一 envelope，增加 requestId 冲突、head 冲突、定义修订冲突、工具权限、变量冲突、无效窗口、预算类别和处理冲突。未授权资源不透露存在性。游标与快照同一读视图，先取快照后从其 cursor 补读，再切到实时流。超出留存则要求重新取快照。重复事件按 cursor、runId 和消息 offset 去重，落后响应不得覆盖新状态。保留公开 thinking 的原条件，屏蔽 redacted、密钥、工具原始参数和私密变量，私有任务不广播给同会话所有插件。

**身份校验**　现有 `canAccessSession` 只覆盖 Session。新增应用级主体和 Thread/Run 资源授权端口。独立工作区使用明确的本地访问域，配置了访问控制的部署必须提供相应主体映射，缺失时关闭未绑定的资源访问。Host 从已挂载组件／命令获取 scope，服务端校验与来源绑定的授权凭据、插件实例、组件和资源，不能依赖请求体自报 kind 或 system。旧适配器不能凭旧字段取得新工具或跨线程权限。查询、取消、SSE 重连和工具执行时同样校验。列表过滤在 SQL 分页前执行。模板和隐私测试覆盖跨插件、跨线程、卸载、撤权及快照泄漏。

### 12.2 SDK 与 Web

- 遵守现有 `SRCapabilities` 与 `createCapabilities` 约定，统一暴露 `runAgent(request, controls)`，新契约返回可 await 完成、订阅与取消的句柄。Hook 和命令共用 Host 调用器，首方对话也通过同一调用器。SDK 名称只承担桥接，不产生 capability 专属执行服务。Host 持有网络、控制信号与订阅，组件不直连服务端。旧包经版本化桥接获得旧 TextResult。
- 将预设库原位改为 Agent 库，保留搜索、复制、导入导出、版本冲突和删除引用提示。编辑器支持五类节点排序、启停、模板角色、变量预览、工具授权提示、预算策略、模型默认参数。预览展示最终顺序、来源与估值，缺变量或不可表达协议明确定位。已有会话及世界设置显示 Agent 名称和缺失依赖。
- 新增最小独立工作区，复用模型选择、对话、工具进度、历史、停止、运行详情与用量组件。独立对话不依赖创建世界。主线和插件任务通过统一事件分别显示，页面刷新保留草稿和在途结果。保留输入法、多窗口、快捷键、窄屏、主题和清理订阅行为。无需照搬 V2 控制台。
- 运行详情给出 requestId、runId、来源、定义与模型修订、实际工具、压缩前后、预算失败、计量、取消和应用结果。公开视图和授权诊断分层。旧日志链路合并为同一审计记录，保留命令执行 ID 和来源，默认不显示敏感正文。

### 12.3 兼容与退出提案

| 旧调用或资源 | 限定的转换位置与语义 | 负责人及退出条件 |
| --- | --- | --- |
| `/sessions/:id/narrative/runs`、stop | HTTP 边界解析目标和已选定义，返回旧 receipt。无执行逻辑 | Server。首方客户端全部切换、旧调用清零并确认破坏性版本后移除 |
| `/capabilities/agent`、旧 Hook、命令 | 旧 session → 固定来源、无目标、无新资料。messages → 内联定义、隔离模板、无历史。旧调用的单请求、无工具、活动限制、超时、事件前缀、invocationId 和 length 结果只在适配层映射 | SDK 与 Host。用现有 action-suggestions 1.4.1 和旧世界包验收。支持期内保留已发布包，替换包并确认最低版本后删除 |
| 旧 preset 文档、插件 manifest v4、默认引用 | 离线转换器与包导入边界共用同一解析器。旧文档导入后只写 Agent。既有 API 若需过渡，只能投影可无损表示的定义，无法表示明确报错 | 目录与插件维护者。旧文件导入支持按包契约单独决定，旧管理 API 待旧客户端退出即删除 |
| Session runs、usage、activation 与 SSE | 长期业务视图，读同一账本并投影既有字段。无需第二个写入口 | Session 维护者。按公开产品契约维护 |

兼容项须在实施前批准适用版本。首方应用直接切新契约，兼容不进入 Runtime。旧请求缺少 requestId 时边界生成，无法保证旧客户端丢失回执后重新发送的跨请求去重，不声称具备该保证。新旧事件由同一事实投影，禁止同一消费者同时消费两套完成通知。

## 13. 数据迁移与恢复演练

根工程 [workspace.ts](../apps/server/src/infrastructure/database/workspace.ts) 的 application_id 为 `0x53525632`，user_version 为 48。文件头和 [connection.ts](../apps/server/src/infrastructure/database/connection.ts) 的完整 DDL 都有检查。此处的 SRV2 标记与独立目录 `v2/` 的数据库无关。不能把改版本号、删除库或启动时自动修补当作迁移。

1. **准备**。建议使用下一个可用版本，当前候选 49，实施前核对并发变动。单独提供 read-only preflight、另库转换、verify 三个命令。核对工作区、版本、DDL、外键、WAL、一致性、活动轮、预设版本、异常 JSON、重复请求 ID、未知贡献和剩余空间。仅精确支持已验证的 v48。发现异常按行报告并中止，不自动清库或执行旧版 reset。
2. **冻结与备份**。目标环境执行另行授权。停写、等待结算或由原程序干净恢复，制作一致 SQLite 备份，连同初始资源、安装包、配置和匹配的程序版本保留恢复清单。只在新路径建库，源库只读。独立 V2 和 dataV2 不参与。样本库以合成或授权脱敏数据为准。
3. **映射**。先导入模型、设置依赖和 Agent 目录，校验预设 schemaVersion 6。保留 ID 与归属。重建 worlds、app_settings、sessions 的默认和生成外键，含 snake_case JSON 中 `narrative_preset_id` → `agent_id`。每 Session 创建一个主 Thread 与权限绑定，开局映射 seed，无模型请求。按原 runs.seq 建 previous_run_id 和源状态记录，保留 stopped、时间、Entry ID、seq、parent、工具配对和聊天顺序。重建自增高水位及 tip、head。
4. **摘要与计量**。保留原 compaction 正文、firstKeptEntryId、retainedInputEntryId 和非滚动记录。没有滑窗事实时标记冷启动，首次运行再求边界。新旧状态、activation、已存 partial 与工具投影逐项比对。拆解 metrics_json.main 与 summaries，保留失败尝试和 unknown、legacyLimit、baseline、budgetFailure、latestContext。旧 requestId 按原作用域保留，内部 attemptId 以原会话及请求 ID 确定性映射。同一会话重复则拒绝。未记录的旧插件调用、历史定义版本、模型参数标未知，不用当前选择回填。
5. **验证与切换**。逐会话核对行数、链、正文哈希、工具批次、状态和累计用量。校验其他表与资源不变，执行 integrity_check、foreign_key_check、目标 DDL 精确比对、新版本冷启动两次和只读旧样本续聊演练。演练续聊仅用目标副本。切换时程序、SDK、包、数据库同批，切换前冻结写入。迁移脚本不调用模型、不上传数据、不自动替换源文件。
6. **失败恢复**。转换失败丢弃未发布目标并保留报告。开放写入前失败可切回原程序、原工作区与已验证备份。新库出现独有写入后先停写、备份两侧并核对新增 Run、费用、业务状态和外部效果，优先前向修复。无已验证的反向迁移和另行确认，不可用旧备份覆盖新进度。禁止把重发模型请求当恢复。暂不提供双写或运行时新旧库回退。

## 14. 实施顺序、风险与决策

**首个可验收版本必须在根工程用 V1 链路完成真实对话**。先建立旧版行为样本和 SQL 计数，再提取已有执行器与读取端口，随后在合成库上实现中立账本与迁移。接通一个真实世界和一个零世界调用，验证十一项基础能力后才扩大到剩余入口、管理页面和发布切换。编程时可在测试中对旧引擎和新引擎分别回放同一固定响应，线上永不双发。每个阶段可独立验证，未通过全部门槛不得替代现有发布版。

| 实施前须确认的变化 | 推荐选择 | 代价或备选 |
| --- | --- | --- |
| 状态特例的删除范围 | 保留自动更新效果，以普通定义、应用订阅和结果处理实现。保持 V1 逐项校验与非阻塞 | 彻底取消自动更新会减少一次推理并改变存量世界。改为严格整批或阻塞也改变行为 |
| 数据与版本 | v48 另库升级、保留旧 ID 和原库，独立 V2 数据不自动合并 | 需迁移磁盘空间和停写窗口。清空重建不满足本方案 |
| 旧接口和包 | 采用第 12 节限定适配，版本与退出时间由发布决定 | 若允许破坏性升级，可直接移除旧写路由，需同步升级所有受支持客户端及包 |
| 执行记录与隐私 | 无 Thread 也记录可审计 Run。默认最小化，来源授权隔离，随归属删除 | 旧插件调用出现新的持久记录。正式发布前确认正文留存期、清理和调试日志权限 |
| 工具与权限 | 声明全局，执行限于可信实现和显式来源授权。旧插件默认不额外获权 | 若需第三方任意服务端代码或外部写工具，另定隔离与授权方案 |
| 新增限额 | 以 V1 夹具和目标模型测量确定调用次数、总时长和计量上限，不直接复制 V2 示例常量 | 过小会破坏长轮与旧包，过大不能控制成本。上线前固化默认值和边界测试 |

可自主决定目录内函数拆分、SQL 等效实现、内部类型名称、测试数据生成和经测量的批量大小。涉及业务语义、权限、迁移或兼容范围的变更按仓库偏差流程处理。实施文件、任务依赖、验收样例及报告格式见[任务清单](V1原生AgentRuntime改造任务.md)。

## 15. 计划文件树

均为未来实施路径。花括号表示同层文件，迁移表示先转移行为和断言再删除旧实现。最终以模块边界与测试为准，现有未列出的资源、用户数据与独立 v2 工程不改。

```text
apps/server/
  AGENTS.md                                         修改  更新长期执行边界、仓储属主和文档链接
  eslint.config.mjs                                 修改  移除旧 Pi 例外，精确限定新依赖和表属主
  src/
    app/{services,usecases,create-app,mount,server}.ts 修改  只装配一个 Runtime，启动恢复和关机
    app/{agent-bindings,agent-access}.ts             新增  按主体和资源装配贡献、权限与事务端口
    app/session-access.ts                            修改  复用会话访问判定
    module/agent/
      {index,options,tools,to-pi-message}.ts          修改  收窄公开接口，保留 Pi 与工具适配
      {contracts,ports,runtime,lifecycle}.ts          新增  统一请求、端口、受理、收尾、停止
      {loop,recorder,metering,audit}.ts              迁移  主循环、流、工具配对、计量和诊断
      context/{build,providers,history,window}.ts    新增  节点展开、读取计划与可复用窗口
      context/{input-budget,compaction,summarize}.ts 迁移  原估值、切点与真摘要
      {registry,tool-batch}.ts                       新增  绑定、撤权、调用和中断
    module/session-detail/{index,routes}.ts          修改  组合 Agent、Thread、Session 公开信息
    domains/
      agents/{index,schema,service,repository,routes}.ts  新增  目录与不可变修订
      agents/operations/{import,delete,legacy-preset}.ts 新增  导入、引用保护与单向转换
      agent-ledger/{index,service,repository,entry,projection}.ts 新增  从 Session 提取执行存储及投影
      agent-invocations/{index,routes,repository,service}.ts 新增  统一应用入口与绑定、任务索引
      agent-invocations/operations/{submit,actions,settle,legacy}.ts 新增  装配、结果提交、边界翻译
      context/{index,session-messages,materials}.ts   修改  提供变量与资料，移除专用推理组装
      context/stages/{capture,activation,history,render,assemble}/ 迁移  通用部分上移，移除重复拼装
      worlds/agents/{definitions,providers,read-materials,actions}.ts 新增  世界贡献和工具实现
      worlds/{types,service,repository,routes}.ts     修改  推荐 Agent、版本和引用
      worlds/operations/{import-world,export-world}.ts 修改  版本化声明和映射
      sessions/{schema,types,repository,service,projection,routes,run-query}.ts 修改  只持业务绑定与视图
      sessions/{entry,run,transcript}.ts             迁移  通用校验、计量、回放归 ledger
      sessions/operations/create.ts                  修改  业务会话、Thread、开局和状态同事务
      state/{service,patch}.ts                       修改  复用校验和源状态版本检查
      state/operations/apply-proposal.ts             新增  处理普通任务结果
      plugins/{package,archive,service,routes}.ts     修改  声明校验、权限和启停
      plugins/operations/install.ts                  修改  Agent 导入、冲突与来源
      plugins/agents/{contributions,resources}.ts    新增  受限变量、定义和资源读取
      settings/{types,repository,service,routes}.ts   修改  默认 Agent 与引用
      initialize/index.ts                            修改  初始化新目录，清除隐式预设重置
      models/operations/test-model.ts                修改  走统一无目标请求
      capabilities/{index,routes,caller}.ts          修改  保留媒体与共用主体校验
      capabilities/{agent,agent-log,request,run-state-update}.ts 删除  移除第二执行器与特例
      narrative/                                    删除  已提取执行、工具、日志和路由后退役，测试迁移
      presets/                                      删除  引用和文档转换完成后退役，测试迁移
    shared/{events,transcript,turn-outcome,context-strategy,narrative-model}.ts 迁移  清理业务反向依赖
    infrastructure/
      database/{schema,workspace,connection}.ts       修改  新 DDL、版本与拒写检查
      database/migrations/v48-agent.ts               新增  离线源校验、复制、校验报告
      cache/index.ts                                修改  分离业务写保护与 Thread 活动许可
      events/event-hub.ts                           修改  提交后通知和授权订阅
      template-runtime/{worker.mjs,index.ts}         修改  通用受限变量和延迟文本槽
      initial-data/catalog.ts                       修改  初始定义与引用检查
    testing/agent/{fixtures,sql-trace,crash-worker}.ts 新增  对照夹具、查询跟踪、故障进程
    module/agent/*.test.ts、domains/{agents,agent-ledger,agent-invocations}/*.test.ts 新增  行为与存储门槛
    domains/{context,sessions,plugins,state,models,worlds,initialize}/*.test.ts 修改  保留原断言并补迁移
    infrastructure/database/{connection,migrations/v48-agent}.test.ts 修改/新增  版本与恢复演练
packages/
  sr-sdk/{package.json,src/agent-contract.ts,src/stage-contract.ts,src/stage/capabilities.ts} 修改  统一 SDK
  sr-sdk/src/{agent-definition,agent-events}.ts       新增  公开定义、事件与结果
  sr-sdk/src/preset-nodes.ts                         迁移  旧格式校验限定于转换边界
  sr-plugin-sdk/src/index.ts                         修改  版本化插件贡献声明
apps/web/src/
  {api,data,stage-frame-protocol}.ts、frame.tsx        修改  公开类型、桥接和调用限制
  app/ManagementData.tsx、main.tsx                    修改  管理入口与独立对话
  features/presets/ → features/agents/                迁移  库、编辑器、适配器、样式与状态
  features/agents/{AgentWorkspace,RunList,RunDetail}.tsx 新增  独立对话、记录和诊断
  features/sessions/{CreateSessionDialog,SessionConfiguration}.tsx 修改  绑定选择
  features/sessions/{creation,runtime-config,session-details}.ts 修改  配置和详情投影
  features/settings/SettingsPage.tsx、features/worlds/{WorldForms.tsx,api/worlds.ts} 修改  默认引用
  features/plugins/、i18n/                           修改  导入确认、冲突提示、三语文案
  stage-host/{commands,component-scopes,frame-commands}.ts、stage-host/StageHost.tsx 修改  统一桥接
  transport/{http,session-events,android}.ts           修改  传输和恢复
  transport/agent.ts                                 新增  统一提交、等待、取消、快照
apps/web/tests/{agent-workspace,agent-recovery,agent-compat}.test.mjs 新增  客户端回归
apps/web/tests/{stage-host,stage-frame,plugin-command,action-suggestions,session-usage,preset-menu}.test.mjs 修改  迁移断言
data/initial/manifest.json、presets/ → agents/          修改/迁移  默认定义清单、标准叙事、通用对话、状态提案
scripts/{bundle-runtime.mjs,session-stage.test.mts}    修改  打包清单及真实会话演练
scripts/migrate-agent.mts、scripts/verify-agent.mts    新增  显式离线命令和隔离验收
package.json                                         修改  测试及离线命令，无新增运行依赖
docs/runtime/{agent-runtime,agent-storage,agent-http,agent-migration}.md 新增  实际运行契约和恢复
docs/sdk/agents.md、docs/reference/agent-contributions.md 新增  SDK 与作者贡献规范
docs/README.md、README.md、AGENTS.md                   修改  实施后校正路线、命令与长期协作边界
```

涉及运行时的测试与代码在同一任务交付。历史测试中明确断言专用内部事件的部分，改为验证通用已提交事实、任务唯一性、无公开调度事件及业务结果，保留原并发、计量和异常断言。只改名或把失败测试移到不再被发现的目录均不算完成。
