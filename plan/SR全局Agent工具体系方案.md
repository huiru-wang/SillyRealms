# SR 全局 Agent 工具体系与会话展示

设计提案 v1.1 · 基线 `2da7b82` · Pi 1.5.0 · [可执行任务](SR全局Agent工具体系任务.md)

**已落地的图标调整**。WorldStory 工具行和多调用摘要使用对称双轨原子。上下文激活面板的世界书条件中，按需查阅用原子，关键词匹配用星芒轨道。详见[图标规范](#70-图标规范)。本次只调整现有界面，后文所述全局工具宿主、展示快照与逐轮关键词事件仍为提案。

**建议采用一个服务端工具注册表，按每次 Agent 调用绑定工具，按每次工具执行创建最小上下文。** Pi 处理协议、参数验证、调度与续调。宿主决定谁能使用哪些工具和数据。业务入口决定记录在哪里、何时发布、何时停止。界面只接收已经裁剪的展示快照。

首期把 `read_materials` 迁出叙事，打通两个叙事入口和独立 Agent 的可授权路径，交付主会话工具与关键词展示。用服务端受控授权夹具验证插件和系统的真实调用路径。其他三个 reader 提供只读契约和绑定验证，暂不发布新的查询工具。生产环境不因上线本方案自动给任何插件、世界组件或系统请求增加权限。

## 1. 从现状出发

| 代码证据 | 当前行为与风险 | 设计决定 |
|---|---|---|
| [组合根](../apps/server/src/app/usecases.ts)、[Agent 原语](../apps/server/src/module/agent/index.ts) | 已按模型配置创建 Pi Agent，代理、凭据与 prompt 生命周期集中 | 沿用 createAgent 和 promptAgent，在模型选定后、首个请求前装配工具。注册表不存模型密钥 |
| [工具绑定](../apps/server/src/module/agent/tools.ts)、[叙事工具装配](../apps/server/src/domains/narrative/tools/context.ts) | bindTool 已能注入 C，但同批调用共享 C，定义列表、展示表、类型断言和目录条件留在叙事。通用工具也被迫实现展示与错误细节 | 共用注册、解析和绑定，工具选择与授权独立，每次执行注入 toolCallId 和实际 signal。保留一般工具的可选业务检查 |
| [主叙事](../apps/server/src/domains/narrative/execute-run.ts)、[一次性叙事](../apps/server/src/domains/narrative/execute.ts) | 两者都绑定工具。前者有写许可、双流、摘要、用量和恢复，后者仅执行 | 两者共享定义和 reader，继续各自管理生命周期 |
| [Capability](../apps/server/src/domains/capabilities/agent.ts)、[轮后状态](../apps/server/src/domains/capabilities/run-state-update.ts) | finishTurn 固定结束、requested 防二次请求、工具回复判错、delta 固定消息 0、usage 只算一次。轮后提取要求 JSON | 工具模式显式开启，另设有界续调。无工具请求维持原契约，轮后提取、自动摘要和连通性测试不挂工具 |
| [HTTP 校验](../apps/server/src/domains/capabilities/request.ts)、[来源解析](../apps/server/src/domains/capabilities/caller.ts)、[舞台宿主](../apps/web/src/stage-host/commands.ts) | SDK、桥和 HTTP 都限制字段，HTTP 还允许 system 绑定。插件实例检查能确定当前安装状态，不能单凭提交的身份字段授予新的敏感读取权 | 分离可信执行入口和事件归因。服务端授权先于生成目录和模型请求 |
| [会话投影](../apps/server/src/domains/sessions/transcript.ts)、[共享逻辑](../apps/server/src/shared/transcript.ts)、[记录器](../apps/server/src/domains/narrative/record-run.ts) | toolLabel 按名称映射，materialRefs 又按同一名称判断。执行中依赖重新查 Run，成功依赖 display。历史缺少启动快照，无法只靠改 label 解决 | 展示和激活分别投影。无共享工具名分支，无根据 details 形状猜测业务类型 |
| [资料加载](../apps/server/src/domains/context/materials.ts)、[会话仓储](../apps/server/src/domains/sessions/repository.ts) | 动态资料有标题，但 LoadedMaterial 只带 kind、id、text。Run 只查 message，关键词记录不会显示 | 在来源处保留公开标题，事务追加后生成独立关键词批次。禁止从正文解析标题或回看时查询当前世界 |
| [WorldStory](../packages/sr-sdk/src/stage/world-story.tsx)、[合并器](../packages/sr-sdk/src/stage/merge-tool.ts) | 基线中单次是一行圆点，多个按锚点聚合成总数，不能展开单次资料。已有按键合并与快照修复 | 保留重连机制，改为同一时间线上的独立可展开行。多次调用仍有各自顺序和状态 |

**评估备选。** 仅移动 toolLabel 能消除一处映射，但无法修复权限、并发元数据和历史依赖。全局单例持有 reader 会跨会话串数据。把关键词伪装成 Pi 工具会污染模型协议、调用计数和恢复逻辑。另建调度器、工具执行表或允许插件运行服务端 JS 都超出本次需求。

## 2. 分层与生命周期

```mermaid
flowchart TB
  A[主叙事 / 一次性叙事] --> S[入口选择工具与预算]
  B[插件或世界 Capability] --> S
  C[受信系统任务] --> S
  A --> M[模型消息构建]
  B --> M
  C --> M
  S --> H[宿主查表与授权]
  R[只读工具注册表] --> H
  D[领域提供的受限 reader] --> H
  H --> T[bindTool 生成 Pi AgentTool]
  T --> P[Pi Agent]
  M --> P
  P --> E[入口消费原生事件]
  E --> N[叙事记录器与会话事务]
  E --> O[独立调用用量和返回值]
  K[关键词加载] --> N
  N --> V[公开快照与会话事件]
  V --> W[WorldStory]
```

- **进程级**。组合根建不可变注册表。存受信内置定义和能力工厂，启动拒绝重名、未知依赖、非法名称、无效 schema 和不支持的执行模式。无会话对象、目录、可变缓存或可被请求修改的注册表。将来卸载只影响新调用。
- **调用级**。每次 invocation 只选择一次。独立调用沿用已有 invocationId，主叙事和一次性叙事由入口分配 UUID，runId 仅作现有 Run 的关联。冻结来源、模型标识、语言、业务快照、允许的工具列表、目录和预算。用调用内 Map 保持绑定工具和对应的展示生成器一致。新 invocation 重新选择。一次续调和上下文溢出重试沿用同一选择，不重复执行历史调用。
- **批次级**。每次新 assistant 定稿即为一批。拒绝空白或批内重复的调用 ID，跨批复用合法。内部键用 invocationId、批次序号、toolCallId，叙事映射为 runId、assistantEntryId、toolCallId。不要用一个全局 toolCallId Map。
- **执行级**。每个 execute 单独创建 ctx、只读能力包装和合并信号，调用前及异步返回后复核授权。执行完清理监听器、临时结果与 reader 引用。注销、取消、超时或权限撤销后禁止迟到结果继续进入模型、公开事件或业务缓存。
- **依赖约束**。按 [ESLint 边界](../apps/server/eslint.config.mjs)，module 不可导入 context 等流程域，领域不能任意导入 module。`module/agent` 只含 Pi 原语与泛型协议。`module/tools` 放 SR 能力端口、内置定义和策略，不直接引用领域实现。`app` 注入领域公开入口并把窄绑定函数传给各执行入口。叙事和 Capability 只依赖 `module/agent` 的泛型契约或本域依赖接口。无反向 import、无新增 lint 例外。

## 3. 关键接口

以下为设计草案，类型名沿用 Pi 1.5.0 与 SR SDK。工具作者使用 `defineTool` 保留字面量推导。注册表对外返回封装好类型的 binder，不让不同工具的参数类型在 Map 中退化为 any。

```ts
type Source =
  | { kind: 'narrative'; mode: 'run' | 'oneshot' }
  | { kind: 'capability'; caller: AgentCaller }
  | { kind: 'system'; task: string }

type InvocationMeta = Readonly<{
  source: Source
  invocationId: string
  model: Pick<TextResult['model'], 'modelConfigId' | 'providerId' | 'modelId'>
  locale: AppLocale
  worldId?: string
  sessionId?: string
  runId?: string
}>

type ToolContext<C, K extends keyof C> = Readonly<
  InvocationMeta & { toolCallId: string; signal: AbortSignal } & Pick<C, K>
>
type Localized = string | Readonly<Record<AppLocale, string>>
type PublicFields = {
  summary: string
  rows?: readonly { label: string; value: string; count?: number }[]
  omitted?: number
}
type BindingInfo<C, K extends keyof C> = Readonly<{
  [Key in K]: C[Key] extends { readonly info: infer I } ? I : never
}>
type Schema<T> = { json: object; parse(value: unknown): T }

interface SRToolDefinition<C, K extends keyof C, P, D, O = never> {
  name: string
  label: Localized
  resultKind?: string
  join?: 'space' | 'dot'
  icon?: 'atom' | 'spark'
  description: string | ((info: BindingInfo<C,K>, locale: AppLocale) => string)
  parameters: Schema<P>
  outputSchema?: Schema<O>
  executionMode?: AgentTool<object, D>['executionMode']
  requires: readonly K[]
  authorize?(params: P, ctx: ToolContext<C,K>): boolean
  execute(toolCallId: string, params: P, signal: AbortSignal,
    onUpdate: AgentToolUpdateCallback<D> | undefined,
    ctx: ToolContext<C, K>): Promise<AgentToolResult<D>>
  validateResult?(result: AgentToolResult<D>, params: P, ctx: ToolContext<C,K>): void
  display?(result: Readonly<AgentToolResult<D>>, locale: AppLocale, info: BindingInfo<C,K>): PublicFields
  errorDetails(): D
}
```

`BindingInfo` 只投影已授予 reader 的只读 info，不传执行方法。无声明信息的 reader 统一提供空 info。资料工具从 `info.materials.catalog` 生成模型可见目录，从单独的公开名称表生成展示行。描述函数只拼接获准送给模型的字段，禁止序列化整个 info。`errorDetails` 可由定义工厂在 D 包含 undefined 时提供默认值，结构化 details 必须声明失败值。生产定义要求 label，未识别调用、空文案或非法展示使用安全默认名称。

```ts
type SRReaders = {
  materials: MaterialsReader
  runs: RunsReader
  state: StateReader
  pluginData: PluginDataReader
}

type Define<C> = <const N extends string, const R extends readonly (keyof C)[], P, D, O = never>(
  definition: SRToolDefinition<C, R[number], P, D, O> & { name: N; requires: R }
) => SRToolDefinition<C, R[number], P, D, O> & { name: N; requires: R }

const defineTool: Define<SRReaders> = createDefineTool<SRReaders>()
// 示意。input 和 output 从已有的 Zod 定义各生成一份 JSON Schema。
const readMaterials = defineTool({
  name: 'read_materials',
  label: { 'zh-CN': '查阅', en: 'Read', ja: '参照' },
  icon: 'atom',
  join: 'space',
  resultKind: 'material-refs-v1',
  description: describeCatalog,
  parameters: schema(input),
  outputSchema: schema(output),
  executionMode: 'parallel',
  requires: ['materials'],
  errorDetails: (): MaterialRef[] => [],
  async execute(id, params, signal, update, ctx) {
    const items = await ctx.materials.read(params.ids, signal)
    return materialResult(items)
  },
  validateResult: validateMaterialResult,
  display: describeSuccessfulReads
})
```

- 定义侧 `ctx.materials` 可见，`ctx.state`、`ctx.pluginData`、`ctx.runs` 编译期不可见，运行时也没有这些属性。`requires: []` 仅得元数据。工厂收窄名称和依赖字面量，禁止不受控字符串索引、整个 Services、完整 SessionContext、Pi Model、凭据、HTTP 请求或事件总线透传。
- `schema(zod)` 从同一份定义生成 draft-7 JSON 和强类型解析器，限定可表示的 JSON 形状，禁止隐式转换或二次默认值。Pi 接收原生 `parameters`、`outputSchema`、`label`、`description`、`executionMode`，使用原生参数校验与并发规则。仅靠 `z.toJSONSchema` 的普通 object 无法让 Pi Static 自动推导业务参数。绑定器沿用同源 parse 取得 P，成功时验证 O。工具无需手写第二份 schema 或重复解析。
- 绑定器输出 `AgentTool` 和内部展示描述符。`display` 可读取已验证结果，返回值只能经严格公开字段校验；具体工具用授权目录中允许公开的名字生成行，不能复制原始结果。无 display 默认成功文案。执行元数据全由宿主生成，`ctx.signal === signal`，合并调用、Pi、授权生命周期和超时信号。`onUpdate` 只在当前调用有效时转给 Pi，不能作为终态或直接转发至 SSE。

## 4. 注册、选择与授权

```ts
type ToolRequest = { names: readonly string[] }
type BoundTools = {
  tools: readonly AgentTool[]
  beginBatch(batch: number): void
  resultKind(name: string): string | undefined
  start(name: string): StartDisplay
  finish(name: string, toolCallId: string, status: 'success' | 'failed' | 'interrupted'): PublicFields
  dispose(): void
}
interface ToolHost<Scope> {
  bind(meta: InvocationMeta, selection: ToolRequest, scope: Scope,
       signal: AbortSignal): Promise<BoundTools>
}
```

**装配方式**。应用启动用 `createToolRegistry([readMaterials, ...])` 注册。泛型 `register(def)` 在内部保留参数、详情与展示函数的关联，仅对外暴露按名解析的已封装定义。注册表持有定义，调用级 BoundTools 持有本次获准集合，`start/finish` 只在本集合查找，不为未授权工具泄露名称。开发期用 `const` 名称元组推导内置工具 ID 和策略，HTTP 收到的字符串仍需运行时验证。`Scope` 为组合根提供的可信私有输入，各入口可不同。入口传入场景与已捕获的数据边界，组合根从领域服务构造 reader。工具和模型均不能访问 Scope。

1. 入口验证身份和宿主归属，选定真正的模型、语言、超时与数据边界。系统任务由服务端代码传入 task，外部 `binding.kind=system` 只作现有归因。HTTP 与 frame 均不能指定服务端任务、有效授权、任意 owner 或任意 scope。
2. 对显式工具列表做去重和名称校验。逐项求交集 **入口允许 ∩ 调用方授权 ∩ 作用域可用 ∩ 模型和预算允许**。校验定义的每个 requires 及允许的数据范围。无权、未知、缺少作用域的显式请求在发模型前统一拒绝，避免枚举注册表。默认叙事策略只在本轮确有可读目录时选择资料工具，无目录不注册。显式选择且目录空时明确报告不可用。
3. 先授权，再创建需要的 reader 和 description。建模前不泄露未授权目录。每次访问前重新检查实例、数据归属和撤销状态，返回后与下一次模型请求前再检查。组件销毁或插件换代时中止在途调用。对已经发给供应商的数据无法追溯撤回，必须把目录和正文的外发权限都纳入决定。
4. 用户输入、模型参数、插件包声明、组件 ID、command trace、工具名和 `requires` 都不是凭证。现有宿主可核对会话与插件当前实例，但 HTTP 字段不足以证明是受信系统任务。首期使用服务端注入、一调用一作用域的授权对象，默认无外部授权。如需线上分插件授权，应先确定可信宿主签发和撤销机制，绑定会话、插件实例、调用和模型目标，不能只加客户端白名单。
5. `agent.state.tools` 只装本次绑定列表，不让所有 Agent 自动看见注册表。禁用工具时显式空列表。模型仍可能自报未知工具，交由 Pi 生成受控错误，展示统一“工具调用 · 执行失败”，未知名称不回显。正常工具返回、取消、异常和启动失败都进入 finally 清理。

### 4.1 领域能力边界

| 能力 | 复用来源 | 仅允许的接口与限制 |
|---|---|---|
| `ctx.materials` | [context](../apps/server/src/domains/context/materials.ts) 提供目录、模板及读取 | `info.catalog` 是本轮经授权的只读目录，`read(ids, signal)` 只从同一白名单取正文。禁止跨世界 ID、替换目录、任意文件或自行构造模板环境 |
| `ctx.runs` | [SessionService](../apps/server/src/domains/sessions/service.ts) 的 listRuns/getRun 与 SDK RunQuery | `query({limit,cursor})`、`get(runId)` 绑定当前会话和读截止序号，限制页数、字符数，只投影获准的历史对白。默认不返回思考、原始 entries、内部 usage、隐藏 state 或工具输出。只读时不能递归创建 Run |
| `ctx.state` | [StateService](../apps/server/src/domains/state/service.ts) 的 getViews/selectPaths 和 SDK Target、Field | `query(target,paths)` 只读 global（当前世界）、session、run 中获准字段。固定 session 与 run 归属。禁止空路径读根、父节点绕过路径白名单，按一次快照取值 |
| `ctx.pluginData` | [PluginService](../apps/server/src/domains/plugins/service.ts) 的 requireStagePlugin/getData/listData 与 SDK PluginDataAddress、PluginDataList | `get(address)`、`list(group)` 将包 ID、实例、分组范围和限制绑定在闭包里。scope 和 scopeId 是插件自定义字符串，不能据此推断会话隔离。无明确字段及外发授权时拒绝。无 set/delete |

各接口明确返回只读 DTO。服务端不借用浏览器 Hook，不把 `SRCapabilities` 整体递归注入。舞台命令和 Hook 继续经 `createCapabilities` 走已有契约。reader 的授权细化到操作和可读数据集，`requires` 只选择所需能力。当前只有资料工具，不顺带实现查询历史、修改状态、执行命令等模型工具。

**资料模板也是读取通道**。现有材料可插值状态和玩家信息。主叙事复用同一 prepared.snapshot 与 environment，保持模板语义。插件若只获部分字段访问，不能直接套用完整叙事环境。先限制条目和模板依赖，无法证明允许渲染的动态条目拒绝提供，首个独立调用样例使用明确可外发的静态条目。新设计不扩大已有显式消息模板能力。

### 4.2 模型上下文与工具上下文分离

| 场景 | 模型输入 | 选择与生命周期 |
|---|---|---|
| 主叙事 | session，保留上下文选择、压缩与激活 | 有目录选 read_materials。通过 run.tool、Run.tools 和 entries 保存。沿用现有预算与结算 |
| 一次性叙事 | 现有 prepareSessionMessages | 同一工具策略，无 Run 即无 runId，不写主会话 |
| 世界或插件 Capability | session 或 messages，现有 session 关闭新增关键词，messages 只编译显式输入 | 缺省无工具。显式选择还须获宿主授权。独立 invocation 计量、超时，不写入剧情与激活 |
| 系统 | 可信代码选择消息源和作用域，可没有会话 | 任务级显式选择。没有 worldId 不装资料能力。现有轮后状态提取仍无工具，系统调用归因也不自动授予能力 |

示例为未来允许的 SDK 请求，只有 `tools` 是可选新增字段，授权信息由宿主另行注入。

```ts
await capabilities.runAgent({
  context: { kind: 'messages', messages: [{role:'user', content:'核对鸟儿的说话习惯'}] },
  tools: ['read_materials'],
  options: { maxOutputTokens: 400 }
})
```

`messages` 模式沿用 [renderMessages](../apps/server/src/domains/context/session-messages.ts) 的显式模板规则。需要资料时用独立、已授权的资料快照及模板环境，不能为绑定工具偷偷拼接会话对白或常驻正文。无需任何能力且显式消息无模板时，保持原有快速路径。`session` 模式也允许完全无工具。主叙事的活动锁、插件组件生存期和独立请求的读边界分别保留。

### 4.3 Capability 续调契约

- 同步修改 AgentRequest、`createCapabilities` 传递测试、宿主 fields 白名单、服务端 strict schema 与执行器。`tools` 只接受名称数组，禁止客户端上传定义、schema、代码、执行模式或权限。无工具时原有单次请求、实时 delta、错误语义和 TextResult 不变。
- **建议首期限额**。有工具调用默认最多 3 次模型请求、2 个工具批次、合计 4 次调用。每次模型请求仍受 maxOutputTokens 限制，单次 invocation 最多消耗 3 倍此输出预算；调用方超时沿用现有默认 120 秒和上限 300 秒，全程共用一次计时。另按模型上下文窗口、目录字节和工具结果字节设定可配置上限，超出即拒绝，禁止截断合法资料后标成功。数字为提案，主叙事不继承这些限制。
- Pi 1.5.0 先执行工具再调用 finishTurn。必须在新 assistant 定稿时预检整批和剩余续调额度，在授权执行前再检查。若本批超过余额或没有一次最终回答的预算，整批不执行，保留预算错误并结束，禁止并行调用各自看到同一份余额。禁用自动溢出重试。用 Pi 的事件生命周期与请求钩子控制，不写第二套 while 或 Promise.all 调度器。
- 有工具的独立调用返回最后一条有效 assistant 的文字。建议在每条临时回复定稿前缓冲可见 delta，仅对最终回答按原偏移发布到既有调用方频道，工具前导文本、思考和中间结果不进入 TextResult。代价是该模式首段可见文字推迟。`length` 带截断调用时不执行工具，不将半条调用视为成功文本。逐次统计实际发出的请求、unknown、溢出与失败，最终只发一次 usage 和 completed/stopped。取消后禁止迟到事件。
- Capability 事件沿用 `invocationId` 和调用方前缀。不把具有私有数据的工具参数、工具结果、原始模型回包或中间消息写入会话广播、调试卡或异常文本。现有 session SSE 可被其他监听方消费，公开 delta 和最终文本也可能复述资料。**首期只允许经授权在该会话公开的材料用于对外 Capability**。私有数据能力留给隔离的内部用途，待具备真正的调用方私有返回通道及外发审批后再开放。无需给独立任务虚构 assistantEntryId。

## 5. Pi 结果和资料语义

| 字段 | 责任 |
|---|---|
| content | Pi 原生文本或图片块，模型可见。校验内容类型、大小、MIME 和 JSON 值，禁止 getter、循环或不可序列化值 |
| details | 工具自己的结构化明细，可能随 Pi 消息保存。资料读取仅成功项的 `{kind,id}[]`，保留请求顺序和重复，不放正文、标题或通用 UI 字段 |
| structuredContent | 成功结果供程序读取的结构，按 outputSchema 校验。当前 Pi 生成 toolResult 消息时不复制该字段，禁止依赖它回放或恢复展示 |
| isError | 工具失败显式为 true。不可用条目属于正常业务结果。SR 执行异常和未授权访问返回受控错误；Pi 参数错误、截断等绕开 execute 的原生消息照存，错误不贡献资料引用 |
| usage、terminate | 沿用 Pi 原生语义。工具用量与模型请求用量分开，业务入口判断是否允许提前结束 |

通用绑定器先核验宿主授权，再执行可选 authorize 进行进一步限制。随后校验取消状态、JSON、块结构、isError、成功 schema 和可选业务校验。明确失败时仅传安全错误内容，不复制异常堆栈。异构工具擦除类型后，finish 不能只按名称盲转型。binder 闭包在成功校验后生成展示，按本批调用 ID 暂存安全字段，Pi end 从同一批次取出。若 Pi 改写为错误则丢弃成功展示。展示生成在结果验证后执行，展示函数出错只记录受控诊断并使用通用摘要，不改工具结果或安排重试。Pi 自行产生的错误不走成功回调。信号退出后的更新不再传递。

**资料读取唯一的业务定义**。沿用目录顺序、当前允许范围、批量 reader、模板转义、空白判断和同一调用内缓存。在当前调用内可复用已渲染内容，显式请求重复 ID 必须逐项返回。并发批次如需合并在途渲染，须保证取消隔离，首期不改现有并发缓存策略。

**消除共享层第二处硬编码**。由 SR 的注册描述符声明结果语义 `resultKind: 'material-refs-v1'`，协议层只透传不解释的标识。其余工具默认无语义标识。叙事保存到结果的 `ext_data.tool.resultKind`，不新增一份身份数组。由资料领域的纯投影按版本验证成功 details；错误统一取空。未知结果类型不得解释为资料，声明成资料却不符合 schema 的结果在业务校验时拒绝。历史消费无需访问注册表。通用层、前端及共享层都不比较具体工具名。绑定器只允许受信定义设置 resultKind，值不从工具返回值、模型或请求读取。来源标识仅在成功结果上有效，中断恢复无需反查。

- 当前轮把已提交结果的身份记录在按 Pi 消息对象索引的调用内 Map。历史构建时通过 RenderedMessage 与 sessionTranscript 恢复同一映射。requestActivation 只合并实际进入本次模型请求的消息引用和常驻资料，不按 SSE 或 UI 行统计。压缩、裁剪和重试使用原有消息身份映射，不能只按 toolCallId 关联。
- 保留当前轮和前一轮的公开对白扫描、大小写、any/all、排除词、load.order、同序规则、空白过滤及保留历史按 id 去重。工具参数、思考、标题、展示摘要和结果均不参与关键词扫描。显式工具仍可重读。失败项、不可用项和移出保留窗口的快照不阻止将来的关键词加载。
- 例子 `A、不可用、A、B`，A 是世界书，B 是角色。一次调用、一条结果，四块 content，三个成功 details，两项激活。折叠显示“查阅 2 条世界书资料，1 条角色资料 · 1 条不可用”，展开同名同 ID 的 A 标 ×2，B 单列。按身份合并后才去除内部 ID，同名不同 ID 不合并。全不可用显示“查阅 · 0 条可用”，不泄露请求的条目名。

## 6. 执行快照、事件与查询

### 6.1 对外契约

```ts
type StartDisplay = {
  label: string
  locale: AppLocale
  join: 'space' | 'dot'
  icon: 'atom' | 'spark'
}
type ActivityDisplay = StartDisplay & PublicFields
type ToolView = ActivityDisplay & {
  assistantEntryId: string
  assistantSeq: number
  order: number
  toolCallId: string
  afterMessageId: string
} & (
  | {status:'running'}
  | {status:'success' | 'failed' | 'interrupted'; resultEntryId:string}
)
type KeywordView = ActivityDisplay & {
  batchId: string
  firstSeq: number
  afterMessageId: string
}
type RunActivities = {
  tools: readonly ToolView[]
  keywordMatches: readonly KeywordView[]
}
```

Run 合入 RunActivities。`run.tool` 沿用 `{...RunEventFields,tool:ToolView}`，新增 `run.materials` 携带 `{...RunEventFields,match:KeywordView}`，专用于已提交的新关键词资料。两者在 SDK 内合成 `{kind:'tool',value:ToolView} | {kind:'keyword',value:KeywordView}`。KeywordView 天然已完成，没有工具状态、调用 ID 和模型用量。`session.context_activation.updated` 仍表达最后一次实际模型请求的激活集合，不能据此重建历史命中。按 Run 返回两个必填数组，不重复返回第三份活动列表。

**样例**。下列为同一轮用户消息 u1 后的两项展示，可以先出现关键词行，再出现纯调用消息 a1 的工具行。

```json
{
  "keywordMatches": [{
    "batchId":"m1", "firstSeq":12, "afterMessageId":"u1",
    "locale":"zh-CN","icon":"spark","join":"space","label":"关键词匹配",
    "summary":"1 条世界书资料",
    "rows":[{"label":"世界书","value":"江湖路远"}]
  }],
  "tools": [{
    "assistantEntryId":"a1","assistantSeq":13,"toolCallId":"A","order":0,
    "afterMessageId":"u1","resultEntryId":"r1","status":"success",
    "locale":"zh-CN","icon":"atom","join":"space","label":"查阅",
    "summary":"1 条世界书资料，1 条角色资料",
    "rows":[{"label":"世界书","value":"三十年纵横，五十载无敌"},{"label":"角色","value":"李鸟儿"}]
  }]
}
```

### 6.2 持久化

沿用 entries 五种组合、原生 payload、旧有结果唯一键与父链。仅变更 ext_data 契约，禁止新建工具或关键词伪消息。下表均指该记录的 ext_data。示例省略其他不变字段。

| 条目 | 建议保存字段 | 不变量 |
|---|---|---|
| 定稿 assistant | `toolStarts:[{order:0, display:{locale,icon,label,join}}]` | 与原生调用一一按 order 对齐，名称从本次获准集合取。toolCallId 从原生块取。流式片段及无效批次无启动快照 |
| toolResult | `tool:{assistantEntryId,order,status,source,resultKind?,display:{locale,icon,label,join,summary,rows?,omitted?}}` | 终态展示存一次，用同批启动标签和语言。已有结果不得因重试或改名改写。恢复补记沿用 source=interruption |
| material | `match:{batchId,order,display?}` | 每份新增资料仍独立一行。首条 ID 为 batchId，order 从 0 连续递增，仅首条保存一次完整批次 display。其他行不复制标题或摘要 |

**为何在定稿时存启动信息**。Pi 在新 assistant 的 message_end 后才开始派发工具。若只在 tool_execution_start 读当前定义，定稿到首个 start 之间崩溃，恢复就缺少名称。提前原子保存所有有效调用的启动展示，开始事件再取这份快照。running 沿用当前含义，覆盖已排队但尚无结果的调用。无须逐次更新定稿 assistant、持久化参数副本或查询注册表。失败、取消和恢复均可从该快照构建同一标签。

```mermaid
sequenceDiagram
  participant C as 资料加载
  participant N as 叙事入口
  participant P as Pi
  participant S as 会话事务
  participant U as 舞台
  C->>N: 去重后实际新增的关键词资料
  N->>S: 一次追加 material 批次与展示
  S-->>N: 已提交的 KeywordView
  N-->>U: run.materials
  P->>N: 新 assistant 定稿，声明 A 和 B
  N->>S: 原生消息与两个启动展示原子提交
  P->>N: start A 和 B
  N-->>U: 分别发布 run.tool running
  P->>N: end B 先到，end A 后到
  Note over N: 仅暂存校验后的公开摘要
  P->>N: toolResult A 与 B 按声明顺序定稿
  N->>S: 每次只追加一条结果和对应终态
  S-->>N: 已提交的 ToolView
  N-->>U: 每条提交后发布 run.tool 终态
```

1. `appendMaterials` 在原事务内先分配 ID，以实际追加的顺序组批，校验同 session、run、数量、顺序和 anchor。返回 `{ids,match?}`，继续用 ids 绑定原生消息。加载为空、被抑制或写失败均无事件。主请求在其后失败，已提交的匹配仍可见，含义是已匹配并载入，不能宣称模型已阅读。
2. `saveAssistant` 保留既有 partialDisplay、invalidCalls、unfinalized 规则。定稿时返回可直接供 start 使用的公开视图。锚点根据同一 Run 最后可见消息确定，有正文或公开思考时可指向自己，纯调用锚在前一条，关键词锚在本轮 user。可沿用每批一次查询，禁止每个调用单独读取 Run。
3. 本批新 assistant 定稿后调用 `beginBatch`，在该批关闭后才允许换批。`tool_execution_end` 的结果按批次键暂存，先完成 B 不得错配给 A。只在 Pi 的 toolResult message_end 提交成功之后发布终态。成功先于取消且已提交的条目不被重写。Pi 明确失败与取消由执行事实判断，不能按错误字符串归类。中断结算和启动恢复只补缺失的有效调用，不触发重新调用。重复提交相同内容不发双份事件，冲突回滚。结算失败继续现有储存不可用策略。
4. 将仓储 `#runMessages` 替换为 `#runTranscriptEntries`，按 session、run_id IN、type IN ('message','material') 及 run_id、seq 一次批量读。`projectTranscript` 显式分流 material，校验批次完整且不允许插入未闭合工具批次。`publicMessage` 只收 user/assistant。getRun、listRuns、结算和恢复走同一投影，savedMessageIds、正文、tip、激活和计费各守原语义。关键词不进对白及朗读。
5. 终态查询只读存档。标题、语言、工具定义或插件后续修改、卸载均不影响已有记录。展示字段异常不能回退读取原始参数或资料。写入时对非法自定义展示走统一安全默认；已存关联破损按数据一致性错误处理。

### 6.3 公开范围与国际化

- 工具声明 label，业务成功摘要和条目来自工具 display，关键词展示由 context 输出同形 DTO。两者复用一个资料分类、计数和本地化函数。通用状态、未知工具、空展示、无可用条目的文案分别有 zh-CN、en、ja。语言取执行时 `AppLocale`，存当时已解析的文本，切语言后历史不翻译。组件交互与无障碍提示用当前 UI 语言。模型 description 和展示 label 各自独立。
- 现有 [projectContextActivation](../apps/server/src/domains/sessions/routes.ts) 和 [激活面板](../apps/web/src/features/sessions/SessionContextActivation.tsx) 已将角色 name 与世界书 title 展示给有会话权限的用户，按当前世界重新解析。建议沿用这两个名称字段作为主叙事成功加载项的展示来源，在加载时从本轮世界快照选取。面板的条件、ID、头像和关键词数据不进入活动行。独立 Capability 另按授权范围投影。
- 展示只允许受信模板、分类、计数和**经明确许可展示给当前会话全部读者的名称**。角色取公开 name，世界书取公开 title。现有内部 label 可能回退到 id，必须区分真实标题和内部 ID。缺标题用“未命名世界书条目”，不可公开时隐藏名称、以可公开的类别计数或通用摘要替代。连存在性都受限的项目不暴露其分类、数量或占位。默认不向工具开放私有资料。未明确的标题公开策略见第 8 节。
- 严格白名单 DTO。建议 label 最长 80、summary 200、每个名称 96 个字符，最多 20 行并标注其余可公开条目数。控制字符、双向控制符和多余换行清理，按字符安全截断。icon 只选本地枚举。纯文本渲染，不走 Markdown、EJS、正则或 HTML。在可信代码评审与测试中检查信息来源，单靠限制长度不能保证内容安全。
- `read_materials` 的展示仅由已验证成功引用与同批授权公开名称表关联，不能使用工具 content 的第一行、args、未授权 ID、目录描述、关键词原文、匹配位置、隐藏资料或内部错误。未声明 display 的普通工具显示“工具名 · 已完成”。未命名或未知工具用本地化“工具调用”。插入失败、展示生成失败和工具执行失败是不同故障。

## 7. WorldStory 视觉方案

**阅读顺序优先。** React 19 + Vite，WorldStory 使用 SDK 内置 CSS 和 `--sr-story-*`，支持浅色、深色和作者主题。宿主有 Lucide，SDK 没有这项直接依赖。复用 [ActivityIcon](../packages/sr-sdk/src/activity-icon.tsx) 的本地线性 SVG，禁止任意 SVG 注入。无需引入组件库或把作者 iframe 的 Tailwind 4 运行时接到舞台。

### 7.0 图标规范

- 工具调用用双轨原子 `atom`，关键词匹配用星芒轨道 `spark`。尺寸 18px，viewBox 为 24 × 24，线宽 1.55，圆端点，继承 currentColor。图标仅辅助识别，旁边保留可读文本。展示名称和图形选择彼此独立。未来 ToolView 默认图标为 atom，KeywordView 为 spark。
- 上一版两条椭圆轴角度为 −37° 与 53°，夹角 90°，相对竖直中线倾斜了 8°。定稿共用中心 (12,12) 和半径 (11.25,4.28)，角度为 −45° 与 45°。半径 1.55 的实心原子核居中。
- 执行中两条轨道围绕同一中心同步反向转动 12° 再回位，周期 3.6 秒，原子核以 1.8 秒周期改变透明度。任意时刻的两角互为相反数。整枚图标同向旋转会在中间帧失去左右镜像。成功、失败、中断均回到静态对称姿态，失败用主题错误色。系统请求减少动态效果时全部静止。
- 星芒轨道出现时轻微淡入。当前使用位置是上下文激活面板的世界书条件。逐轮关键词行须等第 6 节事件和查询落地，不能从当前激活面板推断历史命中。

### 7.1 基线评估

基线依据本地已有 1280px、390px WorldStory 混合状态截图和 [样式源码](../packages/sr-sdk/src/stage/world-story.tsx)。第 7.0 节的现有界面改动已实现，下方逐条资料明细仍为排版示例。

| 优先级 | 位置和证据 | 问题 | 对应处理 |
|---|---|---|---|
| P0 | 颜色规则 5.6，默认浅色回退，按源码计算 | #777382 在 #faf9fc 上约 4.39∶1，13px 行文低于 4.5∶1 | 摘要用 story-text，次级文字用实测合格的主题色，默认回退与主题分别验收 |
| P1 | 层次与间距规则 2.1、3.6，截图 | 数量总行和多条重复“读取世界资料”权重相同，读者难以找到实际读了什么 | 每个动作一行，摘要放第一层，条目名放第二层，弱化装饰 |
| P2 | 收尾规则 8.1，截图 | 浏览器三角、三行实心圆点与同样重复的文字竞争注意力 | 区分查阅与匹配的线性图标、尾部展开箭头、无重边框与大面积底色 |

### 7.2 排版样例

```mermaid
flowchart TB
  U["玩家　鸟儿，听过龙左剑吗？"] --> K["星芒轨道　关键词匹配 1 条世界书资料　⌄"]
  K --> A["助手　她停下手里的活。"]
  A --> T["双轨原子　查阅 1 条世界书资料，1 条角色资料　⌃"]
  T --- L["世界书　　三十年纵横，五十载无敌"]
  L --- R["角　色　　李鸟儿"]
  R --> B["助手　她把抹布往肩上一搭，朝柜台瞧了一眼。"]
```

以上为排版示例，不预设某个词一定命中某张世界卡。图中的连线只表示阅读次序。

| 状态 | 收起时 | 展开或交互 |
|---|---|---|
| 查阅进行中 | 双轨原子　查阅 · 执行中 | 轻微活动指示，不虚报数量，不展示参数 |
| 查阅成功 | 双轨原子　查阅 1 条世界书资料，1 条角色资料 | 世界书　条目名，下一行角色　李鸟儿 |
| 关键词 | 星芒轨道　关键词匹配 2 条世界书资料 | 每个名称独占一行，不展示命中的原话 |
| 失败 / 中断 | 静态双轨原子　查阅 · 执行失败 / 已中断 | 保留简短状态文字，无明细时无箭头或空面板 |
| 其他工具 | 双轨原子　工具名称 · 安全摘要 | 有 rows 时允许展开。图标、标题、摘要、行完全由契约决定 |

- 摘要沿用 13px 文本和 1.6 行高，动词 500，摘要 400。以 18px 线性图标起始，文字与图标间隔 8px，箭头在文字旁。行间距 4px，组间 12px，沿用 680px 阅读栏与消息间距。利用字重、对齐和留白降低干扰。展示文本按 label 与 summary 两个片段组合，连接符采用通用展示选项 `join: 'space' | 'dot'`，默认 dot，资料与关键词选 space，须在启动/终态和 SDK 契约中校验。进行中和失败统一 dot。
- 有内容用原生 details/summary 或等价无障碍按钮，整行可点。自绘小箭头替代原生 marker，展开内容缩进对齐文字起点，细引导线和两列布局，分类右侧为名称，长名折行。窄屏允许折行，不横向滚动、不隐藏数量。命中只有一种时省略零项。成功常态不额外显示“成功”。折叠行不添加卡片阴影和多余徽章。
- 单组多工具按声明顺序逐条展示，各自折叠。建议超过 3 项时只收起额外的已完成行，始终露出执行中、失败和中断，显示“另有 N 项”。保持稳定 key 和展开状态，状态变化不移动已聚焦元素。尊重 `prefers-reduced-motion`，文字说明与颜色并用。复用触控尺寸、焦点环和键盘操作，状态变化只礼貌播报一次。
- 时间线按 Run 内 afterMessageId 定位，同一锚点按 firstSeq 或 assistantSeq、order 排序。合并工具用 sessionId + runId + assistantEntryId + toolCallId，合并关键词用 sessionId + runId + batchId。迟到的 running 不能覆盖终态，重复通知忽略，缺锚点、冲突或序列缺口读 runs.get。读快照时统一缓冲三类增量，按序重放，失败重新读最近页。断线重连以权威快照修复，保留分页和既有滚动锚点。换会话清理缓冲、请求和展开状态。
- 默认 WorldStory 渲染；自定义主舞台可从 SDK 读取相同数据。工具和关键词都是消息的兄弟节点，移出复制、翻译、朗读、正文选择、作者正则与消息插槽的处理区域。无活动时不占位。

## 8. 决策、范围与恢复

| 评估项 | 结论 | 影响及建议 |
|---|---|---|
| 数据库 | 涉及 | 无新增表列，entries.ext_data 的严格解码和历史完整性要求变化。同版本旧记录缺少快照，建议确认版本可用后从 v48 切换至 v49 |
| 架构 | 涉及 | 通用 Agent 原语、SR 工具和装配根分层。能力实现与持久化分别归业务域 |
| 接口 | 涉及 | SDK ToolView、Run.keywordMatches、run.materials、可选 AgentRequest.tools、宿主与 HTTP 校验及授权拒绝结果同步更新 |
| 依赖 | 不涉及 | 沿用锁定的 Pi、Zod、React、SDK 语言与主题契约。无新运行时和 npm 依赖 |
| 安全 | 涉及 | 目录与正文外发、模板环境、宿主身份、插件隔离、历史标题可见性、日志和广播范围均须单测 |
| 兼容策略 | 涉及 | 沿用用户此前明确的无旧数据兼容约束。旧库拒绝、无双读、无隐式迁移。未选择工具的有效调用继续遵循现有正式契约 |

**已做的设计验证**。用本仓库安装的 TypeScript 和 Pi 类型在内存中拼装第 3、4、6 节核心类型和示例，缺失的领域实现使用声明桩。严格检查通过，确认工具名保留字面量、params 不退化为 any，只要求 materials 时不能读 state 或 pluginData，空依赖不能读 materials。未验证真实 reader、授权分发、Pi 调度、数据库与新 UI 的运行效果。

**实施前需确认的业务决定**。以下是建议值，当前交付只包含设计。

1. **工作区切换**。推荐 v49 独立空目录，v48 原目录完整保留。旧条目无法可靠还原当时的名称、语言或可见性。不得复用同版本后用当前世界标题补历史。若须保留现有 v48 进度，暂停这一部分，另行评估历史缺失字段和迁移授权。
2. **哪些名称可公开**。建议将当前激活面板可见的 name、title 用于已加载且可公开的资料。需要确认从即时查询扩大到 SDK、SSE 和历史快照的可见边界，尤其涉及剧透和插件订阅。内部或不可判定条目采用前述最小展示。本期不擅自新增世界卡字段。具备明确公开名单的测试世界必须能完整展示示例。
3. **Capability 实际授权与费用**。推荐先完成协议与默认拒绝的执行路径，用服务端受信夹具验证授权成功。上线授权哪些插件、哪些条目可外发、允许哪些模型、请求上限与是否接受延迟最终文本均单独确认。推荐显式授权失败走结构化错误码，如 `AGENT_TOOL_UNAVAILABLE`，超限用 `AGENT_TOOL_BUDGET_EXCEEDED`。公开层不区分未注册和未授权，内部只保留安全的原因码和关联 ID。
4. **计数与语言**。推荐按成功读取次数显示，重复同项在明细标记次数，激活按唯一身份。关键词只显示本轮新增且非空的资料。历史使用执行时语言。更换语言、改名或卸载后，读取历史无需加载任何旧工具实现。

**可自主决定**。函数与测试文件的细分、局部命名、CSS 令牌映射、图标路径、列表合并实现可在上述契约内调整。无用户授权不部署、不清库、不写真实工作区、不开放插件权限、不变更世界卡格式、不升级 Pi。若授权边界、数据迁移或执行语义出现新冲突，按仓库偏差流程先停下确认。

**切换与恢复**。执行前记录客户端、服务端、工作区路径和版本。用临时目录验证新建与重开、旧库字节不变、版本匹配但结构非法拒绝。SDK、服务端、Web、内置舞台和打包端同步切换。回退时停新进程，保留新目录，用旧程序和旧目录恢复。新记录无法直接合并回旧库。权限或预算异常时先撤销对应入口授权，阻止后续调用，保留已提交的安全展示。

## 9. 计划文件树

`+` 新增，`~` 修改，`-` 移除，`→` 移动并重构。目录中同组文件按行末职责分工。只在对应阶段获准后实施。

```text
apps/server/
  ~ AGENTS.md                                  长期工具注册、授权和数据属主原则
  src/
    ~ app/usecases.ts                          组合根实例化注册表，按入口注入
    + app/agent-tools.ts                       对接领域公开服务与受限 reader 工厂
    + app/agent-tools.test.ts                  权限矩阵、模型消息与工具选择独立性
    ~ module/agent/index.ts                    导出通用协议、原语与调用绑定契约
    - module/agent/tools.ts                    原单文件拆分至 tools 子目录
    + module/agent/tools/definition.ts          泛型定义、上下文、schema 与类型推导
    + module/agent/tools/registry.ts            注册、按名解析、异构定义封装
    + module/agent/tools/bind.ts                注入、Pi 适配、校验、取消与安全错误
    ~ module/agent/tools.test.ts               绑定及注册回归，改用纯计数假工具
    + module/tools/index.ts                     SR 内置工具集合、供组合根装配
    + module/tools/readers.ts                   SR 只读能力端口，复用 SDK DTO
    + module/tools/policy.ts                    场景允许列表、授权与范围判定
    + module/tools/read-materials.ts            原 narrative/tools/read-materials.ts 迁入
    + module/tools/read-materials.test.ts       同名测试迁入，增加公开标题与输出校验
    ~ module/agent/testing/stage-provider.ts    工具名和样例输入由集成用例传入
    + testing/tool-contracts.ts                 编译期类型正反例
    ~ testing/architecture.test.ts              固定依赖方向，不放宽 eslint
    ~ shared/transcript.ts                      移除工具名与资料读取特判
    + shared/materials.ts                       资料身份和结果语义的纯校验与投影
    + shared/activity-display.ts                通用状态文案、公开字段白名单、限长
    + shared/material-display.ts                资料名称与分类计数，关键词与工具共用
    ~ platform/errors.ts                         受控拒绝与预算超限错误码
    ~ shared/events.ts                          新增关键词批次事件
    ~ domains/context/{index,materials,session-messages}.ts
                                                授权目录、独立 reader 工厂、公开名称
    ~ domains/context/stages/{activation,render}/index.ts
                                                区分内部标签与公开名，传递回放引用
    ~ domains/context/context.test.ts           去重、窗口、空白与模板边界
    - domains/narrative/tools/context.ts        删除本地装配和共享执行上下文
    - domains/narrative/tools/read-materials{,.test}.ts
                                                移入 module/tools，旧目录清空
    ~ domains/narrative/{index,runs,execute,execute-run}.ts
                                                选择工具、作用域、事务后发布匹配
    ~ domains/narrative/{messages,record-run}.ts
                                                原生回放引用、调用快照、事件与恢复
    ~ domains/narrative/{runs.test,turn-log}.ts 批次回归与调试脱敏
    ~ domains/capabilities/{request,agent,agent-log}.ts
                                                显式选择、计量、预算和事件边界
    ~ domains/capabilities/{agent,stage-plugin}.test.ts
                                                来源、撤销、单次和多轮回归
    ~ domains/sessions/index.ts                  公开只读投影类型及提交结果
    ~ domains/sessions/{entry,types,transcript}.ts
                                                严格解码与两类视图投影
    ~ domains/sessions/{service,repository}.ts   事务、批量读、恢复与整轮返回
    ~ domains/sessions/{service,state-routes}.test.ts
                                                事务与公开查询测试
    ~ infrastructure/database/{workspace,connection.test}.ts
                                                版本预检及新旧库隔离
packages/sr-sdk/src/
  + activity-icon.tsx                           已实现，宿主与舞台共享原子和星芒图标
  ~ agent-contract.ts                           可选工具请求和临时 Agent 契约
  ~ tool-contract.ts                            展示结构、ToolView 与 KeywordView
  ~ stage-contract.ts                           Run、事件和订阅类型
  ~ stage/capabilities.ts                       若需调整传递逻辑，保留 Hook 与命令共用入口
  ~ stage/{index,world-story}.tsx               公开导出及时间线渲染
  + stage/activity-row.tsx                      图标、标题、折叠、状态和明细
  ~ stage/merge-tool.ts                         保留幂等与终态保护
  + stage/merge-activity.ts                     关键词合并、排序、锚点与修复
apps/web/
  ~ src/features/sessions/SessionContextActivation.{tsx,module.css}
                                                已实现，世界书条件标记
  ~ tests/{fixtures/inn-slots.tsx,modal.test.mjs}
                                                已实现，镜像几何、动效和条件分流
  ~ src/stage-host/commands.ts                  允许 tools 字段，宿主仍绑定身份
  ~ tests/stage-host.test.mjs                   桥白名单、事件乱序与恢复测试
  + tests/fixtures/story-activities.tsx         真实舞台、语言、主题与视口夹具
  ~ tests/fixtures/{inn-slots,story-stop-notices,story-turn-actions}.tsx
                                                补齐 Run 字段
~ scripts/session-stage.test.mts                从业务夹具传入工具，覆盖跨层 SSE
~ docs/runtime/{server-narrative,server-http,server-events}.md
                                                存储、权限、预算、查询与事件
~ docs/runtime/{local-development,desktop,android}.md
                                                如批准新版本，说明工作区切换
~ docs/sdk/{02-session,03-events}.md            工具选择、展示和订阅示例
~ docs/reference/world-card.md                  公开标题、触发和计数语义
~ docs/design/UI-SPEC.md                        舞台活动行与可访问性
```

实施阶段按调用链补齐受影响的工厂注入、测试夹具和已有错误码映射。无需为改名改动无关文件。具体测试输入、故障注入点与交付标准见[任务清单](SR全局Agent工具体系任务.md)。
