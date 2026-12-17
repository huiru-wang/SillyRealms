# V1 原生 Agent Runtime 改造方案

修订版 1.2 · 2026-12-17 · [实施任务与验收](V1原生AgentRuntime改造任务.md)

本版替代 1.0。以根工程 V1 为基础，落实本轮确认的产品边界。V2 仅参考定义、上下文提供方和工具声明的设计。1.2 已纳入执行期间的确认。文件树和原 V1 路径保留为改造前的计划记录。现行调用契约见[运行时文档](../docs/runtime/server-narrative.md)。

## 1. 决策摘要

**Agent 负责一次推理，Run 负责一次有记录的执行，Thread 负责连续对话。** 世界卡提供内容、定义、变量和工具。插件可使用同一组公开能力。Agent 不需要世界、Session、Thread 或数据库就能运行。

| 使用意图 | 调用 | 创建 Run | 记录消息 | 用量归属 |
| --- | --- | --- | --- | --- |
| 推进对话 | `thread.run(...)` | 是，归属该 Thread | 写入该 Thread 的 Entry | 本轮 usage，结算时累计至该 Thread |
| 单独执行并留存 | `runs.start(...)` | 是，thread_id 为 NULL | 只归独立 Run | 只写该 Run |
| 临时推理，直接取结果 | `agent.execute(...)` | 否 | 不写入 | 结果返回本次汇总，不入库 |
| 读取对话的有效上下文 | `thread.getContext()` | 否 | 只读 | 无推理、无计量 |
| 把业务结果附到既有 Run | `runData.set(...)` | 否 | 只写指定业务键 | 不改变任何 usage |

独立 Run 的入口名建议为 `runs.start`，与是否提供 context 无关。调用方明确选择是否留存。单纯借用 Thread 上下文永远不产生归属关系。

### 1.1 已确认范围

- 在 V1 中提取统一的 `agent.execute`。对话管理和独立 Run 复用它。删除叙事与 capability 的双执行链、专用参数和第二套计量。AgentDefinition 替换预设，ContextProvider 提供变量，ToolDefinition 全局声明、按次绑定。
- 保留 V1 已经分离的用户历史与模型上下文，原样转移其读取语义到 Thread，补齐滑窗边界持久化。保留真实滚动摘要、预算、工具回放和中断恢复。
- 完全移除自动状态更新、Run 级状态读写、定义、开局初始化、逐轮继承、面板和模板注入。保留 global、session 两个已有状态作用域。只提供通用 `run_data`，将来另行设计 Run 级状态。
- 使用 `runs.usage` 与 `threads.usage`。最小持久计量单位为 Run。一个 Thread 同时最多一个活动 Run，客户端阻止重复提交。
- 只改造现有世界、会话、舞台和插件的必要调用。无 Agent 管理、编辑、独立对话或运行记录页面。原有玩家对话历史、停止、进度和用量展示保留。

### 1.2 明确排除

无旧接口、旧包格式或旧库兼容，无数据迁移、双写或自动清库。无预设转换器、持久任务调度、状态提案、独立事件账本、请求级记录、通用幂等框架、性能优化专项或压测门槛。图片、TTS、模型连接探测保持现有用途和入口。多分支、记忆、私聊产品及动态执行第三方服务端代码不在本期。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及。新基线与直接汇总 | 涉及。Agent、Run、Thread 分层 | 涉及。SDK、HTTP、世界及插件声明 | 不涉及新增外部依赖 | 涉及。上下文、凭据和命名空间隔离，不增加身份鉴权 | 不涉及兼容和迁移。明确破坏性切换 |

## 2. 两个主要场景和一个显式选项

### 2.1 主线推进

```ts
await thread.run({
  agentId: 'narrative',
  input: '我走进餐馆'
})
```

当前 Thread 已由宿主绑定。它负责受理、创建 Run、读取上文、保存输入与新增消息、推进历史、结算与释放活动占用。推理全部交给 Agent。普通对话、插件自己的对话和世界主线遵守相同规则。

### 2.2 复用主线最新回复生成建议

```ts
const context = await thread.getContext()

const result = await agent.execute({
  agentId: 'action-suggestions',
  context,
  input: '生成三个行动建议'
})

if (result.finishReason === 'stop') {
  const items = parseSuggestions(result.text)
  await runData.set({
    runId: context.runId,
    key: 'suggestions',
    value: items
  })
}
```

这里的 `parseSuggestions` 是插件自己的校验。调用方决定是否保存。仅展示时可省去最后一步。平台按插件包 ID写入命名空间，插件不传 namespace。执行过程中主线即使已进入下一轮，结果仍指向读取上下文时固定的 Run。渲染前核对当前轮，禁止旧建议覆盖新草稿。

### 2.3 需要独立记录时显式创建

```ts
const result = await runs.start({
  agentId: 'action-suggestions',
  context: await thread.getContext(),
  input: '生成三个行动建议'
})
```

这与 2.2 是两种可选用法，一次业务动作只调用其中一个。此例生成独立 Run，拥有自己的 ID、输入、回答、工具、终态和用量，可按 ID 查询与停止。可以不传 context。绝不创建隐形 Thread，也不把借来的消息复制成独立 Run 的历史。不额外提供管理界面。

## 3. 分层与所有权

```mermaid
flowchart TD
  UI["用户、世界卡、插件、服务端调用"] --> Host["Host 与 SDK 绑定"]
  Host --> T["thread.run"]
  Host --> Q["thread.getContext 只读"]
  Host --> S["runs.start 独立留存"]
  Host --> A["agent.execute"]
  T --> L["Run 生命周期与记录"]
  S --> L
  L --> A
  T --> H["Thread 的历史和上下文读取"]
  Q --> H
  H --> D["SQLite"]
  L --> D
  C["受信装配的定义、变量、工具、模型"] --> A
  A --> P["Pi 推理、工具、摘要与用量累加"]
  Host --> B["runData 独立读写"]
  B --> D
```

| 模块 | 拥有的职责 | 不应知道的内容 |
| --- | --- | --- |
| `module/agent` | Definition 校验、变量合并、节点展开、预算、Pi、工具、摘要、取消、本次用量 | Session、世界卡、插件 ID、表结构、Thread 锁、业务保存 |
| `domains/threads` | Thread、Run、Entry 的同一仓储和短事务。内部区分 Thread 查询、Run 记录、收尾恢复和独立运行用例 | 世界字段、状态规则、建议结果的结构 |
| `domains/run-data` | 额外业务数据的读取、写入、版本与删除；按 runId 定位记录 | 业务 key 和 value 的语义 |
| `domains/sessions` | 世界会话、主 Thread 绑定、角色、模型配置与会话状态 | 历史 SQL、摘要切点和 Pi 的执行过程 |
| `domains/context` 与 World | 世界模板环境、资料选择、资源和资料工具绑定 | Agent 循环、计量和生命周期 |
| 插件域与客户端扩展 | 安装、启停、真实实例、包贡献和自己的结果解释 | 服务端私有上下文、其他来源的业务数据 |
| 应用组合根 | 装配模型连接、凭据、代理、定义、Provider、工具和组件来源。协调跨域事务 | 具体作品的提示词与业务分支 |

`thread.run` 使用公共 Run 执行流程并加上 Thread 的受理与提交职责。独立入口复用相同流程，归属为空。两者都调用同一个 `agent.execute`，内部只订阅类型化的执行事实，例如输出增量、助手完成、工具返回、摘要采用和用量变化。订阅处理器可以阻止持久化失败后的继续执行，不能替换模型循环。直接 execute 无持久化订阅。禁止通过 `persist`、`isNarrative`、`runUpdate` 或伪造会话切换内部模式。

### 3.1 服务端和 SDK 契约

```ts
type AgentContext = Readonly<{ threadId: string, runId: string }>
type ExecuteInput = {
  agentId: string
  input: string
  context?: AgentContext | { messages: readonly InputMessage[] }
  modelConfigId?: string
  options?: GenerationOptions
}
type ThreadInput = Omit<ExecuteInput, 'context'>
type ExecuteResult = { text: string, finishReason: 'stop' | 'length', usage: Usage }
type RunResult = {
  runId: string
  status: 'completed' | 'stopped'
  text: string
  stopReason?: string
  usage: Usage
}
interface Agent {
  execute(input: ExecuteInput, controls?: Controls): Promise<ExecuteResult>
}
interface Thread {
  run(input: ThreadInput, controls?: Controls): Promise<RunResult>
  getContext(): Promise<AgentContext>
}
interface Runs {
  start(input: ExecuteInput, controls?: Controls): Promise<RunResult>
  get(runId: string): Promise<RunView>
  stop(runId: string): Promise<void>
}
```

`Controls` 负责取消、超时及可选的受理和进度通知。三种调用均可通过 SSE 获取进度和结果。创建 Run 的普通 JSON 请求先返回 202 与 runId，可按 ID 查询结果。SDK 的 await 语义为取得最终结果，受理通知提供停止目标。execute 直接返回结果，调用错误、超时、取消通过统一错误结构返回可知用量，不产生后台记录。服务端与客户端之间只传可序列化数据，Promise 和订阅留在本地。

SDK 在 `SRCapabilities` 中声明 `agent`、已绑定的 `thread`、`runs`、`runData`，由 `createCapabilities` 为 Hook、命令和宿主统一创建。无对话绑定的调用方仍可使用 agent 和 runs。宿主负责绑定 ID、来源、当前模型和组件生命周期，不接收服务端回调。Thread 绑定在操作开始时固定，切换页面不得改变已发出操作的目标。

## 4. AgentDefinition、ContextProvider、ToolDefinition

### 4.1 定义来源与选择

定义由内置文档、世界卡及插件包提供，本版按包加载，无需定义管理服务或额外版本表。注册时用归属与局部 ID 保证唯一，加载后不可变，执行固定本次定义。应用内置 `narrative` 与建议插件提供的 `action-suggestions` 可按已绑定作用域解析。重复或歧义直接报错。删除预设 CRUD、默认预设字段和固定 narrative 节点枚举。世界可声明推荐定义，已有会话直接绑定有效 agentId。普通玩家不需要创建或编辑 Agent。

```ts
type AgentDefinition = {
  id: string
  name: string
  contextProviders: string[]
  tools: string[]
  nodes: PromptNode[]
  contextStrategy: {
    strategy: 'sliding_window' | 'rolling_summary'
    maxContextTokens: number
    maxOutputTokens: number
    summaryPrompt?: string
  }
}
type PromptNode = { id: string, enabled?: boolean } & (
  | { type: 'template', role: 'system' | 'user' | 'assistant', content: string }
  | { type: 'context' }
  | { type: 'summary' | 'history' | 'messages' }
  | { type: 'input' }
)
interface ContextProvider {
  id: string
  resolve(scope: Readonly<ExecutionScope>): Promise<Readonly<Record<string, JsonValue>>>
}
```

建议使用原生 context 插槽承接调用方传入的有序上下文，避免让插件重组摘要、资料和工具配对。template 可在任意合法位置，节点 ID 唯一。主线定义通常为若干模板、context、input；建议定义通常为 context、任务模板、input。每个定义至多一个有效 context 插槽。收到非空 context 却没有插槽则报配置错误。input 只展开一次，附加资料按 V1 发送顺序放在当轮输入之后。显式消息可作为只含公开消息的上下文传入，受角色和来源校验。禁止客户端提供伪造的历史工具事实。

需要独立安排摘要、历史和显式补充消息时，可使用 summary、history 和 messages 分项节点。它们与整体 context 插槽二选一，按同一次读取结果投影，各段只展开一次。使用分项节点时只读取已选择的段，滚动摘要需有对应插入位置。完整借用主线时使用整体插槽，以保留生效顺序。

### 4.2 扩展规则

1. 区分全局已注册、当前场景可用、定义已选择和本轮实际使用。只解析已选且本轮需要的 Provider，不扫描所有插件。不依赖 EJS 表达式分析。多个 Provider 共享固定的业务视图，每个至多解析一次。
2. Provider 仅贡献 JSON 变量，不读写对话历史、不拼装 Agent 消息。顶层冲突和保留键冲突报错，插件变量按所属包隔离。复用 QuickJS、EJS、YAML、时限、大小限制与冻结。变量键不得直接拼接为可执行代码。历史、输出和补充正文均按数据使用。
3. 世界提供语言、用户、角色、世界书、资源、global 和 session 等变量。世界适配器在主线受理前按 V1 渲染用户模板一次，回执、Entry 和推理复用同一文本。普通 execute 输入默认是字面量。工具续调不重新渲染初始节点。
4. 保留 V1 常驻、关键词、按需和禁用资料模式。关键词仍按最近两轮独立扫描，沿用排序和去重。应用在 Thread 读取结果上组合世界资料，通用执行器只处理带来源的消息和受保护组。资料以通用附件及来源引用保存。模板节点只编排消息，移除独立资料激活逻辑，按需读取由工具负责。借用上下文不重新命中资料或回写来源。
5. 全局工具沿用 [SRToolDefinition 和 bindTool](../apps/server/src/module/agent/tools.ts)。定义声明 ID、参数与结果校验、执行和显示。全局登记不捕获当前会话。每次绑定取定义选择、来源启用和资源范围的交集。世界目录为空时不声明 `read_materials`。历史工具结果只回放。核心校验调用与返回配对，资料引用校验归工具自身。
6. 世界与插件贡献声明及受限的宿主读取器。插件代码仍在隔离客户端执行，不加载包内任意服务端 JS。禁用或卸载时撤销绑定、取消所属临时操作并释放订阅。历史展示依赖已保存的显示值，不要求旧工具仍可调用。本版不做跨进程第三方工具执行框架。

## 5. 从 Session 提取 Thread，保留两条读取路径

V1 的 [SessionRepository](../apps/server/src/domains/sessions/repository.ts) 已有 `readRuns`、`#runMessages`、`contextHistory` 和 [独立游标解析](../apps/server/src/domains/sessions/run-query.ts)。改造时先转移归属，保留原有查询形状、访问范围和回放规则。

| 路径 | 输入与查询 | 必须保持 |
| --- | --- | --- |
| 玩家历史 | 用 thread_id 和 beforeSeq 对 runs 倒序 LIMIT limit+1，只对本页 Run ID 一次批量读取消息 | 现有页大小、顺序、开局、活动轮、stopped、partial 和工具视图。不会因滑窗或摘要丢失 |
| 下一轮上下文 | 在固定 tip 内定位最近合法 compaction、firstKeptEntryId、保留输入与可复用滑窗，再做 Entry 范围读 | 不走历史分页接口，不取被覆盖的旧正文。过滤非法工具调用及孤立结果 |
| 复用有效上下文 | `getContext()` 复用同一上下文读取器，固定最后一次成功对话的有效范围和最终回复 | 纯读取，不新建 Run，不推理，不触发资料或写回 |
| 运行记录 | 按归属和稳定 seq 游标做数据库分页 | 只取轻量 Run 列。保留查询能力，本期没有列表页面 |
| 用量 | 单轮直接读 runs.usage，累计直接读 threads.usage | 不加载消息、不扫描历史 Run |

保留开局零用量 Run 与首条回复，创建 Session、主 Thread、开局及 session 状态同一短事务完成。开局不会调用模型，不生成 run_data。普通 Thread 无需开局、世界或 Session。

### 5.1 thread.getContext 的精确定义

本方案将“主叙事的有效上下文及最新回复”定义为**来源轮最后一次有效主推理实际采用的逻辑消息序列，加上这次推理的最终助手回复一次**。不包含供应商传输元数据、凭据、隐藏思考、旧工具声明、被裁掉的前缀或未命中的资料。保留当时已生效的必要模板消息、摘要、输入、资料、工具调用和配对结果。插件不能直接导出这些内部消息。

- 固定来源。默认选择 Thread 最近成功完成的对话 Run；有活动轮时只读已完成边界，不读半条生成。仅有开局时返回开局。无可用来源时报 CONTEXT_UNAVAILABLE，独立 execute 也可以主动省略 context。自动输入预测只响应刚成功的来源，不能把已停止轮误认成成功。下一轮主线依旧遵循 V1 对合法已停止内容的回放规则。
- 记录必要信息。复用 V1 已有 `runs.context_checkpoint_json`。按最后一次主推理保存采用窗口、摘要 ID、输入与结果边界和必要节点顺序。消息、资料、工具和回复通过既有 Entry 范围或单点引用恢复。对无法从 Entry 或稳定引用恢复的动态模板，只保存一次当轮实际生效文本。禁止复制整段展开历史、保存所有前序 ID 或逐次快照。最终回复以自身 Entry 引用追加一次。
- 只读复用。返回的 AgentContext 有只读 runId 和受控来源引用。SDK 经隔离桥接只传来源定位信息。服务端应用在调用纯 execute 前复核 Thread 归属、固定终点和可见性，按该边界将引用解析为有序消息。纯推理层接收消息，不访问 Thread 仓储。来源已删除或不完整时明确失败，不自动换成最新轮。不得用当前世界变量重渲染旧内容。
- 执行新任务。收到 context 的 Agent 按自身定义插入上文、任务说明和本次 input。按目标模型预算再次限制本地视图，保留最新回复和必要配对，预算不足明确报错。所有本地裁切、临时摘要或新工具结果都不能推进来源 Thread。新工具只来自当前 Agent 的工具声明。
- 新对话与借用不同。下一轮 `thread.run` 用当时配置重新构建主线模板，再组合历史，不能把上一轮完整模板串入下一轮。借用执行只使用固定来源，不再读一次全历史，也不重复插入主线最后一条用户输入。

**样例**　R1 先查询菜单，再答复“今天有牛肉面”。调用建议 Agent 后，实际消息中有本次主线输入一次、菜单工具配对一次、最终答复一次、建议指令一次。无新菜单查询。即使读取 context 后 R2 已完成，建议也不得包含 R2。重启后按同一来源恢复，消息顺序不变。

### 5.2 持久化滑窗边界

沿用 V1 [预算与压缩](../apps/server/src/domains/narrative/compaction.ts)。现有 rolling_summary 通过模型合并 previousSummary 与新淘汰内容，持久化 compaction Entry；sliding_window 已算出切点，但只返回本次尾部。只补齐后一项跨轮读取所需的数据。

1. 在 `runs.context_checkpoint_json` 的 window 部分保存 `firstKeptEntryId`、可选 `retainedInputEntryId`、`compactionId`、有效上界和与选择有关的策略标识。记录当前 Run 最终采用的边界；本轮未再裁切也要传递有效边界。窗口只含元数据。
2. 下一轮先定位同一 Thread、tip 之前的有效摘要，再用 ID 求下界。滑窗有效时取摘要与滑窗下界中较晚者，SQL 用 `seq BETWEEN floor AND tip` 取正文。需要保留且在下界前的本轮用户输入单点补取一次。不得沿用跨线程、逆序或从 toolResult 中间开始的边界。
3. 无新边界或本轮未实际发出有效主请求时沿用最近有效记录。失败的候选和溢出拒绝不推进滑窗。已成功保存的摘要继续遵循 V1 恢复语义。策略或预算变化时从合法摘要边界重算，滑窗遗漏区间不能视为已经摘要。模型、工具或可见前缀发生改变时重算估值，不能因此删除已有摘要。
4. 保留固定节点、首次资料、用户输入、工具成组切分、滚动摘要 90% 触发与 60% 目标、每次续调重算、无输出溢出时至多一次强制压缩重试。禁止重做已完成工具。现有实测基线只作为估值依据，和滑窗读取边界分开，不依赖持久请求 ID。

## 6. 数据库

### 6.1 最小结构

V1 没有独立 threads 表。按已指定的 `threads.usage`，本版从 sessions 抽出必要的 threads。除此之外只新增用户指定的通用扩展表 run_data。复用 runs、entries，AgentDefinition 来自资源与注册表。删除 presets 表及相关引用。无额外版本表、上下文表、用量表、事件表、任务表或提交去重表。

| 对象 | 目标结构与所有权 |
| --- | --- |
| sessions | 业务会话引用主 thread_id，保留 world_id、角色、配置与 session 状态。tip 移到 Thread，移除 narrative_preset_ref；有需要的绑定改为 agentId |
| threads | id、tip_entry_id、usage、创建与更新时间。可独立存在。历史以 runs.seq 推进，不另维护一套前序链 |
| runs | 保留 id、seq、status、stop_reason、时间、context_checkpoint_json。session_id 改为可空 thread_id，增加 agent_id 和 usage，删除 state、metrics_json |
| entries | 原生消息、工具、附件和摘要。run_id 必填，thread_id 允许独立执行为空。保留 id、parent_id、seq、payload、ext_data、status 和时间。归属与父链由仓储事务校验 |
| run_data | 每个 Run 下的命名空间键值数据。业务按需写入。不是消息、窗口、用量或专用状态表 |
| worlds、app_settings、插件包 | 清除预设外键和旧字段。使用注册的 Agent ID 或来源声明，模型配置及其凭据关系保持 |

Thread 内 Entry 的 seq 按 Thread 连续递增，独立 Run 内按 Run 递增。带 Thread 的 Entry 必须属于指定 Thread 的 Run，独立 Entry 必须属于 thread_id 为空的 Run。避免 SQLite 的 NULL 使约束失效，通过生成列 scope_id 将独立 Run 映射为唯一范围，对 (scope_id,seq) 设唯一约束。工具结果唯一性以 (run_id,assistantEntryId,toolCallId) 保证，用户输入按 run_id 唯一。独立执行无父 Thread，不能把来源 tip 当新记录的 parent。删除 Thread 时清理其所属 Run、Entry 与 run_data，借用它的独立 Run 按自身归属保留，不能凭旧引用继续读取已删除的来源。

```sql
CREATE INDEX idx_runs_thread_page ON runs(thread_id, seq DESC);
CREATE UNIQUE INDEX idx_runs_thread_active ON runs(thread_id)
  WHERE thread_id IS NOT NULL AND status IN ('running','stopping');
```

上面两项承接 V1 原有 Session 索引。保留 Entry 范围、按 Run 批量读和有效工具配对的必要索引。仅根据实际新结构调整约束。

### 6.2 run_data 表按指定 DDL 落地

```sql
CREATE TABLE run_data (
  run_id      TEXT NOT NULL,
  namespace   TEXT NOT NULL CHECK(length(namespace) > 0),
  key         TEXT NOT NULL CHECK(length(key) > 0),
  value       TEXT NOT NULL CHECK(json_valid(value)),
  version     INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,

  PRIMARY KEY (run_id, namespace, key),
  FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX idx_run_data_namespace_key
  ON run_data(namespace, key, run_id);
```

- 宿主从已验证来源派生命名空间。插件 `plugin:sr/relationship`，世界卡 `world:restaurant`，平台内部建议 `platform:sr`。外部接口不接收 namespace。按调用来源及当前实例解析数据归属。
- SDK 提供当前命名空间内的 `get({runId,key})`、`set({runId,key,value,expectedVersion?})`、`delete({runId,key,expectedVersion?})`。key、JSON value 由调用者定义。读不到返回缺失，已存 JSON null 与缺失区分。首写 version=1，覆盖仅更新该行并递增版本、保留创建时间。提供期望版本时条件写入，不匹配明确返回冲突。删除再创建从 1 开始。
- 所有读写必须带明确 runId，不能默认改写最新一轮。调用方负责业务值校验。平台负责 JSON、归属、命名空间和版本。不同键、不同来源互不覆盖。未启用或卸载的扩展不能继续操作数据，记录随所属 Run 删除。读取历史或模型上下文不自动加载 run_data。
- 不注册特殊 `state` 键，不约定其 schema，不初始化默认值，不从前轮复制，不自动触发推理、提示词注入或状态事件。将来 Run 级业务可基于此表另行设计。现有插件包级数据仍由插件域维护。

## 7. 用量与结算

### 7.1 只有两级汇总

```ts
type Usage = {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  complete: boolean
}
```

建议两列使用相同 JSON 结构，初值为各项零且 complete=true。数值表示已知合计。任一已发生的推理用量缺失，则 complete=false，保留其他已知值。缓存拆分包含在 inputTokens 内，不重复加。保留最近可用的模型、窗口上限、实测输入和上下文构成，作为 Run 的上下文诊断，与累计 usage 分开。

- 一次执行内部使用一个累加器。所有模型返回走同一个归一入口，按实际发生把主推理、滚动摘要、工具续调、失败后重试的用量逐次加到当前总数。无模型调用的工具本身不额外计入模型 Token。禁止把最终助手 usage 再加一次。Pi 原生消息保留协议必要内容，不作为第二套统计来源。
- 不设计 Request 实体、请求 ID、逐请求数组、请求表、计量明细表或跨 Run 查重。删除原 metrics_json.main.requests、summaries 等聚合路径。失败摘要即使未采用，其已知费用也计入本轮。
- 有 Run 的执行可在已知计量变化时把累计值覆盖到本轮 `runs.usage`，不增加 Thread。崩溃时恢复最后保存的已知值，无法确认部分标不完整，没有证据时不补零冒充完整。直接 execute 仅通过返回值或错误提供汇总，不计入任何 Run 和 Thread。
- Thread 的 usage 表示其已结算 Run 的累计用量。活动轮单独显示本轮进度。查询累计值直读 threads.usage，不扫描或重新聚合。独立 Run 只读自身 usage。没有跨 Thread 合账、账单页面或补账任务。

### 7.2 唯一结算事务

```mermaid
flowchart TD
  A["正常完成、停止、失败或启动恢复"] --> B["进入同一短事务"]
  B --> C{"Run 仍为 running 或 stopping"}
  C -- 否 --> D["返回已有终态，累计不变，不再通知"]
  C -- 是 --> E["闭合未完成消息和工具，条件写入终态及 runs.usage"]
  E --> J{"更新恰好一行"}
  J -- 否 --> K["回滚本次写入，核对已有终态"]
  J -- 是 --> F{"thread_id 非空"}
  F -- 是 --> G["对所属 threads.usage 增量加一次"]
  F -- 否 --> H["独立 Run 只计自己"]
  G --> I["提交后通知"]
  H --> I
```

用 V1 同步事务和条件更新实现，无外部 I/O。只有本次从活动态成功进入终态的 Run 才能参与累加。更新未命中直接返回既有终态，不发布新通知。Thread 更新失败则整笔回滚。停止、报错、超时及恢复也累计已发生的已知用量。重复收尾不会再加。启动恢复只闭合中断的消息和工具，不重放推理。原子性由同一事务保证，无需额外结算标记表。

**核账样例**　Thread 原有 100。主推理 30、摘要 10、工具续调 20、重试 5，本轮 65，结算后 Thread 为 165。再次触发结算仍为 165。借用上下文直接执行产生 8，结果报告 8，数据库无新增。另一笔显式独立执行产生 12，独立 Run 为 12，原 Thread 仍为 165。

### 7.3 并发边界

仅保留两条防重复提交规则。服务端用 Thread 活动唯一约束和现有进程内受理锁阻止同一 Thread 并发写入，stopping 也占用。客户端从提交开始禁用同一操作，终态或提交失败时释放，键盘、按钮和命令使用同一 pending 状态。不同 Thread、独立 Run 与只读借用不互相占用。

不生成幂等请求号，不做内容摘要去重、自动重发或分布式锁。回执丢失先刷新现有对话状态，不能证明是否受理时不自动重试。跨窗口在前一轮结束后重复提交、独立 Run 和 execute 的重复调用不保证服务端去重。活动约束、工具配对、用量条件结算和业务数据版本分别保护各自的数据正确性。

## 8. 删除 Run 状态与接通现有产品

### 8.1 彻底退役的行为

- 删除自动状态更新提示词、订阅、触发事件、SSE 特殊过滤、关机处理、`runUpdate` 参数、`buildRunUpdateMessages`、`includeCurrentTurn` 专用分支、前序状态读取和写回。主线完成没有自动状态推理或补偿待办。不得把它改写成默认插件、工具或后台订阅。
- 删除 `runs.state` 和 hasRunState 投影，删除 state.query、state.update 的 run 目标、`state.run` 模板变量、Run 状态检查器和每轮状态按钮。世界声明只允许 global、session，开局不再配置 Run 状态覆盖。UI、SDK、路由和校验器同步收口。保留回合操作中无关的手册等功能。
- 当前 [useSRState](../packages/sr-sdk/src/stage/context.tsx) 默认读取 run。新签名要求明确 global 或 session，逐个更新调用方，避免悄悄把原读写定向到其他作用域。保留全局与会话级的显式操作、校验、通知和写保护。创建会话仍初始化 session 数据，绝不初始化任何 Run 的业务键。
- 本轮指令优先于早期“state 迁入 run_data”的设想。删除字段后不承接旧状态值，不生成专用命名空间或 API。将来若恢复此产品能力再单独设计。

### 8.2 已核实的真实调用方

| 调用方 | 当前依赖 | 本版适配与验收 |
| --- | --- | --- |
| 标准叙事 | `data/initial/presets/标准叙事.json` 含 messageState | 重写为 AgentDefinition，删除该节点和状态更新要求。已有世界资料、角色、资源、输入与摘要保留 |
| 《小饭馆》1.0.22 | `InnHeader.tsx` 读取 run，世界定义有每轮营业、场景等字段 | 发行符合新格式的内置包。移除无数据来源的动态读数和订阅，不伪造余额、营业或时段变化。开局、对话、菜单等资料工具仍可用 |
| 《教妹妹开车》1.1.0 | 开局覆盖 lessonScene，世界模板读 state.run，`DrivingStage.tsx` 查询 run | 由作品使用已选择的 openingId 表达初始场景。建议 Session 保留该稳定选择并通过世界变量和 SDK 只读提供，沿用作品已有 lesson 会话数据。逐个开局检查，不能统一降为默认场景 |
| 行动建议 1.4.1 | 手动 /suggest 和自动输入预测各自调用旧 runAgent | 两个组件都改用 getContext + execute。手动建议与预测保持分离，候选不覆盖草稿。只在需要保存时显式写自己的 run_data。按当前来源限制并发，组件释放即取消，不让历史加载触发预测 |
| 现有 Web | 默认路由和导航指向预设，设置、Session、世界表单依赖预设列表 | 删除预设管理页、入口、编辑器与旧字段。建议首页落到已有世界库。主线使用绑定定义，保留模型、思考等级等现有配置。不新增管理或独立聊天页面 |

内置资源已随本版切换，新工作区使用更新后的 ZIP。旧作品依赖已删除接口的部分将失效，旧运行数值面板不会继续展示，这是移除能力的直接影响。

### 8.3 传输与事件

建议以现有 /api/v1 作为路由前缀。以下为新的操作契约，不保留旧叙事、旧文本 capability 和预设写入路由。

| 操作 | 传输 | 要点 |
| --- | --- | --- |
| agent.execute | POST /agent/execute | 直接返回结果和用量，取消随调用结束，无 run.created |
| thread.run | POST /threads/:id/runs | 受理后返回 runId，随后通过事件或按 ID 查询取得结果 |
| thread.getContext | GET /threads/:id/context | 只读固定来源引用，响应不含私密模型上下文 |
| runs.start | POST /runs | 明确为独立 Run，不接受写入 Thread 的参数 |
| 历史和用量 | GET /threads/:id/runs、GET /threads/:id/usage | 原分页、直接读汇总 |
| 记录及停止 | GET /runs、GET /runs/:id、POST /runs/:id/stop | 数据库分页、详情与取消。独立 Run 无需舞台 SSE 即可按 ID 查询 |
| runData | POST /runs/:id/data/get、set、delete | key、value、可选版本。namespace 由服务端填入 |

保留现有 Session SSE 的主线公开投影，Host 负责查询及流恢复。临时 execute 不广播主线完成事件。独立 Run 也不产生来源 Thread 的事件。断线和历史校准只恢复视图，不自动发起推理。客户端没有旧接口适配器。

三类推理都支持 SSE，统一提供增量、工具、摘要和用量进度。记录型流额外提供受理回执。命名空间从组件来源派生，用于区分不同包的数据。无 Agent 身份、权限模型或独立 Run 所有者。

## 9. 切换、验证与决策边界

- 根工程改造前库版本为 [v48](../apps/server/src/infrastructure/database/workspace.ts)。实施时使用新的空工作区和v49 schema。保留文件头、application_id 与完整 DDL 校验。旧库明确拒绝打开，不迁移、不重置、不静默选择其他库。新旧程序和数据目录分开。失败时停止新版并重新选择原程序及原目录，不能互相覆盖或声称新写入可回迁。
- 无自动状态更新、无 Run 状态读写、无旧兼容、无新增管理界面是已确认的验收变更。相关旧断言替换为“不会触发、不会写入、不能访问”的正反例。历史、上下文、工具和 global/session 的其他保障继续测试。
- 建议性细节包括独立 Run 入口名称、传输路径、默认取最近成功轮、动态模板的最小保存方式、平台命名空间、首屏和内置作品的具体呈现。不得据此扩大到新的状态系统、页面或通用执行框架。实施时若需改变已确认的边界，按仓库偏差流程确认。
- 验收以[任务清单](V1原生AgentRuntime改造任务.md)为准。计划阶段不执行代码重构、真实数据写入、发布或推送。

## 10. 计划文件树

以下为实施时的预计归属。迁移指代码职责转移，旧入口随后删除。大括号表示同目录文件。每项随改动同步迁移对应测试。

```text
apps/server/
  AGENTS.md、eslint.config.mjs                          修改  执行边界、表属主和 Pi 导入约束
  src/app/{services,usecases,mount,create-app,server}.ts 修改  装配、停止与恢复，移除状态订阅
  src/module/agent/
    {index,options,tools,to-pi-message}.ts               修改  唯一推理入口和 Pi 适配
    {execute,definitions,providers,context,usage}.ts     新增  定义与变量解析、上下文组装、单次汇总
    {input-budget,compaction,summarize}.ts               迁移  V1 预算与真摘要，解开 Session 依赖
  src/domains/threads/
    {index,service,repository,routes,types}.ts           新增  Thread、Run、Entry、查询和结算
    {history,context,record,run,usage}.ts                迁移  现有分读、有效边界、消息记录及汇总
    operations/{run-thread,start-run,recover}.ts         新增  两种有记录运行和中断收尾
  src/domains/run-data/{index,service,repository,routes}.ts 新增  受权键值操作与版本
  src/domains/sessions/
    {repository,service,routes,schema,types,projection}.ts 修改  只保留会话、绑定和业务视图
    {entry,run,run-query,transcript}.ts                  迁移  归 Thread，移除 Run 状态和请求明细
    operations/create.ts                               修改  开局绑定，无 Run 状态初始化
  src/domains/context/{index,session-messages,materials}.ts 修改  世界变量、资料与输入渲染
  src/domains/context/stages/                           修改  去除 Run 状态和历史重复捕获
  src/domains/worlds/{types,validation,update-validation,repository,service,routes}.ts 修改  新声明与开局
  src/domains/worlds/agents/{providers,tools}.ts         新增  作品贡献和按需读取
  src/domains/plugins/{package,archive,service,operations/install}.ts 修改  贡献加载与启停
  src/domains/state/{service,initial,types,routes,operations/update}.ts 修改  仅 global 和 session
  src/domains/state/snapshot.ts                         删除  Run 状态快照
  src/domains/{settings,initialize}/                    修改  移除预设依赖，加载内置定义
  src/domains/capabilities/{index,routes,caller}.ts      修改  保留媒体和舞台来源解析
  src/domains/capabilities/{agent,agent-log,request,run-state-update}.ts 删除  退役独立文本路径及特例
  src/domains/{narrative,presets}/                      删除  提取有效行为和测试后清退
  src/module/session-detail/index.ts                    修改  组合 Thread 与会话公开数据
  src/shared/{events,transcript,context-strategy,turn-outcome}.ts 修改  清理状态触发与业务依赖
  src/infrastructure/database/{schema,workspace,connection}.ts 修改  新库和版本校验
  src/infrastructure/{cache/index,events/session-events,initial-data/catalog}.ts 修改  活动保护、事件与资源
  src/module/agent/*.test.ts、src/domains/{threads,run-data}/*.test.ts 新增  推理与存储验收
  src/domains/{sessions,worlds,plugins,context,state,initialize}/*.test.ts 修改  业务边界和删除行为
packages/
  sr-sdk/src/{agent-contract,stage-contract,stage/capabilities,stage/runtime}.ts 修改  统一公开调用
  sr-sdk/src/{state-validation.ts,state-reference.ts,stage/context.tsx} 修改  删除 run 作用域
  sr-sdk/src/stage/{turn-actions,run-state-dialog,world-story}.tsx 修改/更名  移除状态，保留其他回合操作
  sr-sdk/src/preset-nodes.ts、sr-sdk/package.json         删除旧节点并修改导出
  sr-plugin-sdk/src/index.ts                           修改  包贡献契约
apps/web/src/
  app/{App,AppShell,ManagementData}.tsx                 修改  删除预设依赖和失效默认路由
  features/presets/                                    删除  旧管理和编辑页面
  features/{sessions,worlds,plugins,settings}/           修改  清理旧选择、状态界面和配置
  features/worlds/{OpeningState.tsx,opening-state.ts}     删除  开局 Run 覆盖
  stage-host/{commands,frame-commands,component-scopes}.ts 修改  受权桥接与取消
  frame.tsx、stage-frame-protocol.ts、transport/、i18n/    修改  新协议、错误及现有界面
apps/web/tests/                                        修改  主线、输入预测、手动建议、隔离和用量回归
data/initial/
  manifest.json、agents/                               修改/新增  定义清单与内置 Agent
  presets/                                             删除  旧资源
  worlds/、plugins/                                    修改  重新打包两张内置世界及行动建议
scripts/{bundle-runtime.mjs,world-card.test.mts,session-stage.test.mts} 修改  打包与真实调用测试
docs/{README.md,world-card.json}、README.md              修改  当前能力与作者格式
docs/runtime/agent-runtime.md、docs/sdk/agents.md        新增  执行、计量、扩展与调用规范
AGENTS.md                                              按需修改  仅更新变化的长期原则及链接
```
