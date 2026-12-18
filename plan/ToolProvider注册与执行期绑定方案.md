# ToolProvider 注册与执行期绑定方案

版本 1.0 · 待评审 · 代码基线 `d3dc9065` · [实施任务与验收矩阵](ToolProvider注册与执行期绑定任务.md)

## 1. 目标与范围

同一个 `read_materials` 工具，在小饭馆会话中只能向模型介绍餐馆资料，在魔法学院会话中只能介绍学院资料。即使两个世界都有 ID 为 `ledger` 的条目，并且两次推理交错进行，实际读取、结果校验和展示也必须使用各自本次声明所对应的目录。

**服务实例只登记一次工具来源。每次调用独立构建所选工具，声明和执行共用同一份数据。** 简单工具直接注册定义。需要动态描述、参数或读取器的工具注册 ToolProvider。两者共用选择、预算、Pi 绑定、结果校验与释放路径。

本方案独立于[会话运行时自动装配 Provider 方案](会话运行时自动装配Provider方案.md)，沿用其 ContextProvider、变量合并和输入隔离规则。上次[世界插件与 VN 舞台探索](世界卡、世界插件与VN舞台架构探索.md)中的其他议题继续独立评估。

| 决策项 | 状态 | 本版边界 |
| --- | --- | --- |
| 数据库 | 不涉及 | 无表、字段、索引、迁移和存档重写。沿用 Entry、RunData、检查点和计量协议 |
| 架构 | 涉及 | Agent 域提供统一工具注册与准备能力，应用负责服务装配，World 提供动态工具和数据 |
| 接口 | 涉及 | 修改 Server 内部 TypeScript 接口。HTTP、SSE、SDK、预设文档和世界卡格式保持不变 |
| 依赖 | 不涉及 | 复用 Pi、现有校验、取消和测试设施，不增加运行时依赖 |
| 安全 | 涉及 | 限制运行期数据的可见范围，防止跨调用串用，防止未选工具执行。沿用现有服务端代码加载边界 |
| 兼容策略 | 涉及 | 保留现有预设工具选择、无会话行为、空目录、历史读写和异常语义。内部旧入口随调用方一起替换 |

### 1.1 这次保留的产品选择

[预设协议](../docs/runtime/agent-definitions.md)与 [Server 规范](../apps/server/AGENTS.md) 目前规定由 `AgentDefinition.tools` 选择工具。本版沿用。`tools: []` 仍表示零工具，Provider 不能自动扩大既有预设的行为。工具的执行函数、动态目录和会话数据均由提供方维护。新工具注册后自动出现在已有工具选择目录，选用后才进入相应执行。

删除 `tools` 或引入玩法默认工具集，会影响已保存的个人预设、复制品、无工具任务及临时推理。尚未确定如何表达写入型工具的适用范围，故这项选择不随注册改造改变。以后若替换选择规则，只需让装配端向准备方法提供新的有序工具 ID 集合。

本版也不新增第三方服务端脚本加载、插件清单或客户端注册接口，不引入模式、Skill、权限、初始化 Hook、舞台切换、Thread 锁或自动状态更新。仅由已装配的服务端模块注册代码。工具结果的通用资料引用、历史标签和旧存档处置单独评估，详见第 8 节。

## 2. 现有能力与缺口

| 位置 | 已经解决 | 仍需调整 |
| --- | --- | --- |
| [app/services.ts](../apps/server/src/app/services.ts#L31)、[AgentCatalog](../apps/server/src/domains/agent/service.ts#L56) | 启动时能校验标准叙事，预设页能列出工具 ID | World 单独传 `local.tools`，其他注册工具另从 AgentRegistry 读取。两处登记可能与真实实现不一致 |
| [AgentRegistry](../apps/server/src/domains/agent/definitions.ts#L59) | 有静态定义与上下文绑定、按预设排序、注销和空目录行为 | 定义目录同时持有工具表，动态来源靠每次调用传 `local`，同步解析不支持等待外部只读来源 |
| [app/turn.ts](../apps/server/src/app/turn.ts#L19) | 会话读取一次世界数据，指令、候选资料和工具使用同一份准备结果 | 每次直接创建 `worldToolSource` 并附加到本地数组，增加动态来源容易继续在此扩充 |
| [World 工具来源](../apps/server/src/domains/worlds/operations/tools/context.ts#L16) 和 [资料读取器](../apps/server/src/domains/worlds/operations/context/materials.ts#L17) | 已从快照构建目录、读取范围和本轮渲染缓存，定义和回调共享 reader | 需改成可一次登记、按次取得输入的来源，保留上述性质 |
| [Pi 绑定](../apps/server/src/domains/agent/tools.ts)、[执行循环](../apps/server/src/domains/agent/execute.ts#L86) | Pi 校验参数与调度，SR 校验结果、隔离上下文、续调重发工具声明 | 继续复用。避免预览构建一份声明，执行时又从活动注册表构建另一份 |

已有实现能正确绑定动态目录。此次主要消除两份注册事实和调用流程中的逐个工具装配，保留已有的正确执行行为。

## 3. 职责与生命周期

| 对象 | 生存期 | 持有内容 |
| --- | --- | --- |
| `ToolRegistry` | 一个 `createServices` 实例 | 注册记录和按工具 ID 查找来源的索引。不同服务实例相互隔离 |
| `ToolProvider` | 注册至注销 | 稳定来源 ID、可提供的工具 ID、解析函数。只捕获稳定依赖 |
| `ToolScope` | 一次准备 | 调用标识、执行种类和取消信号，逐字段生成只读对象 |
| `ContextProvider` | 沿用现有生命周期 | 提供变量。`ContextScope` 仍只有 sessionId、threadId、signal |
| 领域输入 | 一次调用 | 由应用从已准备数据中选择，仅交给对应来源。World 获得本次快照和渲染环境 |
| `PreparedTools` | 一次调用及内部续调 | 已选声明、惰性绑定函数、展示映射所需定义。预览仅消费声明 |
| `SRToolDefinition` | 静态定义可以共享，动态定义按次生成 | 工具协议、执行、输出校验和展示。运行上下文只存在于本次绑定中 |

```mermaid
flowchart TD
    subgraph boot["服务启动"]
        Static["静态 SRToolDefinition"] --> Registry["ToolRegistry"]
        Provider["World ToolProvider"] --> Registry
        Registry -->|只读工具 ID| Presets["AgentCatalog 校验与目录"]
    end
    subgraph call["一次调用"]
        Request["定义、会话、可选 Thread"] --> Select["按 tools 顺序固定来源"]
        Registry --> Select
        Request --> Capture["采集一次世界快照"]
        Capture --> WorldContext["World 变量和动态候选"]
        WorldContext --> Environment["Context 合并变量并渲染指令"]
        Select --> Resolve["解析选中的来源"]
        Capture --> Resolve
        Environment --> Resolve
        Resolve --> Prepared["PreparedTools"]
        Prepared -->|声明| Budget["预算与只读预览"]
        Prepared -->|正式或临时推理| Pi["bindTool 绑定同一批定义"]
        Pi --> Loop["Agent 首次请求、重试与续调"]
    end
```

`app/services.ts` 负责把 World 的公开 Provider 与本次输入的提取方式关联起来。`app/turn.ts` 仍按原职责调用世界上下文准备并传递已有数据，移除工具名、工具来源工厂和本地工具数组。Agent 域不导入 World、Session、数据库或模板实现。Thread 只接收准备结果。

## 4. Server 内部契约

下面的类型用于约束职责和可观察行为。泛型细节可随 Pi 类型收窄，所有例子均为拟议的服务端接口。

```ts
type ToolScope = Readonly<{
  sessionId?: string
  threadId?: string
  pluginId?: string
  signal: AbortSignal
  execution:
    | { readonly kind: 'run', readonly runId: string }
    | { readonly kind: 'oneshot' }
    | { readonly kind: 'preview' }
}>

type ToolOffer =
  | { kind: 'ready', binding: ToolBinding }
  | { kind: 'empty', name: string }

interface ToolProvider<Input> {
  readonly id: string
  readonly toolIds: readonly string[]
  resolve(
    scope: ToolScope,
    input: Input,
    selected: readonly string[]
  ): readonly ToolOffer[] | Promise<readonly ToolOffer[]>
}

interface PreparedTools {
  readonly declarations: readonly ToolDeclaration[]
  bind(): { tools: AgentTool[], displays: ToolDisplays }
}
```

- `ToolDeclaration` 仅含 `name, description, parameters`，沿用当前预算投影。`ToolBinding` 由 Agent 域的泛型函数 `offer(definition, context)` 内部构造，`offer` 返回 ready 项。它封装现有 `toolBinding` 和 `bindTool`，保持定义与上下文类型成对。对外不暴露任意拼装两份声明与回调的入口。
- `ToolScope` 由 Host 显式构造。`pluginId` 沿用已核实的调用来源，和提供工具的来源 ID 分开。`runId` 在受理前已分配，不能据此假设 Run 已入库。独立预览通过应用内明确的种类区分，不靠缺失 runId 推断。无用户输入、完整 Session、凭据、数据库或全量服务。World 的关键词匹配仍接收原始输入，沿用既有专门路径。
- `Input` 由组合根的类型安全投影提供。使用 `ToolRegistry<Resources>`，注册时把 `ToolProvider<I>` 与 `(resources: Resources) => I | undefined` 配对。这一层泛型只用于传递本次已准备的数据。Agent 无须知道具体资源类型。无额外输入的来源可直接注册。禁止在 Provider 中根据 sessionId 再读同一份世界数据。
- 来源 ID 标识一个注册单元，工具 ID 是预设和模型使用的稳定名称。允许一个来源提供多个工具，按选中子集一次解析。来源可动态改变描述、参数及绑定内容。模型可见名称必须在启动时登记，目录中的资料 ID 不能变成新的工具名。

### 4.1 注册、注销与工具目录

```ts
const tools = new ToolRegistry<TurnResources>()

tools.registerProvider(worldToolProvider, turn =>
  turn.snapshot
    ? { snapshot: turn.snapshot, environment: turn.environment }
    : undefined
)

// 没有上下文依赖，定义中的执行上下文类型为 void
const releaseDice = tools.register(rollDiceTool)

// 固定声明配动态上下文，保留原 registerTool 的用途
const releaseLookup = tools.register(lookupTool, scope =>
  scope.sessionId ? { sessionId: scope.sessionId } : undefined
)
```

1. 静态注册在内部转成单工具来源，共用同一工具 ID 索引。无上下文的重载直接绑定 `void`。显式提供上下文解析器时，返回 `undefined` 表示本次不可用。禁止通过真假值判断有效上下文。
2. Provider ID、工具 ID 和静态定义名称校验非空、无首尾空白，遵守现有名称规则。一次注册预检全部冲突和重复，确认无误才发布索引。不同来源不能占用同一工具名。静态注册不占用外部 Provider ID 空间。复用 [register](../apps/server/src/platform/register.ts) 的按实例注销语义。
3. 释放函数可重复调用，只删除本次登记的记录。旧释放函数不能删除同名新记录。正在执行的调用继续使用固定的注册记录及依赖，注销只影响下一次选择。已捕获的定义和 reader 不存入任何跨轮 Map。
4. 服务创建顺序为注册工具来源、构造 AgentCatalog 并校验标准叙事种子、装配其余服务。仅向 AgentCatalog 注入只读目录获取能力，不能因循环依赖提前读取 settings、Session 或世界。`GET /extensions` 仍返回 `{ variables, tools: [{ id }] }`。按登记顺序及各来源声明顺序列出，查询和保存均不执行 resolve。
5. 保留当前各类定义的校验时机。草稿保存检查目录 ID，运行时对每次使用重新检查。来源卸载不修改已存预设。选中不可用工具时返回现有 `INVALID_REQUEST`，重新注册后下一次可用。插件私有定义不进入全局目录。

### 4.2 选择和解析

下面的伪代码展示应用层接线位置。World 的上下文准备沿用既有逻辑，服务端新增仅依赖调用标识的动态工具时，无需修改这个流程。

```ts
const selected = services.tools.select(definition.tools)
const { prepared, snapshot, environment } = await prepareExistingContext(request)
const binding = await selected.resolve(scope, { snapshot, environment })
return {
  prepared: { ...prepared, toolDeclarations: binding.declarations },
  binding
}
```

这里的 `prepareExistingContext` 代指现有读历史、捕获快照和准备变量及指令的步骤，不要求新增重复的准备入口。

- 准备开始时同步执行 `tools.select(definition.tools)`，只固定已选名称和来源引用。先检查未知或重复名称，再按各来源在预设中的首次出现顺序分组。`tools: []` 不解析任何工具来源，也不影响 ContextProvider、动态资料与历史。
- 完成世界与模板准备后，对选中的来源调用 `selection.resolve(scope, resources)`。每个来源只接收本次选中的有序子集。输入投影返回 `undefined` 表示缺少所需环境。解析支持同步与异步，按序等待，使用 [raceAbort](../apps/server/src/platform/race-abort.ts) 和 signal 前后检查。来源自行停止未完成 I/O 并清理监听，迟到结果不得写入执行或注册表。
- 对每个选中 ID 必须明确返回一个 ready 或 empty。缺项、重名、越界返回、声明名称与登记不符均在准备阶段拒绝，不能部分使用。empty 仅表示环境有效、本次没有可提供内容，例如有效世界没有按需资料。丢失环境、读取失败和工具名错误不得折算为空。
- 按原预设顺序合并各组。例如 `[a.one, b.one, a.two]` 调用两次来源解析，输出仍按原顺序。注册项自身与嵌套 Schema 在使用期保持不可变。冻结或复制本次所需的数据投影，保留原执行函数与私有对象。不能对带函数的整个定义做 JSON 克隆。
- `PreparedTools.declarations` 和 `bind()` 共用同一批定义。`bind()` 在实际推理前调用一次，不重新解析，返回本次 Pi 工具与展示映射。预览只消费声明。无论执行阶段发生多少次工具续调，都不能回查全局工具表。

## 5. 用 read_materials 验证完整绑定

### 5.1 一份快照，两种用途

应用层在已有的会话准备流程中调用一次 [readSessionSources](../apps/server/src/domains/worlds/operations/context/capture/index.ts)。World 从快照构建变量、延迟正文和关键词候选。Context 合并本次可用变量，得到 `environment`。应用把同一份快照及该环境交给已选的 World 工具来源。两个 Provider 彼此不调用，工具来源也不重跑 EJS 指令。

```ts
type WorldToolInput = Readonly<{
  snapshot: SessionContext
  environment: TemplateEnvironment
}>

const worldToolProvider: ToolProvider<WorldToolInput> = {
  id: 'world',
  toolIds: [worldMaterialTool.id],

  resolve(scope, { snapshot, environment }) {
    const reader = createMaterialReader(snapshot, environment, scope.signal)
    if (!reader.catalog.length) {
      return [{ kind: 'empty', name: worldMaterialTool.id }]
    }
    const definition = readMaterialsDefinition(reader.catalog)
    return [offer(definition, createWorldToolContext(snapshot, reader, scope))]
  }
}
```

`createWorldToolContext` 从现有 [World 工具上下文](../apps/server/src/domains/worlds/operations/tools/context.ts) 提取。校验本次 sessionId 与快照相同，向工具提供必要标识、执行种类和只读的 `catalog/read`。执行函数不接收整个 World 快照和模板环境。预览可以准备同一只读描述，应用预览路径既不调用 bind 也不向外返回执行句柄。

### 5.2 从模型声明到实际读取

1. [createMaterialReader](../apps/server/src/domains/worlds/operations/context/materials.ts) 在选用工具时构造一次目录与可读记录映射。沿用当前角色和世界书筛选、`on_demand`、排序和描述规则。未选时零 reader，其他加载模式照旧。
2. [readMaterialsDefinition](../apps/server/src/domains/worlds/operations/tools/read-materials.ts) 用 `reader.catalog` 生成描述及结构校验范围。保持现有目录对象与执行上下文的引用一致。展示或预算可投影声明，不能另建 reader 或替换目录引用。
3. 预算估计包含本次模型可见的名称、描述和参数。预览与执行在输入、历史、模型、变量与工具版本相同时产生相同的工具声明和估算。各次调用各自重新准备，不共享预览实例。
4. Pi 触发 `execute` 后，才为所请求的可读 ID 渲染正文。本次 reader 复用已经完成的渲染。请求 `[ledger, missing, ledger]` 仍按顺序返回三项，只有两个成功项进入 details。保持原有 validateResult、display、errorDetails、内容校验和取消逻辑。并发未完成的读取不新增合并机制。
5. Agent 只在本次绑定集合内执行模型返回的工具，未声明名称沿用 `MODEL_OUTPUT_INVALID`。上下文超限重组、重试与工具续调继续使用已准备的工具声明。摘要模型调用沿用独立路径，不向摘要任务额外开放业务工具。
6. 本轮结束释放对 snapshot、reader、模板环境和 displays 的引用。下一次调用重新采集，能看见之后生效的配置和资料变化。确认进行中执行的世界编辑仍遵守原有写保护，测试用临时执行或可控夹具验证快照隔离。

### 5.3 并发时序

```mermaid
sequenceDiagram
    participant A as 会话 A
    participant R as 服务实例注册表
    participant W as World 来源
    participant B as 会话 B
    A->>R: 选择 read_materials
    R->>W: 用 A 快照解析
    W-->>A: 餐馆目录与 reader A
    B->>R: 选择 read_materials
    R->>W: 用 B 快照解析
    W-->>B: 学院目录与 reader B
    B->>B: 读取 ledger 得到学院记录
    A->>A: 读取 ledger 得到餐馆账本
    A->>A: 工具续调继续使用 reader A
```

两个 Thread 都叫 main，两个世界拥有相同资料 ID。任何仅按 threadId、工具名、世界 ID 或插件实例缓存 reader 的实现都不能满足隔离要求。即使同一会话、同一 Thread 并发发起两次临时推理，各自也应持有独立的准备结果。

## 6. 接入现有入口

| 入口 | 工具准备及执行 | 记录与互斥 |
| --- | --- | --- |
| `agent.run` | 显式或会话默认预设，先取得现有正式写入凭证，选择来源、准备、绑定，再创建 Run | 受理后按原顺序记录动态资料、用户输入、调用和结果，原有计量与结算不变 |
| `agent.execute`，有 Session 和 Thread | 显式预设，固定目标 tip，使用相同准备和绑定逻辑 | 无 Run 写入凭证，无正式记录、持久摘要和 Thread 累计 |
| `agent.execute`，有 Session 无 Thread | 可用会话工具，关键词只读本次输入 | 不读取对话历史，不补 main |
| `agent.execute`，无 Session | 可运行无会话依赖的工具。明确选用 World 工具时拒绝 | 无 World 数据读取，无对话写入 |
| `agent.complete` | 完全绕过预设、Provider 和工具注册表 | 沿用直接模型请求协议 |
| 预设预览 | 已验证草稿、指定会话 main 的预览终点。走同一套选择、解析和预算计算 | 不绑定 Pi 工具，不执行工具或模型，不写历史，不推进摘要 |
| 预设目录、保存、历史回放 | 目录和保存只查工具 ID。回放读取已保存文本及展示 | 不重新执行历史工具，不要求旧 Provider 在线 |

`execute` 的零对话写入不约束其他业务工具本身的副作用。此次不改变工具开放范围，也不让 Provider 的准备逻辑产生业务写入。

### 6.1 失败和恢复

| 失败位置 | 结果 |
| --- | --- |
| 注册冲突、错误 ID | 整组注册失败，旧注册及原顺序不变，返回可定位的来源和工具 ID |
| 未知工具、未满足运行环境、错误提供结果 | 以现有请求校验失败返回。已知领域异常保留原错误码，不把完整快照、正文或堆栈回传给模型 |
| 正式受理前解析失败、取消、超时 | 沿用 [start 的异常释放](../apps/server/src/domains/threads/operations/runs.ts#L252)，无 Run、Entry 和受理回执。后续同 Thread 可立即重试 |
| 创建 Run 后预算失败或调用中断 | 沿用已有失败结算、终态事件和未闭合工具恢复规则，不丢弃已提交记录，不自动重发 |
| 单次工具抛错、输出不合法 | 沿用 [bindTool](../apps/server/src/domains/agent/tools.ts) 生成的受控错误结果和原批次配对，不重建目录，不记录成功引用 |
| 来源在准备或续调期间注销 | 已开始选择的调用继续使用固定引用，下次重新选择。服务关闭仍按原有 signal 取消，注销不代替取消 |

所有异步解析在数据库事务外。ToolProvider 不获取锁、不创建 Run、不发布会话事件、不更新检查点。外部输入、Provider 返回的变量或模型消息均无权新增本次工具。

## 7. 可扩展性与运行成本

- **新增骰子工具**。服务端模块直接注册一个无上下文的 `SRToolDefinition`，预设选中后可在无世界的内存测试中完成调用。无需为它写 Provider 类或改执行循环。
- **新增调查笔记工具组**。一个来源预先声明 `notes_list` 与 `notes_read`，按选中子集一次准备笔记索引。仅选 `notes_read` 时不能额外返回另一个工具。需要现有执行标识时仅依赖 ToolScope，需要特别数据时在组合根提供窄依赖。新增数据所有者可以增加其自己的输入投影，不能让 Agent 依赖该领域。
- **停用笔记来源**。一次注销清理全部索引。新请求明确报工具不可用，既有记录仍可读。重新注册后同名旧释放句柄失效。第一版测试使用内存模块，不安装真实第三方包。
- **成本**。目录查询随注册工具数增长。每次选择按预设 ID 查找和分组，准备成本随选中工具及其实际目录增长。不得扫描全部 Provider 后再丢弃未选结果。World 原有快照成本保持不变，按需目录按次构建，正文延迟渲染。禁止把动态描述或资料快照追加到每轮 checkpoint。用调用计数和持久化断言验证。

## 8. 取舍、未决项与回退

| 备选 | 评估 |
| --- | --- |
| 只用静态 ToolDefinition，在 execute 时读取 Session | 发送模型请求前无法生成正确目录，预算和预览失真 |
| 在服务级共享定义上临时改写 description | 并发任务会互相覆盖，续调读取目标可能与首次声明不一致 |
| 在每个 ToolDefinition 上再加独立的动态描述、参数和执行上下文回调 | 多个回调仍需共享同一份读取结果。Provider 把这次准备集中到一处，可同时服务多个工具 |
| 每个 Session 维护长期存活的工具实例 | 资料、模板变量与状态可能按轮变化，失效和并发隔离成本高。本版只持有单次执行实例 |

**尚未解决的独立问题。** [Thread 引用 SQL](../apps/server/src/domains/threads/repository.ts#L235) 与 [共享 transcript](../apps/server/src/shared/transcript.ts#L8) 仍识别 `read_materials`。本版保持其结果形状和既有跨轮去重，不将第三方工具 details 自动解释为世界资料。通用引用的权威存储位置、旧档迁移、历史标签和失败批次过滤需要单独决策。新工具若要参与自动资料去重，当前方案还不能仅靠注册实现这一能力。

**验证与回退。** 按[配套任务](ToolProvider注册与执行期绑定任务.md)对照改造前后的实际模型请求、工具结果、预览估算、数据访问次数、失败恢复和持久化记录。内部注册表与调用方同一版本切换，不保留两套装配路径。若回归，停止新请求、待已受理调用收尾后回退本次 Server 变更并重启，复查标准叙事、空目录和已有历史。无需数据迁移或恢复存档。类名、泛型实现和测试文件拆分可按项目规范调整。改动预设选择语义、应用包执行边界、数据库或公开接口须另行确认。
