# 01　Agent Native 核心架构与完整内存运行时

[总览](README.md) · [实施任务与验收证据](01-tasks.md) · [下一阶段 · SQLite](02-runtime.md)

**前置**　[00](00-workspace.md) 已完成 V2 独立工程与命令验收。当前实现和验收见 [M1–M3 记录](../../v2/docs/acceptance.md)。本阶段交付一个可在单进程中独立使用的通用 Agent Runtime。即使后续阶段全部移除，调用者仍能定义 Agent、选择模型、连续对话、执行工具、观察流式输出、取消、读取执行记录和核对用量。进程退出后数据丢失。

建议按 [使用方式](#1-怎样使用) → [核心契约](#3-定义与调用契约) → [一次执行](#5-执行流程) → [三次运行推演](#10-三次连续运行) → [验收](#11-验收矩阵) 阅读。文中的 TypeScript 是目标契约，示例使用本地模型夹具，不代表仓库已有可调用实现。

## 1. 怎样使用

### 1.1 启动与一次调用

应用启动时准备定义目录、用户模型配置、工具实现。组合根创建一个 Runtime。同一个 Runtime 可以托管多个 Thread。每个 Run 单独创建 Pi 循环上下文和取消信号。

```ts
const assistant: AgentDefinition = {
  id: "menu",
  name: "菜单助手",
  nodes: [
    { id: "guide", type: "template", role: "system", content: "根据菜单回答问题。" },
    { id: "past", type: "history", lastRuns: 4 },
    { id: "now", type: "input" }
  ],
  tools: ["lookup"],
  contextStrategy: { compression: "trim", maxHistoryRuns: 8 }
}

const model: ModelConfig = {
  id: "local", name: "本地测试模型",
  providerId: "fixture", modelId: "scripted", credentialRef: "fixture-local",
  config: { temperature: 0.4, thinkingLevel: "low", maxOutputTokens: 128 }
}

const lookup: ToolDefinition = {
  name: "lookup", label: "查菜单", description: "按资料 ID 查询菜单",
  parameters: {
    type: "object", properties: { id: { type: "string" } },
    required: ["id"], additionalProperties: false
  },
  async execute(args, scope) {
    scope.signal.throwIfAborted()
    return args.id === "menu"
      ? { content: [{ type: "text", text: "牛肉面 20 元" }], details: { id: "menu" }, isError: false }
      : { content: [{ type: "text", text: "未找到该菜单" }], isError: true }
  }
}

const runtime = createAgentRuntime({ agents: [assistant], models: [model], tools: [lookup] })
const thread = await runtime.threads.create()
const unsubscribe = runtime.subscribe(event => {
  if (event.type === "text.delta") console.log(event.text)
})

const first = await runtime.run({
  agentId: "menu", modelConfigId: "local", threadId: thread.id, input: "看看菜单"
})
unsubscribe()
const history = await runtime.threads.history(thread.id)
const record = await runtime.runs.get(first.runId)
```

`fixture/scripted` 只在测试组合根注册。它按指定顺序返回 Pi 模型流，真实执行 Pi 循环和本地工具。常规组合根将同一模型解析路径接到 Pi AI 的模型目录与流式传输，按 credentialRef 取凭据。禁止由请求选择测试传输。阶段验收不需要外部密钥和付费调用。

**可观察结果**　调用者收到一次终态结果。历史包含一组完整 Run。内部记录可核对四条消息和两次模型响应的用量。工具等待期间历史保持原样，观察者可以看进度。

### 1.2 首阶段的能力边界

| 01 必须在内存中完成 | 后续阶段增加 |
| --- | --- |
| 目录定义和临时定义共用校验，固定本次模型与工具 | 02 目录持久化、编辑、修订、凭据设施 |
| Thread 创建、单写入、成功历史、Run 终态提交 | 02 文件重开、重生成、回退、幂等提交与分页 |
| 静态模板、Input、Messages、History 按顺序展开 | 03 EJS、Provider、Summary、变量与渲染快照 |
| 真实工具绑定、参数校验、串行执行、重复调用、续调次数上限 | 04 工具别名、精细限额、窗口计数与压缩 |
| Pi 事件采集、流式观察、取消、失败收尾、已知用量合计 | 05 可恢复事件、完整性持久化、审计和故障恢复 |
| 进程内 API 与离线验证 | 06 HTTP、SSE 与独立构建验收。07–08 接 Web，09 起接入 World |

01 不建数据库，不做网络服务、后台任务、权限体系、旧数据兼容、客户端 SDK 或业务模块。内部使用 Pi 自带协议，不为未来能力预建插件总线、工作流引擎或通用中间件。

## 2. 谁负责执行

### 2.1 依赖与选择

| 依赖或模块 | 职责 | 边界 |
| --- | --- | --- |
| [Pi AI 1.5.0](https://github.com/earendil-works/pi/blob/v1.5.0/packages/ai/src/types.ts) | Model、Message、Usage、模型适配与流式协议 | 保留原生结构，供应商差异留在模型适配层 |
| [Pi Agent Core 1.5.0](https://github.com/earendil-works/pi/blob/v1.5.0/packages/agent/src/types.ts) | AgentContext、AgentTool、AgentEvent、AgentMessage、[runAgentLoop](https://github.com/earendil-works/pi/blob/v1.5.0/packages/agent/src/agent-loop.ts#L103) | 负责 Turn、工具调度、结果追加和自动续调 |
| [Pi Coding Agent](https://github.com/earendil-works/pi/blob/v1.5.0/packages/coding-agent/docs/session-format.md) | 参考会话分支、Entry 分型、压缩和统计 | 不作为运行依赖，不复制 JSONL、工作目录或 SessionManager |
| agent-server | Definition、配置、输入构建、工具装配、Run 受理、取消、记录与结算 | 对外只有 `agentRuntime.run()` 可以发起推理 |

**选择直接调用 runAgentLoop。** Pi 的 Agent 类会持有 AgentState，包括消息、模型、思考档位、可执行工具、生成中的消息、待处理工具 ID 和错误等。Server 要允许每次换定义、关闭历史、运行无 Thread 的临时任务。每次从本轮输入构建新的 AgentContext，可以避免上一次的消息和工具隐式流入下一轮。无需为 Thread 常驻一个 Agent，也不序列化 AgentState。

| 名称 | 生存期和用途 |
| --- | --- |
| Runtime | 随进程存在。持有目录、内存记录和活动执行索引 |
| Thread | 一段可延续的历史，保存当前采用的成功 Run。Pi 的 sessionId 仅是供应商路由或缓存提示 |
| Run | 从 Server 受理到唯一终态。准备失败可能没有任何 Pi Turn，工具续调也只占一个 Run |
| Turn | Pi 的一次助手响应及其关联的零到多条工具结果。用于定位调用，不单独保存实体 |
| Entry | 一条原生消息或后续的压缩记录。顺序由所属 Run 和 seq 确定 |
| 业务 Session | 09 才引入的配置与元数据，可关联多个 Thread。核心没有 sessionId 业务字段 |

### 2.2 内部依赖方向

```mermaid
flowchart TB
  App[组合根 createAgentRuntime] --> Runtime[运行协调 run]
  Runtime --> Catalog[解析定义与模型配置]
  Runtime --> Context[按节点构建消息]
  Runtime --> Bind[按定义绑定工具]
  Runtime --> Adapter[Pi 适配器]
  Adapter --> Loop[runAgentLoop]
  Loop --> Model[Pi AI 模型流]
  Loop --> Tool[已绑定的 AgentTool]
  Loop --> Sink[原生事件接收器]
  Sink --> Collect[识别本轮新增消息]
  Collect --> Store[内存记录]
  Sink --> View[只读进度通知]
  Runtime --> Finish[结算与终态提交]
  Finish --> Store
  Context -->|仅读取成功前序| Store
```

图中箭头表示调用与数据流。应用层选择目录、凭据解析和模型传输。运行协调只调用已装配的能力。Pi 适配器不查询 Thread、不解释业务变量、不直接提交终态。内存记录仅提供受理、追加、查询、终态提交等具体操作，02 按同样语义提供 SQLite 实现。

## 3. 定义与调用契约

下列类型在同一 TypeScript 作用域内阅读。公开调用只接收数据。函数只存在于服务启动时登记的工具和平台内部。

### 3.1 Agent Definition 与 Model Config

```ts
import type { AgentMessage, ThinkingLevel } from "@earendil-works/pi-agent-core"
import type { JsonObject, JsonValue, Usage } from "@earendil-works/pi-ai"

type PromptNode = { id: string, name?: string, enabled?: boolean } & (
  | { type: "template", role: "system" | "user" | "assistant", content: string }
  | { type: "input" }
  | { type: "messages" }
  | { type: "history", lastRuns?: number }
)

interface ContextStrategy {
  maxHistoryRuns?: number
  compression: "trim"
}

interface AgentDefinition {
  id: string
  name: string
  description?: string
  nodes: PromptNode[]
  tools: string[]
  contextStrategy: ContextStrategy
}

interface ModelConfig {
  id: string
  name: string
  providerId: string
  modelId: string
  credentialRef: string
  config: {
    temperature?: number
    thinkingLevel?: ThinkingLevel
    maxOutputTokens: number
  }
}
```

| 配置 | 解析与校验 |
| --- | --- |
| id、name、description | ID 非空且在所属目录唯一。name 用于显示，description 可省略。临时定义的 id 只作本次标识，不写目录 |
| nodes | 保留声明顺序，节点 id 在同一份定义内唯一。enabled 缺省为 true，允许重复节点类型，无固定节点和默认插入点 |
| tools | 工具名列表，可以为空。重复引用或缺少实现时拒绝，避免同名覆盖 |
| contextStrategy | 01 的 trim 只按完整历史 Run 数限制。lastRuns 与 maxHistoryRuns 均为非负整数，取已配置上限中的最小值，零表示不取，均省略表示不按条数裁剪 |
| providerId、modelId | 共同定位 Pi Model。配置 id 供请求引用，同一模型可以有多份配置。找不到模型或不支持所需能力时给出具体原因 |
| credentialRef | 引用平台管理的凭据。仅在模型传输侧解析，缺失时禁止发起请求。密钥不进入 RunScope、事件、错误、提示词或保存的配置 |
| config.temperature | 有限数，按模型支持范围校验，0 必须保留。省略时不传 |
| config.thinkingLevel | 采用 Agent Core 的档位类型。显式 off 或未设置时不传 Pi AI 的 reasoning，其余映射到 reasoning。无法满足明确档位时指出配置不支持 |
| config.maxOutputTokens | 正整数，不超过模型输出上限。映射到每次请求的 maxTokens。不能作为整轮累计额度 |

启动时校验目录键、节点结构、模型参数和工具声明。受理时取得独立的定义与配置副本，并固定工具引用到收尾。每次续调使用同一绑定。具体连接能力、凭据和有效消息在受理后检查，失败保留 Run。03、04 增加的字段在支持前显式拒绝，不能默默忽略。

### 3.2 工具与本次执行环境

```ts
type Schema = JsonObject & { type: "object" }
type ToolDisplay = { title: string, mode: "compact" | "expanded" }
type ToolResult = {
  content: Array<{ type: "text", text: string }>
  details?: JsonValue
  isError: boolean
  usage?: Usage
}

interface PublicModelInfo {
  id: string
  name: string
  providerId: string
  modelId: string
}

interface RunScope {
  runId: string
  threadId: string | null
  previousRunId: string | null
  input: string
  agent: Readonly<AgentDefinition>
  model: Readonly<PublicModelInfo>
  data: Readonly<JsonObject>
  signal: AbortSignal
}

type ToolExecutor = (
  args: JsonObject,
  scope: RunScope & {
    assistantEntryId: string
    callId: string
    turnIndex: number
    position: number
  }
) => Promise<ToolResult>

interface ToolDefinition {
  name: string
  label: string
  description: string
  parameters: Schema
  execute: ToolExecutor
  display?: ToolDisplay
}
```

- name 为定义引用和模型调用的名称。01 要求当前工具名可直接用于目标模型，04 再增加稳定 ID 到短名的映射。label 与 display 只供展示。parameters 使用对象形式的 JSON Schema，禁止远程引用。
- 调用前复制冻结普通数据，保留可响应取消的 signal。scope.input 缺省为空串，Input 节点仍根据请求中是否有实际内容决定是否展开。scope.data 是当前 Run 初始只读值，无自动继承。模型公开信息的 id 是配置 ID。
- assistantEntryId 与 callId 定位一次调用，turnIndex 从 1 开始，position 是本条助手消息中工具调用的从 0 开始的序号。两个工具同参调用各自执行。实现拿不到 Runtime、原始凭据、数据库写入句柄或控制续调的开关。
- Pi AgentTool 负责执行适配。content 为模型可见的结果，details 为程序详情，缺省时适配为 undefined。isError 是工具结果状态。usage 只允许工具自身确实发生的独立消耗。普通查询不填写，不能附加子 Run 的用量。01 的工具输出只生成文本，原生图片块仍可随已有 Pi 消息往返。

### 3.3 唯一推理入口与只读观察

```ts
type InputMessage = { role: "system" | "user" | "assistant", content: string }

type AgentRequest = {
  modelConfigId: string
  threadId?: string
  input?: string
  messages?: InputMessage[]
} & (
  | { agentId: string, definition?: never }
  | { definition: AgentDefinition, agentId?: never }
)

type RunStatus = "running" | "completed" | "failed" | "cancelled"
type UsageStatus = "complete" | "partial" | "unknown"

interface AgentResult {
  runId: string
  status: Exclude<RunStatus, "running">
  text: string
  usage: Usage | null
  usageStatus: UsageStatus
  error: string | null
}

type RuntimeNotice = { runId: string, threadId: string | null } & (
  | { type: "run.created" }
  | { type: "text.delta", turnIndex: number, text: string }
  | { type: "tool.started" | "tool.ended", assistantEntryId: string, callId: string }
  | { type: "run.completed" | "run.failed" | "run.cancelled", usageStatus: UsageStatus }
)

interface AgentRuntime {
  run(request: AgentRequest): Promise<AgentResult>
  cancel(runId: string): Promise<RunStatus>
  subscribe(observe: (event: RuntimeNotice) => void): () => void
  threads: {
    create(): Promise<Thread>
    get(id: string): Promise<Thread | null>
    history(id: string): Promise<RunRecord[]>
  }
  runs: { get(id: string): Promise<RunRecord | null> }
}

declare function createAgentRuntime(options: {
  agents: AgentDefinition[]
  models: ModelConfig[]
  tools: ToolDefinition[]
}): AgentRuntime
```

| 操作 | 行为约定 |
| --- | --- |
| run | 只允许 agentId 与 definition 二选一，必须指定 modelConfigId。threadId 与定义来源互相独立。不接受模型参数、执行函数、回调、历史开关、持久化或结算选项 |
| input、messages | input 是当前用户提交，messages 是仅供本次使用的补充文本。拒绝调用者伪造 usage、toolCall、toolResult、thinking、工具声明或完整协议消息。节点决定哪些内容进入模型 |
| cancel | 用 run.created 通知中的 runId 取消，无需等 run 的 Promise 完成。接受取消意图后可以先返回 running，最终以 AgentResult 为准。重复命令幂等，已终结则返回原状态 |
| subscribe | 进程内只读观察。取消订阅不取消执行。事件复制后发出，隔离监听异常，不等待观察者作决定。01 不保证断线回放，05 才持久化事件 |
| threads、runs | get 查无返回 null。未知 Thread 的 history 和未知 Run 的 cancel 明确报不存在。history 返回成功链正序，运行中可按 runId 查询已落入内存的记录。返回副本，外部不能篡改底层状态 |
| AgentResult | 仅在终态提交后返回。成功时 text 为最后一条完成回答的所有 text 块按原顺序拼接，排除中间工具说明、Thinking 和工具输出。失败或取消时 text 为空，已生成内容仍可在内部记录核对 |

这里的 runs.get 与 history 面向受信任的进程内调试和测试，包含协议消息。05、06 对外查询必须先生成公开视图，不能把 RunRecord 直接作为 HTTP 或 SSE 载荷。进度文本是暂态，最终结果替换暂态，不能拼成第二份答案。

## 4. 内存记录与所有权

```ts
interface Thread {
  id: string
  headRunId: string | null
}

interface Run {
  id: string
  threadId: string | null
  previousRunId: string | null
  agentId: string | null
  modelConfigId: string
  status: RunStatus
  data: JsonObject
  usage: Usage | null
  error: string | null
  createdAt: number
  completedAt: number | null
}

interface EntryBase {
  id: string
  runId: string
  seq: number
  timestamp: number
}

type MessageEntry = EntryBase & { type: "message", message: AgentMessage }
type CompactionEntry = EntryBase & {
  type: "compaction"
  summary: string
  firstKeptEntryId: string
  tokensBefore: number
  usage?: Usage
}
type Entry = MessageEntry | CompactionEntry
type RunRecord = { run: Run, entries: Entry[], usageStatus?: UsageStatus }
```

| 字段 | 含义与不变量 |
| --- | --- |
| Thread.id、headRunId | 历史标识与最后一次成功提交。新建时 head 为空。只有同 Thread 已完成的 Run 可以成为 head |
| Run.id、threadId、previousRunId | 每次受理分配新 ID。受理时冻结前序。首轮无前序，无 Thread 时两个关联字段均为 null |
| agentId、modelConfigId | 目录定义 ID 与用户配置 ID。临时定义用 agentId=null，保留本次有效定义副本，不能覆盖目录同名定义 |
| status、createdAt、completedAt | 受理即 running，只有一次终态。时间为 Unix 毫秒，运行中 completedAt 为空。先后顺序由引用和 seq 决定 |
| data | 每次新建空对象。本阶段无业务写入。02 才提供独立于结算的受控更新，不将前序 data 自动复制 |
| usage、error | 未结算时均为 null。终态保留已知用量，失败时记录可公开说明。usageStatus 是查询结果中的完整性标记，05 由终态事件提供 |
| Entry.id、runId、seq、timestamp | 唯一标识、所属执行、Run 内从 1 开始连续递增的顺序、记录时间。嵌套 message.timestamp 保留原值 |
| MessageEntry | 完整保留 Pi AgentMessage，包括响应模型、调用 ID、签名、停止原因、耗时与计量等可用字段。内部可回放，公开视图另行裁剪 |
| CompactionEntry | 04 才产生。summary 是节选，firstKeptEntryId 表示保留起点，无保留时指向本记录，tokensBefore 表示压缩前的窗口占用。仅独立产生用量时携带 usage |

### 4.1 三层类型不能混用

| 层次 | 判别字段 | 例子 |
| --- | --- | --- |
| 记录类别 | entry.type | message、compaction |
| 消息角色 | message.role | system、user、assistant、toolResult |
| 消息内的内容块 | content[i].type | text、image、thinking、toolCall。按角色限制，user 与 system 也可能直接使用字符串 |

同一条 AssistantMessage 可同时含正文、Thinking 与多个 ToolCall。ToolResultMessage 是独立消息，toolCallId 对应调用块的 id。工具、思考和模型请求不各建一套记录。01 只接收 Pi 的四个标准角色，未注册的扩展消息在进入 Pi 前给出诊断。

### 4.2 数据在何处保存

内存实现只需要定义、配置和工具目录，Thread、Run、按 Run 排序的 Entry 集合，以及活动 Run 的取消控制器与 Thread 占用索引。活动对象临时记录 turnIndex、当前助手 Entry、待配对调用、计量来源与首个致命错误。终态后移除活动对象，保留查询记录和已脱敏的有效配置。不得保存执行函数、信号、模型客户端或密钥到可序列化记录中。

| 操作 | 必须同时满足的条件 |
| --- | --- |
| 受理 | 同步检查 Thread 空闲并占用，固定 head 与目录版本，创建 Run 和取消控制器。不得在检查与占用之间 await |
| 追加 | 仅对 running 的当前执行写入，按本次新增消息的身份分配一次 seq。输入、消息和工具结果各有唯一来源 |
| 提交 | 在同一不可打断的操作中确认仍为 running，写终态、usage、完整性、时间与错误，按成功条件推进 head，释放占用。再通知观察者 |
| 读取 | 对象按值返回，禁止外部写穿。只读历史从固定 head 回溯 previousRunId，取各组 seq 正序，再按组从旧到新返回 |

一个 Thread 同时只接收一个 Run。相同 Thread 的第二个请求在受理前报冲突，不排队、不创建失败 Run。不同 Thread 和独立任务可并行。01 不做多进程互斥、重生成、分页与请求幂等，02 将上述不可打断操作替换成短事务。

## 5. 执行流程

```mermaid
sequenceDiagram
  participant A as 应用
  participant R as Runtime
  participant S as 内存记录
  participant P as Pi Loop
  participant M as 本地模型流
  participant T as lookup
  A->>R: run(request)
  R->>S: 校验引用、占用 Thread、创建 R1
  R-->>A: run.created
  R->>R: 解析配置、构建消息、绑定工具
  R->>S: 记录原始用户输入一次
  R->>P: runAgentLoop
  P->>M: 第一次请求
  M-->>P: AssistantMessage 含 toolCall
  P->>R: message_end
  R->>S: 追加助手消息并分配 Entry ID
  P->>T: 校验后执行
  T-->>P: AgentToolResult
  P->>R: message_end 含 toolResult
  R->>S: 追加结果并配对
  P->>M: 第二次请求含工具结果
  M-->>P: 最终 AssistantMessage
  P->>R: message_end、turn_end、agent_end
  R->>S: 保存回答、合计用量、提交 R1 并更新 head
  R-->>A: run.completed 与 AgentResult
```

### 5.1 受理前后如何区分

| 时点 | 处理 | 失败表现 |
| --- | --- | --- |
| 受理前 | 检查请求形状、定义二选一、目录键、临时定义结构、Thread 存在且空闲。对目录条目取同一时刻的快照 | 拒绝 Promise，给出字段或冲突原因，零 Run、零外部调用 |
| 受理 | 创建 Run，登记取消信号，有 input 时记录原文一次，随后发布 run.created。输入由受理记录器拥有 | 此后异常均有 runId。刚受理即取消也能定位 |
| 准备 | 校验有效模型与配置、解析凭据、构建作用域与节点、按引用绑定工具。每次异步返回后先检查取消 | 缺少工具、模型能力不匹配、节点输出为空等返回 failed。确认未出网且无工具消耗时用量为零 |
| 执行 | 调一次 runAgentLoop，按事件逐条追加可回放消息。Pi 自行调用工具并继续推理 | 记录已完成事实，致命错误阻止新的外部操作 |
| 收尾 | 等待循环和必要的内部记录处理，判定终态、汇总计量、提交，清理活动资源 | 受理后的模型或工具失败返回终态 AgentResult。不得把失败变成一次新的 run |

受理前确定的是定义与配置的身份和结构，受理后解析实际模型连接与可执行能力。校验通过不代表必然能成功推理。调用者不能控制重试、错误降级或是否记录。

### 5.2 节点如何生成消息

1. 遍历启用节点，保持顺序。每个节点在本轮只展开一次。构建器保留消息区间及来源，用于区分模板、输入、补充和历史。该信息只留在本轮内存，不写入 Pi 的消息内容。
2. template 将文字按 role 构建协议输入。01 只支持静态文本，遇到 EJS 标记提示需要 03，不把未渲染模板发给模型。assistant 示例由适配器填充所需协议元数据，示例的占位用量不参与统计。
3. input 插入实际用户原文。未提供或为空时不补假消息。原文只记一次，即使节点重复引用或本次定义没有 Input。重复 Input 只影响模型视图。后续 History 若读取该 Run，能读到当时提交的原文。
4. messages 依次插入补充文本，作用域仅为本次 Run。它们不自动变成用户历史。没有 Messages 节点时不发送，不能借其传递生命周期或工具配置。
5. history 从冻结的 previousRunId 开始，按约定数量取最近完整组，再还原正序。一次构建可复用同一批历史读取。无 Thread、无前序、上限为零时展开为空。没有启用 History 时对历史消息仓储零读取，受理读取 Thread 元数据不算加载历史。
6. 空输出或指定模型无法接受的角色组合须在出网前失败，尽可能给出节点 ID。不能自动插入 user、移动 system、拼接缺失的工具结果或隐式附加历史。最小示例的首轮消息为 system、user。

01 不开放写入持久系统指令的入口。动态 system、历史示例和 Pi 合成的工具变更只服务于本次上下文。原生系统指令夹具仍保留 content 与 sections，旧工具声明不能重新启用未绑定的工具。03 补全按来源恢复规则。

### 5.3 按实际 Pi API 执行

本阶段固定一种调用方式。将节点展开后的有序消息全部放入第一个参数 prompts，第二个参数的 messages 为空。这样保留任意节点顺序，避免把历史放在两个参数中重复发送。使用启动时装配的 StreamFn，显式传递 AbortSignal。

```ts
import { runAgentLoop } from "@earendil-works/pi-agent-core"
import type {
  AgentEventSink, AgentLoopConfig, AgentTool, StreamFn
} from "@earendil-works/pi-agent-core"

async function executePiLoop(
  prompts: AgentMessage[],
  tools: AgentTool[],
  config: AgentLoopConfig,
  collect: AgentEventSink,
  signal: AbortSignal,
  stream: StreamFn
) {
  await runAgentLoop(prompts, { messages: [], tools }, config, collect, signal, stream)
}
```

| 适配位置 | 01 的约束 |
| --- | --- |
| config.model、temperature、reasoning、maxTokens | 绑定固定模型和已验证生成参数，所有 Turn 相同。省略的选项不强行填默认值 |
| config.convertToLlm | 对已校验的标准消息做模型视图投影，保留调用与结果配对，工具私有 details 不进入请求。原始记录不变。不得在此重新读历史或触发推理 |
| config.prepareRequest | 在每次实际模型请求前标记输入回放结束，检查取消、轮数和协议完整性。04 在这里接入窗口预算。不能把一次回调直接算作已收费请求 |
| config.toolExecution | 明确指定 sequential。Pi 校验参数并负责工具循环。工具执行适配器在调用业务函数之前复核信号、调用身份和剩余额度 |
| config.finishTurn | 使用 Pi 正常续调判断。遇到平台致命错误或取消时阻止下一轮，不强制追加空的模型请求 |
| stream | 真实 Pi AI 或本地固定流。临出网再检查平台停止标志，停止时返回协议允许的错误或中止流，不触发远端请求。以传输边界标识真正尝试过的调用 |
| collect | Runtime 自己的异步接收器。完成必要的记录工作后才返回，外部监听不参与这个等待。不得在 agent_end 再遍历返回值写入 |

01 不开启 steering、follow-up、运行中更换模型或额外注入消息。若以后启用这些能力，须同步增加来源标记与输入重放测试。运行循环异常退出时也必须进入统一收尾。

## 6. Pi 事件如何成为执行记录

**关键边界**　Pi 1.5.0 对 prompts 也会发出 message_start 与 message_end，包括传入的旧 assistant、旧 toolResult 和新合成的 system。即使角色是 assistant，也可能只是在回放旧消息。

以本阶段的固定调用方式，第一次 prepareRequest 之前均为输入回放。它之后只采集本轮模型产生的最终助手消息和本轮工具结果。不开启额外输入队列。升级 Pi 时必须重跑第 10 节的输入与新增消息计数。

| Pi 事件或时点 | 内部动作 | 是否写 Entry |
| --- | --- | --- |
| 受理当前 input | 有原文时保存一条 UserMessage | 一次，独立于节点出现次数 |
| agent_start | 初始化本次循环状态 | 否 |
| turn_start | turnIndex 增一，开始新一轮跟踪 | 否 |
| 首次 prepareRequest 前的消息事件 | 对照已构建输入，忽略回放与合成声明 | 否 |
| message_start | 标记当前流式响应，准备暂态内容 | 否 |
| message_update | 只将真实 text_delta 作为暂态正文。保留 Thinking、工具参数增量的内部协议，不据此执行工具 | 否 |
| message_end，新增 assistant | 保存完成的原生响应，登记该助手 Entry 下的调用 ID 与顺序。检查重复 ID、整批数量和截断 | 一条助手消息 |
| tool_execution_start | 关联所属助手 Entry 和 callId，标记开始处理。该事件也可能发生在参数校验失败时 | 否 |
| tool_execution_update | 只更新暂态进度，不接受中间用量 | 否 |
| tool_execution_end | 标记工具阶段结束，等待最终标准消息。不能用它判定外部函数一定执行过 | 否 |
| message_end，新增 toolResult | 按所属助手和 toolCallId 配对，核对工具名与结果，保存最终结果 | 每次调用一条 |
| turn_end | 核对当前响应、配对结果与本轮已采集集合。不能再遍历 toolResults 追加 | 否 |
| agent_end | 记录循环结束信号，等待 runAgentLoop 返回。检查终止原因和未决调用 | 否 |

收集器按 runId、turnIndex 定位唯一助手响应，按 assistantEntryId、callId 定位工具结果。相同结束事实再次到达时忽略，身份相同但内容冲突时报告协议错误。不同 Turn 复用相同工具参数仍分别执行。禁止按文本、参数或时间戳去重。

**Thinking**　内部按 Pi 实际返回的块和签名保存，协议需要的字段参与续调。不要求所有模型都返回可读思考或 reasoning 细分。01 不向观察者公开思考原文、签名、删节块、工具详情或异常原文。05 才增加经可见性判定的 thinking.delta。

## 7. 工具执行与防止无限续调

工具在目录中只登记一次。应用在受理时确定本 Run 的操作对象，绑定时由工具闭包或已有 RunScope 中的标识定位该对象，续调沿用到收尾。禁止依赖进程全局的“当前对象”，也不允许模型用参数改选根目录或业务环境。通用工具无需额外绑定。AgentRequest、Thread 和 RunScope 不增加业务字段。

1. 只把 Definition 引用的实现转成 AgentTool。工具声明随模型输入发送，执行函数只在服务端存在。Pi 可以将工具声明合并到已有 system 或额外添加 system。两种情况都不得产生重复历史。
2. 在收到完整助手消息后，先保存助手 Entry，再登记调用。逐一核对本批 callId 唯一性与总数。若同批有歧义或超过硬限，先冻结整批，从适配器阻止实际执行，终止本次 Run。
3. Pi 完成名称与参数处理。未知工具、参数错误和可恢复查询错误返回标准错误结果，模型可在剩余轮数内修正。进入工具前再次校验 signal。应用异常先转成可公开的有限错误说明，库或凭据异常原文不能送模。
4. Pi 生成最终 ToolResultMessage，完整 content 才参与续调。工具结果的 details 和独立 usage 保留在内部记录。工具没有终止循环、切换模型或写 Run 的接口。
5. **阶段默认建议**　平台集中设置每 Run 最多 8 次模型请求和 32 次工具调用，04 沿用。数字是起始配置，调用方不可覆盖。计数按实际请求尝试和模型提出的调用分别控制，错误调用也消耗次数。达到上限仍需续调时以 limit_exceeded 结束，不发送第 9 次请求。04 再加时长、大小和总 Token 硬限。
6. 截断的工具参数即使能解析也不得执行。Pi 1.5.0 会为 length 响应里的调用生成错误结果，允许在剩余限额内重新请求完整参数。只有新完整调用可以执行。没有工具续调机会的截断正文按第 8 节失败处理。

01 验收工具均在进程内、支持取消。对于无法确定是否已产生副作用的工具，保留意图与已知结果，停止自动续调，不自行重试或宣称回滚。04、05 补全工具超时和中断审计。

## 8. 取消、失败与提交

```mermaid
stateDiagram-v2
  [*] --> running: 受理成功
  running --> completed: 最终回答完整且调用已配对
  running --> cancelled: 先确认取消
  running --> failed: 错误或不完整退出
  completed --> [*]
  cancelled --> [*]
  failed --> [*]
```

### 8.1 终态判定顺序

先检查是否已经提交，已提交则返回原结果。否则按下表从上向下判断。所有路径都保留已有消息和可确认消耗。

| 条件 | 处理 |
| --- | --- |
| 已接受主动取消，成功尚未提交 | cancelled。禁止新模型请求与新工具执行，head 不变 |
| 记录失败、循环抛错、超限、协议冲突、工具结果未决 | failed。保留第一条可定位原因，不用后续中止信号覆盖 |
| stopReason 为 error，或 aborted 但平台未接受主动取消 | failed。供应商自行中断不能冒充用户主动取消 |
| pending、deferred、无最终助手响应，或 toolUse 结束却没有后续完整回答 | failed。01 不承接异步批处理句柄 |
| 最终正文因 length 截断且没有后续完整回答 | 首版建议 failed，部分正文仍可查，不自动拼接、不进入成功历史 |
| 循环正常返回且最终为 stop，工具结果齐全，存在有效的公开文本 | completed。有 Thread 时更新 head，无 Thread 时只提交本 Run |
| 其他未满足成功条件的退出 | failed，给出原因。纯工具完成、无文本输出等其他结果形式暂不定义成功语义 |

### 8.2 取消的时序

下面的独立用例在工具开始处理时请求取消。先创建新的 Thread 以隔离其他并发任务。测试工具要显式等待信号，并在收到取消时结束等待。调用前已经标记取消时立即返回，断言不应依赖固定睡眠时间。

```ts
const isolated = await runtime.threads.create()
const stopListening = runtime.subscribe(event => {
  if (event.threadId === isolated.id && event.type === "tool.started") {
    void runtime.cancel(event.runId)
  }
})
try {
  const result = await runtime.run({
    agentId: "menu", modelConfigId: "local", threadId: isolated.id, input: "看看菜单"
  })
  // 在专用可暂停夹具中断言 cancelled、无第二次模型请求、已知 130 Token
  // isolated 的 head 仍为 null，首次调用的费用仍在 result.usage 中
} finally {
  stopListening()
}
```

- Runtime 创建并持有 AbortController。run.created 在登记之后发出。cancel 先设置取消意图，再传播到准备阶段、Pi 和工具。每个外部调用前复核，避免工具刚结束又发起新模型请求。
- 取消请求本身不提前释放 Thread。等待正在处理的受控操作返回或中止，记录已完成的事实，再统一结算。01 仅保证协作式取消，不能强杀任意不响应信号的进程内函数。
- 收到 agent_end 仍须等内部处理与终态提交。取消先被接受则取消获胜，成功先提交则之后的 cancel 返回 completed。重复通知不能覆盖已提交结果。
- 终态后释放活动索引、临时流缓冲和监听资源。查询记录仍在。失败或取消后下一次提交继承最后成功的 head，不带入未配对的消息。无 Thread 的任务遵守相同规则。

## 9. Usage 的原生结构和整轮合计

直接导入 Pi AI 的 Usage。下表列出全部字段。模型适配器负责供应商归一化和费用估算，Runtime 只聚合已经归属于本次执行的事实。

| 字段 | 语义 | 聚合 |
| --- | --- | --- |
| input、output | 普通输入、输出 Token | 分项求和 |
| cacheRead、cacheWrite | 缓存读取、写入 Token | 分项求和 |
| reasoning、cacheWrite1h | 可选的输出思考子集、1 小时缓存写入子集 | 只加实际报告值，全部缺失时省略。不能再加进总量 |
| totalTokens | 原生响应总量 | 逐份相加，保留与分项计算的差异 |
| cost.input、cost.output、cost.cacheRead、cost.cacheWrite | 各项费用 | 在同一计价单位内分别相加 |
| cost.total | 服务商总价或 Pi 目录估价 | 直接累计每条总价，不用分项之和覆盖账单 |
| cost.totalFromProvider | 可选，是否由服务商提供实际总价 | 有参与项且每一项均为 true 时才为 true。缺省按 false 处理 |

**归属算法**

1. 只读取本 Run 已采集的新增 Entry。按 Entry ID 排除重复处理。助手最终响应贡献自身 usage，工具最终结果仅在有自身 usage 时贡献，04 以后新增压缩记录可以有独立 usage。
2. 输入回放、流式片段、工具事件、重读历史和旧摘要均不参与。历史重新送模产生的输入由新响应报告。独立子 Agent 有自己的 Run，不能把子 Run 合计复制到父工具结果。
3. 将可信的 Usage 集合交给纯函数 `aggregateUsage(values: readonly Usage[]): Usage | null`，返回新对象，不修改原生消息。空集合先返回 null。由收尾逻辑结合已尝试的调用，区分未发生消耗、未知和部分已知。不能仅凭 Entry 数量或 Pi 自动合成的错误零值判断免费。
4. 终态时从已知集合重算一次，覆盖写入 Run.usage。01 在内存中保存完整性判定，05 将它写入终态事件。Run.usage 不扩展自定义字段，外部核账不得同时累加 Run 和 Entry。

| 观测 | Run.usage | usageStatus |
| --- | --- | --- |
| 准备阶段停止，确认没有产生消耗 | 全零 Usage | complete |
| 所有应计来源均有可信用量，含明确的目录估价 | 合计值 | complete |
| 第一次已知 130，第二次发出后丢失计量 | 只保留 130 | partial |
| Token 已知但价格依据缺失 | 保留已知数据，不能解释成确认免费 | partial |
| 已尝试产生费用，没有任何可确认用量 | null | unknown |

Pi 合并算法参考 [combineUsage](https://github.com/earendil-works/pi/blob/v1.5.0/packages/coding-agent/src/core/usage-totals.ts)。全分支累计、窗口占用与本轮计量分开。跨分支示例和重启核账见 [02](02-runtime.md) 与 [05](05-lifecycle.md)。

## 10. 三次连续运行

### 10.1 R1　目录定义，有 Thread，调用一次工具

使用第 1 节示例，新 Thread T1 的 head 为 null。第一次模型输入为 system、user。Pi 在 system 中声明 lookup。第二次模型输入追加刚产生的 assistant、toolResult，原始 Input 和系统指令都没有重新展开。

| Entry | 消息 | 关键内容 | 本次用量 |
| --- | --- | --- | --- |
| E1，seq=1 | user | 看看菜单 | 无 |
| E2，seq=2 | assistant | toolCall，id=c1，name=lookup，参数 id=menu | input 120，output 10 |
| E3，seq=3 | toolResult | toolCallId=c1，牛肉面 20 元，isError=false | 普通本地查询，无独立消耗 |
| E4，seq=4 | assistant | text 为“牛肉面 20 元。”，stopReason=stop | input 180，output 20 |

以下是 E2、E3 的内部 JSON 示例。金额和时间为夹具值。工具调用与结果通过 id 配对，无独立工具表。

```json
[
  {
    "id": "E2", "runId": "R1", "seq": 2, "timestamp": 1010, "type": "message",
    "message": {
      "role": "assistant", "api": "fixture", "provider": "fixture", "model": "scripted",
      "content": [{ "type": "toolCall", "id": "c1", "name": "lookup", "arguments": { "id": "menu" } }],
      "stopReason": "toolUse", "timestamp": 1009,
      "usage": {
        "input": 120, "output": 10, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 130,
        "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0 }
      }
    }
  },
  {
    "id": "E3", "runId": "R1", "seq": 3, "timestamp": 1020, "type": "message",
    "message": {
      "role": "toolResult", "toolName": "lookup", "toolCallId": "c1",
      "content": [{ "type": "text", "text": "牛肉面 20 元" }],
      "details": { "id": "menu" }, "isError": false, "timestamp": 1019
    }
  }
]
```

在 E2 与 E3 之间暂停。threads.history(T1) 仍为空，runs.get(R1) 可以看到运行状态和 E1、E2。完成后 T1.headRunId=R1，R1.previousRunId=null。合计 input=300、output=30、totalTokens=330。将四条 Entry 做 JSON 往返后，再作为下一次历史来源。

### 10.2 R2　同一 Thread 继续对话

```ts
const second = await runtime.run({
  agentId: "menu", modelConfigId: "local", threadId: thread.id, input: "两份多少钱？"
})
```

- 受理时 R2.previousRunId=R1。输入顺序为本次 system、E1、E2、E3、E4、本次 user。共 6 条，工具不因读取旧调用而再次执行。
- 本次只新增 E5 用户问题和 E6 助手回答“40 元。”，seq 分别为 1、2。模型响应 input=40、output=5，R2.usage.totalTokens=45。
- 成功后 head=R2，历史 2 组共 6 条 Entry。Thread 已知累计为 375。若改用去掉 History 的新定义执行同样问题，消息输入只含本次 system 和 user，历史读取次数为零。此对照另用隔离夹具，不能污染下表。

### 10.3 R3　临时定义，无 Thread

```ts
const third = await runtime.run({
  definition: {
    id: "once", name: "一次性答复",
    nodes: [{ id: "task", type: "input" }],
    tools: [], contextStrategy: { compression: "trim" }
  },
  modelConfigId: "local", input: "回答 OK"
})
```

R3 的 threadId、previousRunId、agentId 均为 null。它有独立的输入 E7、回答 E8 和用量 10，目录里不产生 once，T1 仍停在 R2。R3 可按 runId 查询。

| 检查点 | 模型调用累计 | 工具函数执行累计 | 全部 Run / Entry | T1 历史组 / Entry | 本次 / 所有 Run 累计 Token |
| --- | ---: | ---: | --- | --- | --- |
| R1 完成 | 2 | 1 | 1 / 4 | 1 / 4 | 330 / 330 |
| R2 完成 | 3 | 1 | 2 / 6 | 2 / 6 | 45 / 375 |
| R3 完成 | 4 | 1 | 3 / 8 | 2 / 6 | 10 / 385 |

### 10.4 已验证的 Pi 行为和仍需实现的部分

设计期间使用本地 Pi 1.5.0 的 runAgentLoop、固定用量的自定义模型流和本地工具做了内存实验。下表只记录 Pi 层观测，不代表新 Server 已实现。每次的 prompts 都包含完整渲染输入，表中新增输出不含 Server 自行记录的用户原文。

| 夹具 | Pi 返回消息数 | 首次 prepareRequest 后新增的助手与工具结果 | 新增 Token |
| --- | ---: | ---: | ---: |
| 第一轮含工具的问答 | 5 | 3 | 330 |
| 带回四条历史继续追问 | 7 | 1 | 45 |
| 单独一条输入 | 2 | 1 | 10 |

另测 length 携带工具块。Pi 发出工具处理事件并生成错误结果，实际工具函数调用为零，随后可继续推理。固定数值测试使用可控模型流。Pi Faux 自行估算 Token，适合额外验证协议往返。独立包的回归用例见 [服务端测试目录](../../v2/apps/agent-server/test/)。

## 11. 验收矩阵

| 编号 | 场景 | 必须断言 |
| --- | --- | --- |
| A01 | 最小独立环境 | 只有新包与显式依赖，离线模型夹具可运行。无 SQLite、HTTP、Coding Agent、World、插件或旧 Server 导入 |
| A02 | 目录与临时定义 | 支持四种“定义来源 × 是否有 Thread”组合。双传、漏传、未知 ID、伪造工具消息及调用级覆盖均在受理前拒绝 |
| A03 | 模型绑定 | 温度 0 不丢，off 不传 reasoning，合法档位与 maxTokens 在两次请求一致。缺密钥或不可用能力出网次数为零 |
| A04 | 节点与历史 | 四类节点可换序、重复、禁用。没有 History 时零历史读取，限制为零时不取，最近组保持正序。无有效消息时有诊断 |
| A05 | 三次运行 | 逐项核对第 10 节。旧 assistant、示例消息、Pi 新增 system、重复结束事件都不能成为新的回答或消耗 |
| A06 | 原生消息往返 | JSON 往返保留 Thinking、工具块、响应元数据和工具配对。公开结果只含最终正文，监听异常不影响执行 |
| A07 | 工具 | 一条响应两个工具按序执行。重复同参两次，实际执行两次。非法参数、未知工具、截断参数执行零次。重复调用 ID 时停止整批 |
| A08 | 终态与取消 | 准备阶段、流中、工具等待中、最终提交前后分别取消。核对信号、已知消耗、唯一终态、无额外模型请求和下一次可受理 |
| A09 | 并发与历史可见性 | 同 Thread 冲突不产生第二个 Run。两个 Thread 交错使用同一 lookup 和相同参数，分别读到各自绑定的 A、B，续调不串线。E2 后暂停、取消或失败不污染历史。终态后资源释放 |
| A10 | 用量 | 330、45、10 和累计 385。另测工具自带 10、缓存与思考子集、费用来源混合、真实零值、部分已知和完全未知 |
| A11 | 异常与上限 | agent_end 伴随 error、循环抛错、未配对结果、最终 length、无效停止原因均不推进 head。按默认限额不发第 9 次请求或执行第 33 个工具 |
| A12 | 数据隔离 | 改动调用方对象、查询结果或监听载荷不改底层记录。工具和通知拿不到密钥。临时定义不覆盖目录，已受理 Run 不受后续编辑影响 |

完成标准是新包具有可执行的类型检查、离线测试与三次运行示例。建议约定 `pnpm --dir apps/agent-server typecheck`、`pnpm --dir apps/agent-server test`、`pnpm --dir apps/agent-server demo:memory`。命令在 v2 目录执行。typecheck 和 test 沿用 00。新增根命令 `pnpm demo:memory` 和应用同名脚本。`pnpm dev` 与 `pnpm debug` 在本阶段运行真实内存示例。报告保存命令、锁定版本、输入消息角色、事件顺序、工具实际调用次数、终态和用量。不得以直接模拟最终 AgentResult 代替 Pi 循环。

### 11.1 将内存执行交给持久化的检查

| 观察点 | 固定输入或操作 | 内存阶段必须暴露的事实 | 02 的对照 |
| --- | --- | --- | --- |
| 接受 | 对同一 T1 连续提交两次，第一条停在工具内 | 只有一次 run.created 和一次模型调用 | 同时到达的请求不能都通过受理 |
| 配对 | 助手一次声明两次同参查询 | 一个助手 Entry，两个不同 callId，各一条结果 | 重开后工具顺序与 ID 仍能恢复 |
| 终止 | 信号到达工具等待点 | 不发起下一次模型请求，取消结果可查，暂态正文不变成成功历史 | 取消前已提交的费用不丢失 |
| 隔离 | 新建无 Thread 任务，沿用同一模型配置 | 不携带 T1 历史或已绑定工具，不改变 head | 独立 Run 可审计，T1 分页完全相同 |

复用同一份固定模型流、可暂停工具和可控时间顺序。用测试屏障分别释放“工具开始”“结果已存”“终态待提交”，不要依赖定时等待碰撞。断言按 runId、turnIndex、工具调用 ID 和消息角色比较，随机 ID、时钟与耗时只验证格式和相对顺序。终态后的进程内订阅不能再改变本轮记录。

### 11.2 从调用到收尾的实现顺序

受理函数唯一一次分配 runId 并登记活动对象。外层 run 取得受理结果后，所有准备和执行异常进入同一收尾分支。内部记录错误置停止标志并通知控制器，源错误保留，不能被随后的 aborted 覆盖。最后只提交一次，提交成功后才分发终态和返回结果。释放订阅、流和占用不得修改已完成事实。02 写入暂时失败时按 05 恢复规则保护现场，不将已开始的执行当作未受理请求。

## 12. 实施文件树、风险与交接

路径相对 v2/apps/agent-server。以 / 开头的计划文件路径相对 v2 工程根。目录只表达职责，不要求每个文件实现独立类。

```text
修改  package.json、tsconfig.json、src/main.ts          复用 00 的包和入口，接入内存示例与测试
修改  test/bootstrap.test.mjs                        用真实 Agent 示例验证进程退出及隔离
新增  src/app/core.ts                                组合目录、内存记录、Pi 传输，导出 createAgentRuntime
新增  src/agent/{definitions,models}/types.ts         定义、配置、字段约束
新增  src/agent/{definitions,models}/resolve.ts       目录校验、临时定义与有效配置快照
新增  src/agent/{threads,runs,entries}/types.ts      五个核心对象中的执行记录和查询结果
新增  src/agent/storage/memory.ts                    内存受理、追加、查询与终态提交
新增  src/agent/runtime/{run,scope,collect}.ts       唯一入口、活动环境、Pi 事件归属
新增  src/agent/runtime/{cancel,finalize}.ts         取消和唯一终态判定
新增  src/agent/context/{build,history}.ts           四类节点、完整前序组读取
新增  src/agent/tools/{types,bind}.ts                工具定义、引用绑定与执行身份
新增  src/agent/usage/aggregate.ts                   纯函数汇总与内存计量判定
新增  src/infrastructure/pi/{loop,translate}.ts      调用 Pi、协议投影、模型选项及工具映射
新增  test/fixtures/{stream,menu}.ts                 固定流、可暂停工具、计数器
新增  test/{runtime,pi-messages,context,tools}.test.ts  契约、事件归属、历史、工具
新增  test/{cancel,usage}.test.ts                    取消、竞态、计量与资源释放
新增  examples/memory.ts                             三次运行示例
新增  /docs/runtime/agent-server.md                  实施后记录内部契约与使用示例
修改  /package.json、/pnpm-lock.yaml                  转发示例命令并锁定 Pi 依赖
修改  /AGENTS.md                                    仅在长期模块边界确定时同步原则
删除  无
```

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 不涉及 | 涉及，内存 Runtime | 涉及，进程内契约 | 涉及，Pi AI 与 Agent Core，基线 1.5.0 | 涉及，凭据、可见性与工具边界。授权逻辑不涉及 | 不涉及旧系统兼容与迁移 |

**设计选择与未决项**　本版建议最终纯文本截断判失败、工具串行、上限 8 次请求与 32 次调用。真实供应商对思考档位、价格和中止响应的支持需另做联调，不能由固定流实验推断。文件拆分、内部索引和测试框架可自主决定。改变成功条件、调用上限、依赖或公开契约时先评审。

**恢复与交接**　01 没有持久化与崩溃恢复。失败后释放占用并保留进程内记录供检查。退出进程丢失记录，重跑只能使用隔离夹具，不自动重放有副作用的工具。交给 02 时保留 A01–A12，复用运行协调和 Pi 适配器，用同一组输入核对内存与 SQLite 的可观察结果。后续阶段不得新增第二套推理入口。
