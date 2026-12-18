# SR Agent Runtime 通用化重构方案

2026-12-18 · 评审稿 · 基线 `e449381c` · [实施与验收清单](tasks.md)

**目标是让同一份 Agent 定义在没有世界和会话时可以完整执行，绑定世界后可以确定性地补充资料，换一组能力则可以承担其他任务。** 新增业务时，变化应集中在业务提供者和装配处。消息顺序、历史解释、执行和结算由平台统一保证。

本稿基于根 [AGENTS.md](../../AGENTS.md)、[Server 约束](../../apps/server/AGENTS.md)、[产品定位](../../docs/product-positioning.md)、[运行契约](../../docs/runtime/server-narrative.md)、[预设](../../docs/runtime/agent-definitions.md)、[世界卡](../../docs/reference/world-card.md)、[舞台调用](../../docs/sdk/02-session.md)以及当前 Server、SDK、测试和相关代码历史独立制定。仓库未包含 `docs/product.md`，产品依据采用本次确认的 `docs/product-positioning.md`。未引用已有重构方案。下文的目标、拟议版本和接口均待确认。

## 1. 决策摘要

| 维度 | 判定 | 拟议边界 |
| --- | --- | --- |
| 数据库 | 涉及 | SQLite v50 → 拟 v51。修改 Entry 约束、引用与索引，保留 Session 物理归属、Run、Thread、检查点及 RunData 主键 |
| 架构 | 涉及 | 提取独立执行用例。Session 适配、历史存储、World 选择、模型传输分别归原领域 |
| 接口 | 涉及 | 新增服务端内部调用与只读扩展契约。保持 V1 HTTP、SSE、SDK、预设 JSON、世界卡与插件清单不变 |
| 依赖 | 不涉及 | 不新增或升级包。沿用已安装的 Pi 1.5.0 系列、Zod、SQLite、EJS 与 QuickJS |
| 安全 | 涉及 | 明确可信服务端代码的可见数据，保留调用资格复核、模板隔离、工具白名单和公开投影。不开放新的授权入口 |
| 兼容策略 | 涉及 | 建议离线复制转换，原库原版本保留。旧资料的采用证据不完整，保留旧重放语义并区分来源 |

范围包括三个推理入口、预览、开局与恢复的接缝、世界书和角色资料、工具显示、诊断、测试及实施后的文档。没有第三方插件注册协议、权限系统、开放 SDK、服务端插件环境、通用调度器、分支系统、独立 Agent 产品页或新业务实现。玩家的主线预设和模型仍由既有入口选择，独立任务不改会话配置。本轮不实施、建库或迁移。

### 建议评审时先确认的四件事

1. **独立执行的范围**。支持无绑定临时执行，也让正式执行核心接受独立 Thread 端口，以内存实现做完整契约验证。生产 SQLite 继续由 Session 持有 Thread。若本期就需要在生产中保存无 Session 的正式对话，需要另外确定归属、列举、删除和访问契约，不能伪造 Session 或把复合外键改为可空。
2. **上下文采用的证据**。建议在正文请求产生可持久化输出或取得有效响应时确认采用。受理、仅生成摘要、供应商拒绝都不足以证明采用。失败前的用户输入照常保留。第 5 节列出时序与成本。
3. **同一预设的工具范围**。建议区分未知工具、业务未授权的已知工具和已授权但当前目录为空。现有调用继续严格报错或按原规则省略。仅新增的内部任务可以显式收窄工具集合。
4. **历史升级**。建议保留 v50 全部可回放信息，用单独工具生成新工作区。老资料保持可回放，但不能补造当时的请求成功记录。编写转换工具与在目标环境运行分别授权。

## 2. 当前链路与重构依据

路径相对 `apps/server/src/`。代码历史中 `2da7b82c` 统一 Pi 消息和工具展示，`f3d9fdee` 分离 Thread 和流式执行，`b662dcfd` 引入多对话和滚动摘要，`9b480232` 把会话来源和世界工具移向装配层。以下以现行行为为准。

| 观察位置 | 已经解决的问题 | 本次需要拆开的职责 |
| --- | --- | --- |
| [路由](../../apps/server/src/domains/threads/routes.ts)、[执行用例](../../apps/server/src/domains/threads/operations/runs.ts) | 目标校验、受理顺序、互斥、临时并发、停止、关停和结算 | createRuntime 同时选择 Session 默认值、解析 Stage 与插件、检查调用方、驱动推理、发布会话事件，甚至为 RunData 解析命名空间 |
| [装配](../../apps/server/src/app/turn.ts)、[Provider](../../apps/server/src/domains/context/providers.ts) | 单次捕获 World、变量白名单、准备阶段可取消 | 现有 ContextProvider 实际提供变量，缺少会话时统一提前返回。装配层手动拼扫描文本，Context 负责资料去重和格式化 |
| [工具目录](../../apps/server/src/domains/agent/definitions.ts)、[World 工具](../../apps/server/src/domains/worlds/operations/tools/read-materials.ts) | 定义校验、调用期绑定、目录和可读范围同源、逐项校验 | 工具范围混在定义注册表中。execution scope 带插件和会话 ID，显示标签由 shared/transcript.ts 判断工具名 |
| [历史仓储](../../apps/server/src/domains/threads/repository.ts)、[解码](../../apps/server/src/domains/threads/entry.ts)、[建表](../../apps/server/src/infrastructure/database/schema.ts) | 有序追加、复合外键、批次、摘要边界、范围查询 | SQL 硬编码最近两轮、material、read_materials，约束限定资料种类。引用查询和消息回放各自过滤，容易对失效批次作出不同判断 |
| [消息组装](../../apps/server/src/domains/context/build-messages.ts)、[预算](../../apps/server/src/domains/context/input-budget.ts) | 固定成本、分页、滚动摘要、续调复用和预览 | 组装函数还掌握 Agent、密钥获取、摘要 I/O 和检查点。受理先写资料，固定成本判断在后，正文一次都没发也可能抑制下一轮命中 |
| [循环](../../apps/server/src/domains/agent/execute.ts)、[记录](../../apps/server/src/domains/threads/operations/record-run.ts)、[计量](../../apps/server/src/domains/agent/usage.ts) | Pi 续调、单次溢出恢复、乱序工具结束、部分输出、累计用量 | 临时记录有两套实现。进度与提交事实混用，工具开始时回查整轮。现有 checkpoint 仅在部分响应后推进，无法单独证明所有上下文是否被采用 |

**保留已验证的执行顺序。** 先准备再受理，受理事务完成才发回执，之后才做可能消耗模型费用的摘要和正文。把预算和摘要全部提前会改变停止、失败可查性和计费。仅将 material 改名也无法解决误去重与业务依赖。

### 三种调用和预览

| 入口 | 来源与选择 | 历史和副作用 |
| --- | --- | --- |
| run | 已有 Thread，显式值优先，再取会话配置。固定定义版本、模型和有效选项 | 写凭证、持久 Run、消息、摘要、工具、结算。JSON 返回 202，流式先 accepted，另有会话 SSE |
| execute | 显式已注册预设。绑定 Session 可以取其世界与模型，必须显式给出 Thread 才读取该历史。无 Session 显式模型 | 无写凭证、无持久 Run ID、不借 main、不记 Thread 用量。临时摘要与续调只在内存。工具自身已完成的业务副作用仍有效 |
| complete | 字面量非空消息数组，模型可来自会话。保持 system、user、assistant 的顺序和原文 | 仅模型传输、能力与选项检查、流、取消、计量。无定义、历史、模板、Provider、工具、自动摘要或溢出重试。无法保真则报错 |
| 预览 | 草稿、所选会话的 main、previewTip 最近已结算上界 | 同组装与预算，只生成声明，不绑定可执行工具，不调用模型。需要摘要时停在 needsSummary，零写入 |

开局是 Session 创建事务内写入的已完成 Run，允许仅 assistant，零用量。仍只在事务后发布 session.created，不模拟模型 Run。main 保护、附加对话删除、插件包任务只在有效绑定中解析、RunData 命名空间和版本冲突保持不变。

## 3. 目标结构与依赖方向

```mermaid
flowchart TB
    Routes["V1 路由与 SSE"] --> Host["会话执行适配器"]
    Host --> Select["Session 选择、调用资格、事件映射"]
    Host --> World["World 单次快照与能力绑定"]
    Host --> Store["ThreadService 与写凭证适配"]
    Store --> DB["SQLite 仓储"]
    Host --> Core["Runtime 执行用例"]
    Standalone["独立服务端调用"] --> Core
    World -.实现.-> Ports["变量、补充上下文、工具接口"]
    Store -.实现.-> Hist["按目标绑定的历史读写接口"]
    Core --> Hist
    Core --> Scope["Execution Scope"]
    Scope --> Context["Context 与消息分组"]
    Scope --> Tools["Tools 与调用绑定"]
    Context --> Ports
    Tools --> Ports
    Context --> Infer["Inference 与预算"]
    Tools --> Infer
    Infer --> Pi["Pi Agent Loop 与模型传输"]
    Core --> Recorder["Recorder 与生命周期"]
    Recorder --> Hist
    Direct["complete"] --> Transport["直接模型请求与共用计量"]
    Transport --> Models["模型传输"]
    Pi --> Models
```

- `domains/runtime` 负责一次执行从准备到收尾，包括读写端口的调用时机、取消、在途任务、通知顺序和恢复所需的事实。通过领域公开入口组合 Context 和 Agent。没有服务定位器、SQL、EventHub、StageBinding、Session 类型或业务工具名。
- `domains/agent` 保留 AgentDefinition、定义目录、Pi 适配及模型执行。把工具选择从定义目录分出，预算与推理放在同一执行侧。Context 只构造不可变消息分组和历史单元，不持有可执行工具、模型客户端或写入者。
- `domains/threads` 拥有历史与记录的持久实现，继续管理本产品 Thread、Session 复合键和事务。它将物理位置映射为通用历史位置，不向 Runtime 暴露会话表、写凭证或业务数据。通用 Entry、历史和引用的跨域值契约放在无上层依赖的 shared 叶子模块。
- 会话执行适配器保留在现有 `threads/operations/runs.ts`，负责本产品的调用规则，装配根注入 Session、World、模型和调用方解析器。RunData 调用资格改由宿主直接解析。World 只向宿主交付绑定好的提供者，不依赖执行循环。
- 独立调用只需传入已验证定义、模型句柄、输入、信号和显式能力。无历史时使用空读视图，无需伪造 Thread。需要连续执行时提供目标绑定，核心不区分 SQLite 与内存。禁止生产代码并行维护第二套执行循环。

### 3.1 内部契约草图

以下 TypeScript 表达职责和必填关联。只读类型对应运行时冻结的值或只读方法。模型连接、凭证、业务闭包、可写 Map 与数据库连接均不在扩展可见范围。

```ts
type Position = Readonly<{ threadKey: string, throughEntryId: string | null }>
type Origin = Readonly<{ runId: string, position: Position }>
type AgentTask = Readonly<{
  definition: AgentDefinition, model: ModelHandle, options: GenerationOptions
  input: string, signal: AbortSignal, origin?: Origin
  bind: (scope: ExecutionScope) => Bindings
  observe?: (event: ProcessEvent) => void
}>
type ExecutionScope = Readonly<{
  executionId: string, definition: AgentDefinition, model: ModelInfo
  input: string, signal: AbortSignal, history: HistoryReader, origin?: Origin
} & (
  | { mode: 'run', runId: string, position: Position }
  | { mode: 'execute' | 'preview', position?: Position }
)>

interface Runtime {
  start(task: AgentTask, target: FormalTarget): Promise<Receipt>
  execute(task: AgentTask, history?: HistoryReader): Promise<InferenceResult>
  complete(request: DirectModelRequest): Promise<InferenceResult>
  preview(task: AgentTask, history: HistoryReader): Promise<Preview>
  stop(threadKey: string, runId: string): void
  shutdown(): Promise<void>
}
interface FormalTarget {
  readonly threadKey: string
  acquire(runId: string): Lease
}
interface Lease {
  capture(): HistoryReader
  accept(expected: Position, user: UserInput, agentId: string,
         planned: readonly ContextSlot[]): Commit<{ receipt: Receipt, writer: RunWriter }>
  release(): void
}
interface RunWriter {
  saveSummary(cut: Cut, usage: Usage): Commit<Summary>
  saveAssistant(message: AssistantWrite, evidence?: Adoption): Commit<MessageRef>
  saveToolResult(result: CheckedToolResult): Commit<MessageRef>
  progress(usage: Usage, checkpoint?: Checkpoint, evidence?: Adoption): Commit<void>
  markStopping(): void
  settle(outcome: Outcome, usage: Usage): Commit<Settlement>
}
```

1. `threadKey` 是宿主提供的稳定、无碰撞、不可解释的目标键。当前映射用完整二元组的规范编码，不能只用 main。位置中的 null 表示已绑定空历史，缺少位置才是未绑定。Run ID 按次生成，临时 executionId 不作为持久 ID 对外返回。origin 只由内部调用者传入，描述来源，不能改变本次写入目标。
2. 宿主在同一同步调用段内解析目标、资格、定义与模型，提供**延迟捕获**的 bind 工厂。正式调用在捕获 tip 和业务快照前 acquire，在第一次异步等待前由宿主工厂绑定来源。工厂只向下游分发裁剪后的视图。Lease.accept 由宿主复核资格，临时执行由宿主在准备完成后同样复核，失效即拒绝。预览取已结算上界。模型凭据仍由模型域按请求获取。
3. 每次调用创建独立 Pi Agent、估算缓存、工具绑定、计量器和 Recorder。跨能力共享的数据由提供者工厂在本次调用闭包中捕获，例如 World 的选择结果、只读变量与目录。并行读取相同记录可共享本次 Promise，取消和结束时释放。没有任意键值全局缓存或可写的 scope.data。
4. `Lease` 的写入凭证封装在适配器内。accept 校验原 tip 和持有者，事务返回绑定本 Run 的 writer。writer 只公开保存摘要、确认采用、记录输出、提交结果、进度、停止标记、结算，不能更换目标。会话 touch 由同事务的适配器执行。临时 Recorder 仅分配局部 ID 并维护批次。直接请求只共享生命周期、传输和计量。
5. Agent 注册表服务可继续列出定义。扩展元数据目录只列可插入变量路径、工具 ID，枚举不读业务值。调用时固定参与集合，卸载影响新调用，正在运行的取消与资源释放按所属调用处理。当前插件调用在异步准备后仍须复核资格，不扩大停用后的可用范围。

## 4. History 与 Reference

**Thread** 表示有序连续历史，**Run** 表示一次执行，**Entry** 表示带稳定 ID、前驱、顺序和时间的记录。执行的流式增量、模型请求次数、玩家看到的气泡与 Entry 都无一一对应关系。保持线性 tip 和父链，不增加树状分支。

| Entry | 保存的事实 | 模型恢复 |
| --- | --- | --- |
| message | 原生 Pi user、assistant（含 toolCall）、toolResult，原有状态、部分展示补片、批次归属与展示元数据 | 按原消息恢复，保留供应商额外字段。无效调用批次从有效历史排除，展示补片不伪造模型输出 |
| context | 已渲染的最终字面文本、贡献来源与引用，位于本轮 user 前。记录的采用状态见第 5 节 | 统一转换为 user 角色的补充消息，永远不再执行模板或调用原提供者。不投影为用户发言 |
| compaction | 摘要一次，coveredThroughEntryId、firstKeptEntryId、可选 retainedInputEntryId、tokensBefore | 只用上界内最新有效摘要及未覆盖单元。扩大预算不展开旧摘要，覆盖不删除原始历史 |

```ts
type Reference = Readonly<{ namespace: string, key: string }>
type RefHit = Readonly<{ entryId: string, runId: string, ref: Reference }>
interface HistoryReader {
  readonly position?: Position
  effective(): { summary?: Summary, units: Iterable<HistoryUnit> }
  recentTurns(n: number): readonly DialogueTurn[]
  run(id: string, page: PageRequest): Page<HistoryEntry>
  entries(page: PageRequest): Page<HistoryEntry>
  effectiveReferences(keys: readonly Reference[]): readonly RefHit[]
}
```

### 4.1 四个视图共用一份事实

- 完整执行记录由 entries 和 run 按目标、上界、游标和数量读取，包括已摘要内容及状态。游标校验所属目标、位置、方向和 Run。指定 Run 不能越过上界。非完整批次允许出现在原始记录分页中。内部读取只返回不可变投影，不交出 SQL 或写方法。
- effective 为可重放模型历史，独立迭代器每次从同一位置开始，分页拼成完整单元。一次调用的扩展不能耗尽主组装迭代器。recentTurns 按 Run 序号倒取 N 个后正序，只取范围内 user/assistant 可见正文，包含开局与有效的部分展示，保留消息边界。该窗口独立于摘要，N 由消费者选择，0 不读库。
- 玩家历史继续使用 threads 的 Run 查询与 ToolView，仅展示既有消息、允许的思考和工具摘要。排除 context、压缩记录、内部引用、原始详情和密钥。诊断视图读取用量、最近 checkpoint、失败节点和阶段，不回载全量消息。诊断不得反过来决定可重放性。
- 无历史绑定时读视图为空，不访问 Thread。已有 Thread 在多次异步分页中发生删除重建时，按原锚点的稳定 Entry ID 复核，失效终止读取，禁止跟随同名新目标。空上界始终返回空。已完成取数的临时推理无需阻止删除。

### 4.2 可重复读取与范围

捕获上界时确定最新摘要、保留输入区间和尾部区间。活动 Run 可能原位更新 streaming 行并改变上下文采用状态，仅记录 seq 不足以冻结历史。绑定 execute 沿用当前 tip，捕获可变尾行的字面快照、活跃 Run 的采用状态与未闭合批次边界。分页只查稳定区间，尾部使用捕获值，不将未配对工具发给模型，不凭后续写入补齐。当末尾处于未闭合批次，模型视图截在该批次前，原始记录与关键词窗口仍可读当时可见文本。将此并发边界作为显式验收项，禁止改成只读上一已结算轮。预览仍取 previewTip。禁止在等待模型时持有 SQLite 游标或事务。

保留每页最多 64 行、累计约 256 KiB 后结束的策略，单条大消息允许独占一页，跨页单元不能拆开。最近 N 轮走 runs 的目标序号索引和 idx_entries_run，读取仅限这些轮次。完整恢复成本随未压缩尾部增长，内存主要由窗口、当前页和最大不可拆单元决定。无可用摘要的首次长历史需顺序扫描，不承诺常数时间。

### 4.3 引用归属

来源 source 是提供者在本次绑定中的稳定标识。Reference 是业务选取的精确二元组，两个字段均非空、按字面比较。允许多个来源使用同一引用，允许同一结果多次出现相同引用。Runtime 不解释版本、合并身份或抑制注入。查询按候选键分批，空集合不读取，命中返回出处。World 自行映射为集合。

建议将通用引用数组唯一存于 Entry 的 `ext_data.refs`，工具结果只在成功且校验通过时允许非空引用。使用覆盖目标、seq 的部分索引限定存在引用的行，以 json_each 批量展开 refs，与候选键精确匹配。SQL 先限定有效区间和状态，不拉取正文到应用层，不扫描压缩前缀。成本与有效区间中带引用的记录及引用数相关。若压测显示窗口内大量引用构成瓶颈，再评估独立关系表，首期不维护第二份索引事实。

引用和消息使用同一套区间与批次有效性规则。范围为保留输入组与有效尾段的并集，排除已覆盖正文、未采用内容、无效或未闭合批次、失败与中断结果。成功工具结果提交即构成历史事实，即使下一次推理取消也可去重。摘要文本不继承被覆盖的 refs。通过逐条从 effective 取 refs 的测试预言与优化查询对照，防止 SQL 与解码规则偏离。

## 5. 受理、采用与恢复

**采用是 Runtime 能提供证据的本轮正文使用事实。** 远端是否逐字处理了提示词无法从本地证明。首次正文的可保存输出、有效工具请求，或正文流返回 stop、toolUse、length 时已有的成功响应证据，均可确认本次实际发送集合。只有计费、打开流、收到错误或执行摘要均不够。遇到只有异常尾包且没有可保存输出的情况，按未确认处理。继续保留现行 checkpoint 推进条件，两者不互相推导。

```mermaid
sequenceDiagram
    participant A as 宿主
    participant R as Runtime
    participant H as Thread 写入适配
    participant B as 已绑定能力
    participant P as Pi 与模型
    A->>R: 目标、定义、模型、输入和绑定
    R->>H: 获取凭证并捕获旧位置
    R->>B: 一次准备变量、贡献和候选工具
    R->>A: 复核调用资格
    R->>H: 事务受理 Run、位置和用户原文
    H-->>R: 回执与只属于本轮的 writer
    R-->>A: accepted 和创建事实
    R->>R: 预算、历史分页和分组
    opt 需要摘要
        R->>P: 旧摘要和完整前缀
        R->>H: 独立提交有效压缩边界及用量
    end
    R->>P: 冻结的正文请求
    alt 首次获得采用证据
        R->>H: 原子确认实际贡献和对应输出或进度
        loop 本轮工具批次
            P->>B: 执行已绑定工具
            P-->>R: 批次事件和有序结果
            R->>H: 保存已校验结果
            R->>P: 复用准备结果并重新核算窗口
        end
    else 未确认即失败或取消
        R->>H: 不提交补充正文及引用
    end
    R->>H: 收尾、一次结算、释放
    R-->>A: 提交成功后发布终态
```

### 5.1 为什么要保留稳定位置

受理事务要返回 userEntryId 和 tip，摘要可先于正文提交，firstKeptEntryId 可能正好指向本轮第一条补充内容。事后向 user 之前插入记录会改变前驱和序号。先写全部正文以后再删也会让并发读者见到错误引用。

**建议沿用现有 Entry 顺序，在受理时只预留 history 贡献的位置。** 每项一个 context 行，状态 pending，payload 为空对象，ext_data 仅保存 source。返回按贡献序号映射的稳定 ID，正文与引用只驻留本轮内存。temporary 永远不占位。首期所有有效贡献均为本轮固定成本，超限直接停止，禁止静默截断。无效、空白和业务已去重项在受理前排除。

| 场景 | 同事务事实 | 后续模型历史 |
| --- | --- | --- |
| 准备阶段失败 | 不受理，释放凭证 | 不改变历史 |
| 已受理，尚无正文证据 | 仅 Run、空位置和用户原文，可另有已成功摘要 | 看得到输入，看不到待确认的补充正文或引用 |
| 首次有证据 | 按该请求的实际贡献 ID，在首个有效 assistant 写入或被采纳的正文进度事务内将 pending 变为 adopted，写入最终 text 和 refs。未选中的位置置 unused | 仅采用项随 user 一起重放 |
| 预算不足、纯拒绝、准备摘要时停止或进程崩溃 | 结算或启动恢复将剩余 pending 变为 unused，保留输入和已付费用 | 空位置不产生任何消息、摘要内容或引用，下次可重新命中 |
| 已有输出后失败、工具续调取消 | 保持 adopted，不重复写入。保留部分输出，未完成调用按现行规则补齐 | 已采用内容只出现一次，不重做副作用 |

请求对象内部保存 `attemptId → 实际贡献 ID`，只有正文能触发确认。以目标、活动 Run、Entry 身份和 pending 条件执行短事务。重复确认同一集合无副作用，冲突或数量不符报持久化错误，中止后续调度。按首次证据统一处理流式和非流式返回，不能只监听 tool_execution_end 或根据最后一个 checkpoint 猜测。拒绝后重试只以得到证据的请求为准。失败终态保留每个未用位置一行空元数据，空间与该轮候选数量线性相关，不保存被拒正文。若改为受理即保存完整候选，写入更简单，但会持久化未使用内容并增加泄露面。

**物理边界与有效内容分离。** Context 位置与同 Run 的紧随 user 组成一个不可拆组。firstKeptEntryId 使用组首物理 ID，即便该位置最终 unused。边界校验、保留组重建和分页先认组，再仅渲染 adopted 或迁移保留项。覆盖终点只能是完整组尾。temporary 不能作为持久锚点。若同轮较早的工具批次已被压缩，按 retainedInputEntryId 恢复整组，再接未覆盖批次。下一次压缩将保留组与后继完整单元一起推进，不能让旧工具复活。校验上界、同目标、同轮、覆盖单调、合法首尾和工具闭合，损坏时报告历史错误。

## 6. 三个独立的扩展接口

```ts
type Contribution = Readonly<{
  text: string, retention: 'temporary' | 'history', refs?: readonly Reference[]
}>
type VariableView = Readonly<{ signal: AbortSignal, executionId: string }>
type ContextView = Readonly<{
  input: string, history: HistoryReader, signal: AbortSignal
  render: RenderBoundText
}>
interface VariableProvider {
  readonly id: string
  readonly paths: readonly string[]
  resolve(view: VariableView): Awaitable<VariableValues>
}
interface ContextProvider {
  readonly id: string
  contribute(view: ContextView): Awaitable<readonly Contribution[]>
}
interface ToolProvider {
  readonly id: string
  readonly toolIds: readonly string[]
  prepare(view: ToolViewForBinding, requested: readonly string[]): Awaitable<readonly Candidate[]>
}
type Candidate = Readonly<{ declaration: ToolDeclaration, bind: () => BoundTool }>
type Bindings = Readonly<{
  variables: readonly VariableProvider[]
  contexts: readonly ContextProvider[]
  tools: readonly ToolProvider[]
  allowedToolIds?: readonly string[]
}>
```

Bindings 是本次工厂交付的固定集合。各接口独立注册、按任务挑选、按调用绑定。每类内 ID 唯一，冲突在准备期失败。只传所需投影，**不将整个 ExecutionScope 交给每个提供者**。历史、输入只有获得相应视图的内部能力可读，不能从模板变量旁路访问。可信业务闭包负责捕获其只读数据。本期没有第三方代码执行授权。

### 6.1 变量和追加内容

- 现有变量 Provider 演进为 VariableProvider。VariableValues 包含结构化 JSON 值与可选的惰性模板字段描述，字段路径限定在该来源拥有的变量内。沿用保留字、重名和 JSON 校验，保留冻结、QuickJS 资源限制、独立 EJS 作用域和取消。只渲染启用指令，空白指令无消息，变量本身不入模。无 Session 的现行请求不自动执行会话来源，独立内部调用可以显式提供非业务变量。
- 先获得一次冻结的模板环境，随后贡献准备和工具声明可独立使用绑定的只读渲染函数。该函数只处理提供者交给它的模板，不接收历史或用户消息作为模板。保留常驻正文惰性求值、错误定位和同一数据源。World 选择与渲染不依赖哪个 Provider 先运行。
- ContextProvider 只交回文本、保留方式、引用。source 由绑定 ID 写入。严格拒绝 role、插入索引、替换或消息数组等额外字段。按绑定顺序和各自返回顺序拼接，不能按异步完成顺序排序，也不能按 retention 再分组。输出复制并冻结，空白丢弃，异常、超时、无效值在受理前失败。按 signal 中止等待，迟到结果不得再写入。
- 首次消息顺序固定为启用指令 → 已提交摘要 → 有效历史 → 本次补充 → 原始输入。随后追加当前工具交互。临时补充在本轮续调和安全重试中保持，不能进入持久摘要、checkpoint 或下一轮。execute 即使收到 history 贡献也只在本次内存生效。历史重放只用当时保存的模型文本，不能重新执行原模板。这里的重放不承诺还原旧模型响应或未保存的临时提示词。

### 6.2 工具供给、绑定和执行

1. **定义**描述稳定 ID、输入模式、执行方式、校验与展示函数。目录中可发现 ID 不表示任何任务自动获得该工具。保留现有 SRToolDefinition 泛型，业务上下文仍由 bindTool 闭包注入。
2. **当前可用**由宿主给定的来源与任务范围确定。先检查定义工具 ID 是否已知。已有路径保持未知或缺少所需来源报 INVALID_REQUEST，World 已绑定但目录为空则不声明。新内部任务可显式指定 allowedToolIds 子集，空数组禁止全部，不可增加预设未声明的工具。只解析有交集的来源，重复声明、名称错配或越界返回均拒绝。
3. **本次绑定**按预设顺序冻结声明与绑定工厂。例，同一个声明 lookup 和 send 的预设，用于只读分析时仅提供 lookup，用于交互时才可提供二者。任务允许集合由宿主决定。预览只读取声明，正式和临时执行各绑定一次。声明、预算、实际 Pi 请求和可执行表必须同源，续调重新携带同一声明。模型索取未绑定工具时不分派。
4. **实际调用**由 Pi 的调用和结果事件确定。仍由 Pi 校验参数和调度，SR 校验内容块、可序列化性、结构化结果、引用和展示字段，异常转为既有安全错误结果。一个结果可同时含模型 content、structuredContent、业务 details、通用 refs 和简短 display。结构化结果用于当次校验和消费，不承诺新增公开结构化历史。
5. 已安装的 Pi 在 `agent-loop.js` 的 createToolResultMessage 中保留 content、details 等字段，未自动搬运 structuredContent 或任意顶层自定义字段。将现有 display 回调扩展为纯结果投影 `project(result) → { display, refs }`。在 tool_execution_end 从完整成功结果取得投影并暂存，在 message_end 按批次核对并保存 Pi 消息与原业务 details，refs 只写 ext_data。失败、中断及 Pi 自行产生的参数错误走失败投影，不解析成功结构。World 可从校验后的成功 items 与冻结目录映射引用，无需将引用复制进 details。投影必须可确定地重算，若投影本身无效则停止并按未完成调用收尾，禁止为了显示重跑工具。
6. 工具调用以 `(runId, assistantEntryId, toolCallId)` 配对，另验 name、order、前驱和结果状态。允许跨批复用 ID，批内空或重复 ID 在分派前拒绝。并行完成可乱序，按 Pi message_end 有序提交，写入幂等比较包含 refs。保存助手调用时从绑定声明记录各项 label，重启时无需工具目录，最终显示取结果快照。利用写入回执中的 seq 和展示锚点生成进行中视图，避免每批 getRun 重读完整历史。

## 7. Inference 与 Budget

预算入口接收已准备消息分组、独立工具声明和模型能力。直接请求仍走 complete 自己的原文路径。复用现有 createInputMeter、selectCompaction、summarize、measuredStream、promptAgent 与 Pi prepareRequest，不增加第二个模型循环。

- 输出预留 O 取预设上限、模型 maxTokens、本次上限三者最小值。输入 I 取预设输入上限和模型窗口减 O 的较小值。非正值报错。按转换后的内容、UTF-8 开销、消息封装和实际工具声明估算，估算与供应商计量分开。
- 固定成本覆盖各条指令、工具声明、所有选中补充、用户输入和最新不可拆工具批次。先保固定项，再计算摘要与历史。保留现有约 90% 触发点、约 40% 尾段目标和摘要输出容量计算。软阈值不能拒绝合法的恰好装满。超限保留 fixed、boundary、summary 及 initial、continuation、节点开销和超额信息。
- 摘要只使用上份摘要和被选中完整前缀。按实际转义、序列化后的请求计算容量，必要时减少完整组数。不得摘要当前临时补充、半批工具或本次输入。摘要必须成功、非空、不含工具、有实际缩减且能放入剩余空间。每次成功立即提交压缩记录及用量，正文随后失败仍复用。失败不推进该次边界。
- 最新工具批次固定，前一完整批次可进入压缩候选。每次续调只处理新的已闭合批次、预算与摘要，不重新查库装配 World、执行全部 Provider 或重复绑定。按现行条件，只有当前被拒请求未公开正文、思考增量或工具且无其他失败和取消时，才允许一次强制压缩重试。复用被拒请求及已完成结果，无法缩减则失败。禁止重跑工具。
- 同一计量器累加正文、摘要、续调及重试，保留缓存统计和不完整标记。失败或取消保留已知用量。progress 与流结束的异步回调按请求序号归属，结算前处理已完成的计量回调，已中止的迟到回调不可覆盖后续进度。缺少报告标 complete=false。checkpoint 仍只存 compactionId、throughEntryId 与 diagnostics，指向本轮输入或闭合批次尾，不保存正文、整窗、提示词或摘要副本。

## 8. Recorder、Hook 与事件

```ts
type Committed = Readonly<{
  kind: 'run.accepted' | 'context.adopted' | 'message.committed'
      | 'compaction.committed' | 'run.settled'
  origin: Origin, entries: readonly MessageOrEntryRef[]
}>
type Commit<T> = Readonly<{ value: T, facts: readonly Committed[] }>
interface Lifecycle {
  observe(listener: (event: ProcessEvent) => void): () => void
  onCommit(listener: (fact: Committed) => void): () => void
}
```

Commit 只在最外层事务成功后交回。accept 的回执提供受理与输入事实，settle 同时带回中断收尾产生的事实。origin.position 表示该次提交后的目标上界，任务自身的可选 origin 表示触发它的来源，分别保留。监听器通过只读查询取得结果，通知本身不复制消息正文。

Recorder 是 Pi 事件与执行事实之间唯一的转换位置。正式和临时共用配对、增量与完成校验，差别由写入目标表达。忽略 Pi 推理前回送的历史，不重复记录。保留文本和推理各自偏移、最终快照、部分展示、隐藏思考过滤和 length 终止。已发布输出不得因重试被替换。

| 内部通知 | 发生时点与内容 | 失败和可见性 |
| --- | --- | --- |
| preparing、inference.started/finished、tool.started/finished、delta | 过程投影，含 executionId、请求序号、阶段、批次键和必要统计。阶段区分摘要、正文、直接请求和重试 | 只读 Hook，无返回控制权。临时仅发调用级过程，不产生持久事件 |
| run.accepted、context.adopted、message.committed、compaction.committed | 对应事务完成后发布。输入、最终或收尾部分助手消息、工具结果各按 Entry ID 标识。流式原位更新不冒充最终提交 | 传目标键、runId、entryId、序号和当时的历史位置。提交回滚无事件，重复结果无重复通知 |
| run.settled | 首次成功终态事务和释放凭证之后，含完成或停止、原因、最终位置、用量和是否恢复 | 订阅者可以按来源重新读取。不能把 stopped 当作完整成功。开局、恢复和正常完成须能区分 |
| execution.finished | 每次调用退出，含受理前失败、临时推理、直接请求、取消或存储失败 | 仅进程内收尾，不代表已结算。存储错误不能伪造完成 |

通过本次绑定的只读观察函数与服务实例的提交订阅接入，注册返回解除函数，按注册顺序分发不可变投影。通知不能获取凭证、改写消息、贡献上下文或同步阻塞事务。捕获同步异常与 Promise 拒绝，单独诊断，业务长任务由业务方自行接管。无持久队列、跨进程投递或恰好一次保证。提交后进程退出可能丢失通知，后续业务若需可靠消费，应按来源 Run 查询和业务幂等键补查。内部事件不直接扩大公开 SSE。

**停止和失败顺序**。外部断连、超时、目标 stop 和服务关停合成信号，按当前错误码映射。正式停止先校验完整目标并持久标 stopping，再中止。持锁到结算尝试结束，不允许停错 Thread。结算事务封存 streaming、补齐中断结果、清理待确认位置、写终态和累计用量、触碰会话。存储失败通知调用者并释放内存凭证，数据库未结算唯一索引继续阻挡新 Run。启动时逐 Run 独立事务，stopping 按 cancelled，其余按 server_shutdown，未知用量标不完整。重启不执行模型或重发工具。关停覆盖准备中、正式和全部临时调用，清理订阅、超时、控制器与临时缓存。已执行的外部副作用不可由 Runtime 回滚。

## 9. World 验收与变化推演

### 同一世界书在三个入口中的行为

```ts
// 宿主装配，捕获工厂只在目标和历史上界确定后求值一次
const snapshot = readSessionSources(services, session)
const world = bindWorld(snapshot, history, input)
return {
  variables: [world.variables],
  contexts: [world.mentions],
  tools: [world.readTools]
}
```

World 闭包把变量数据、命中序列和读取目录分开，变量对象不捕获输入。保留现有 settings 语言、玩家、开局、角色、世界书、资源与 global/session 状态来源。读取共享快照一次。按需目录和读取白名单来自同一次筛选，空目录不声明工具。无需预设显式声明上下文来源。

1. World 调用 recentTurns(2)，按顺序提取 user 与 assistant 可见正文，再附加原始输入。无 Thread 只用输入。即使最近两轮已摘要也扫描，不包含思考、工具结果、参数、摘要或自动补充。每个词在单条消息内区分大小写匹配，all 的各词允许分别命中不同消息，禁止跨消息拼接成一个词。保留 any、all、排除优先、禁用、never、同类 order 与原序。沿用世界书后角色的分组顺序。
2. always 只向指令提供变量。on_mention 确定性地筛选候选，即使指令和工具均为空也执行。World 为角色和世界书分别选择 namespace，例如 world.character 和 world.lorebook，key 为原 ID，不额外引入修订号。查询 effectiveReferences 后在 World 内按原身份去重，批量渲染新命中项，空正文不贡献。保留当前标签、转义层次与 user 角色。World 输出最终字面文本，Runtime 不解析标签。
3. on_demand 只有预设声明且业务允许才列入目录。沿用 read_materials 的顺序、重复 ID、不可用项、正文、结构化结果校验和展示。仅成功读取的每项返回与自动加载相同的身份。该去重规则抑制后续自动注入，不能据此篡改模型显式请求的工具结果。目录与正文读取缓存只在本次执行复用。
4. 本轮以准备开始时的有效引用去重一次。若后续压缩覆盖了原引用，本轮不重新扫描，下次准备才允许重新触发。移除 World 绑定后，使用独立预设依旧能恢复已保存内容并继续推理。显式依赖缺失变量或工具的旧预设仍按原契约报错。

**可复现实例**。第 1 轮提及 station，模型并行查 ledger 和 missing，只有 ledger 成功。存档应有一个 adopted context、原始输入、一个助手调用批次、两个有序结果和末尾回复。第 2 轮将三条都配置为同词命中，只有 missing 新注入。压缩覆盖前两条引用后，在新的准备中再次触发才允许重载。将同一试验改为 execute，模型输入应与从相同上界开始的 run 等价，数据库增量和会话事件均为零。complete 只发送显式消息。

| 场景 | 新代码和调用方式 | 需要注意的代价及移除方式 |
| --- | --- | --- |
| 世界书，本期落地 | World 工厂同时提供三类能力，宿主按绑定选择 | 一次快照、最近两轮、候选引用查询。解绑后旧记录仍可读，通用仓储和循环无 World 判断 |
| 长期记忆，仅推演 | 记忆模块用 ContextProvider 查询自己的索引，默认 temporary。需回放的事实才选 history，使用独立引用域 | 召回上限、时效和淘汰由记忆模块负责。关闭后停止召回，历史采用内容仍可恢复。无需新 Entry |
| 状态更新，仅推演 | 业务订阅成功 settled，按 origin 读取指定 Run，独立 execute，用状态域版本条件写回 | 校验来源位置和版本，去重、过期和重复通知由业务处理。取消订阅不影响结算。若要求必达需另议 |
| VN，仅推演 | 导演模块按来源 Run 读取已提交助手正文，选独立定义或直接模型请求，按 Run 保存演出 | 以来源 ID 和舞台生命周期拒绝迟到展示，切换舞台不改主线预设。无须增加 Runtime 事件类型 |
| 私聊，仅推演 | 业务绑定独立 Thread、联系人变量和受限工具，复用正式调用。无历史的小任务可用 execute | 并发按完整目标隔离，不默认借主线历史。卸载后由业务决定自有数据生命周期，保留通用历史 |

后四项只验证现有接口的表达能力，不注册监听器、不创建表、不改变默认插件行为。若新增业务仍需修改 Pi 循环、Entry 枚举、SQL 工具名或通用事件分支，验收不通过。

## 10. 持久化、兼容与恢复

### 新库结构建议

- 维持 application_id `0x53525632`，实现前核对下一未占用版本。当前 [workspace.ts](../../apps/server/src/infrastructure/database/workspace.ts) 检查文件头，[connection.ts](../../apps/server/src/infrastructure/database/connection.ts) 还比较完整 schema。不能只改 TypeScript 或版本号。世界表自己的 lorebook_json 仍归 World，清除的是通用历史表中的业务约束。
- entries.type 限定 message、context、compaction。context.role 为 NULL，status 为 pending、adopted、unused 或 legacy。pending 与 unused 的 payload 为空对象且没有 refs，adopted 与 legacy 的 payload.text 必须非空，均有稳定来源。legacy 只表达按旧历史保留且无法证明采用的记录，不作为新写入状态。非业务化的 ext_data.refs 可选，非空数组中的每项严格校验。保留既有消息字段、工具状态、批次唯一索引、单 user 索引、前驱、tip、摘要与活动 Run 约束。约束由 SQL 做形态检查，解码和写入时再验跨记录关联。
- 助手 ext_data 增加与调用顺序对应的可选标签快照，完成工具仍使用原 display。引用部分索引建议 `entries(session_id, thread_id, seq) WHERE json_type(ext_data,'$.refs')='array'`。对照 EXPLAIN 与实测扫描量决定是否保留。使用 ext_data 的索引查询不需要新增引用表。删除 Thread 或 Session 沿既有级联清理。
- 保持运行请求、响应和公开工具视图无新增字段。预览第 4 组与预算节点内部用 context，V1 输出映射回 materials，映射只在宿主契约层完成，包括失败结果、历史查询与 usage。持久化新诊断用通用键，旧键在转换时规范化。保留现有五组、字节统计口径及错误码。SDK 不公开任意消息注入、来源 Run、Hook、引用或写入权限。

### 建议只提供离线副本转换

| v50 来源 | 拟 v51 转换 | 验证 |
| --- | --- | --- |
| material 的 text 与单项 details | 仅在迁移模块按旧 renderer 将已存 text 转为带原标签和转义的最终消息，映射引用与 source，标 legacy | 对比原版实际重放字符串，包括实体、引号和换行。不得再次执行 EJS、读取新世界或补做关键词匹配 |
| 成功 read_materials 的 details | 迁移模块按旧校验提取成功身份，写通用 refs。保留原 Pi details 作为不可改写的历史载荷，后续查询只认规范化引用 | 核对结果个数、顺序、部分成功、批次归属，失败和中断无 refs。旧工具显示直接保留 |
| 其他 message、compaction、Run 与业务表 | 原样保留 ID、时间、序号、父链、tip、有效摘要边界、计量、命名空间、版本。仅对指定诊断节点名转换 | 逐目标比对重放、最近两轮、引用、可见历史、分页、用量与 RunData。保留未知 Pi 扩展字段 |
| 未结算或损坏的工作区 | 拒绝转换，报告精确目标及原因。未结算先在独立副本上由匹配旧版按原恢复流程处理 | 不猜测丢失工具结果，不重试外部副作用，不改动原库 |

**历史证据不足的取舍**。v50 接受的资料可能从未用于成功的正文请求。删除它们可能破坏原摘要锚点和去重。建议 legacy 参与原有回放与有效引用查询，但不发布采用事件，不宣称曾成功推理。这是长期历史读取语义。旧字段解释与工具名判断只存在于独立 v50 转换模块与夹具中，新库启动和正常热路径无双读、双写或自动升级。极端坏批次若旧引用与有效回放不一致，应列入差异清单并停止自动切换。

1. 实施后先用脱敏夹具和临时目录演练。真实环境须另获授权，停止写入，核查版本、application_id、表结构、空间、密钥依赖、活动 Run 和完整性。使用 SQLite 一致性备份或停机完成 WAL 检查点的快照，连同资源、配置和必要工作区文件保存原副本及校验清单。不得仅复制正在使用的主文件。
2. 转换工具只接受不同且未占用的目标目录。先在隔离路径以新 DDL 建空库，按依赖关系分批搬运，线程 tip 与 Entry 循环外键在可延迟约束的同一事务内闭合。保存 AUTOINCREMENT 高水位，处理二进制资源和相对路径，凭据沿现有安全存储边界，不输出明文。新库写入期间不得对外提供服务。
3. 执行 integrity_check、foreign_key_check、schema 精确比较及逐目标差异报告。用新程序重开副本，核对摘要恢复、工具去重和公开投影，在另一个测试副本验证续写与再次重启。失败则废弃未发布目标，重试从原快照开始，禁止覆盖已有目标。
4. 切换另行授权，先只读验收再恢复写入。放行前可停新版，切回旧程序和未动的旧目录。新库已有写入后不支持无损降级，须先冻结并保留两个目录，核对新增记录再决定恢复，禁止直接覆盖。没有历史保留需求时可选择新建空工作区，但不能将其作为默认升级。

## 11. 实施边界和验收

[任务清单](tasks.md)列出实施顺序、计划文件树、验证命令与回退点。文件拆分、私有函数命名、测试夹具、批处理大小可按测量结果调整。数据库版本及格式、采用判据、并发可见性、工具省略规则、旧记录解释和公开输出变化需先确认。未经确认不引入兼容桥、依赖、外部协议或数据写入。

基线已实测现有代码，不能代替目标实现验收。验收必须同时给出实际模型请求序列、持久化事实、公开视图、调用次数、异常后的再次执行结果与读取成本。通过单个无 Session 例子不能证明正式执行独立，成功输出也不能证明工具未重跑。
