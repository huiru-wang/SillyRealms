# Entries 与 Pi 工具标准化方案

提案 v1 · 2026-12-16 · 基于 `3d2e593` 和本地已安装的 Pi 1.5.0 · [可执行任务](Entries与Pi工具标准化任务.md)

## 1. 建议批准的设计

让一条 Pi 消息对应一条 `message`，让一次工具调用对应一条结果。模型回放读原始消息，剧情提取只读对白，舞台读安全的展示字段。这样同一条 assistant 里的思考、文字、多个调用和签名可以原样回放，前端可以独立演进，关键词扫描也不会误读参数里的词。

**五种组合按 type 与 role 解释。** 需求未逐行列出五项，下表是建议口径。数据库 `status` 表示消息写入状态。工具成败与 Run 成败相互独立。

| type | role | status | payload | 公开结果 |
|---|---|---|---|---|
| message | user | complete | `{message: UserMessage}` | 玩家正文 |
| message | assistant | streaming / complete / partial | `{message: AssistantMessage}` | 正文、允许展示的思考，工具独立展示 |
| message | toolResult | NULL | `{message: ToolResultMessage}` | 只投影工具摘要 |
| material | NULL | NULL | `{text, details: [MaterialRef]}` | 不生成对话或工具行 |
| compaction | NULL | NULL | `{summary}` | 沿用摘要阶段事件 |

- **需求已明确**。移除 `model_message`、`material_id` 和两处 `modelMessage`。按 Pi 原生结构保存消息，每次调用一条结果。关键词独立保存，资料加载与去重语义保留。工具共用定义、绑定和上下文，舞台支持四态。
- **提议的取舍**。关键词沿用每条资料一行。工具终态以结果提交为准。对已定稿、可识别但缺结果的调用补记中断。新库沿用现有独立工作区策略。影响验收的待决项见第 9 节。
- **范围边界**。不改卡包格式、预设、模型提供商、Run 状态机和计费方式。不加工具执行表、第二套调度器、客户端工具注册入口或新的插件读权限。不执行工作区迁移、清库、部署。

| 评估项 | 判断 | 主要影响 |
|---|---|---|
| 数据库 | 涉及 | entries 重建定义、部分唯一索引、数据库版本 |
| 架构 | 涉及 | 无业务依赖的绑定器，场景装配，sessions 独占写入和投影 |
| 接口 | 涉及 | 服务端工具契约、Run 查询、SSE、舞台 SDK |
| 依赖 | 不涉及 | 沿用现有 Pi 三包 1.5.0、Zod、node:sqlite、React |
| 安全 | 涉及 | reader 授权、结果校验、原生内容和公开信息隔离 |
| 兼容策略 | 待确认 | 建议独立新库，事件与 SDK 同步切换。旧档续玩、旧 active 订阅另行决策 |

## 2. 核对现状与风险

| 代码入口 | 现状 | 对设计的约束 |
|---|---|---|
| [配置](../apps/server/src/domains/narrative/execute.ts)、[通用 Agent](../apps/server/src/module/agent/index.ts)、[读资料工具](../apps/server/src/domains/narrative/tools/read-materials.ts) | 两个叙事入口已用原生 Agent，直接装配唯一业务工具 read_materials，reader 由闭包捕获 | 抽取声明、授权、注入和校验，保留 Pi 循环。当前 details 含整份 LoadedMaterial，会重复保存正文 |
| [记录器](../apps/server/src/domains/narrative/record-run.ts)、[仓储](../apps/server/src/domains/sessions/repository.ts) | 有可展示输出时写扁平字符串，原生消息另放 ext_data.modelMessage。纯调用和结果使用 payload.modelMessage。并发工具只有首启、末停两次通知 | 同一角色有两条读取路径。原生混合块实际已在终稿中保留，改造消除双存和分支 |
| [校验](../apps/server/src/domains/sessions/schema.ts)、[公开消息](../apps/server/src/domains/sessions/run.ts)、[开场](../apps/server/src/domains/sessions/operations/create.ts) | 校验器严格要求字符串，开场也写字符串。查询、savedMessageIds 以 type=message 当作可见性条件 | 直接更换 type 会出现空泡、混入结果，甚至泄露原始字段。开场和流式都要改 |
| [历史](../apps/server/src/domains/context/stages/history/index.ts)、[渲染](../apps/server/src/domains/context/stages/render/index.ts)、[激活](../apps/server/src/domains/narrative/messages.ts) | 模板依赖纯文本，回放分别查两处原文。仓储最近两轮 SQL 直接取 $.message.content | SQLite 会将数组作为 JSON 文本返回，字符串检查依然可能通过。整段 JSON 将把思考、调用名和参数引入关键词扫描 |
| [资料](../apps/server/src/domains/context/materials.ts)、[世界校验](../apps/server/src/domains/worlds/validation.ts) | 目录和可读集合来自同一快照。世界内角色与世界书 ID 互斥。历史判重用 id，激活按分类集合 | 身份拆成 kind、id 仍保留按 id 请求与判重，避免改变换卡后历史判重 |
| [执行](../apps/server/src/domains/narrative/execute-run.ts)、[压缩](../apps/server/src/domains/narrative/compaction.ts) | 以对象引用映射 entryId，Pi 先发历史消息事件。续调前可压缩，溢出可重放一次 | 保留真实请求起点、暂停回放、对象映射和已完成批次。不能把历史当新输出 |
| [独立 Agent](../apps/server/src/domains/capabilities/agent.ts) | 插件、世界命令和轮后更新走单请求，拒绝模型工具调用，session 关闭新增激活 | 统一工具接入机制。给这些入口授予工具会改变权限、请求数、用量与事件，需另定契约 |
| [舞台](../packages/sr-sdk/src/stage/world-story.tsx)、[归并](../packages/sr-sdk/src/stage/merge-output.ts) | SDK WorldStory 只在底部显示全局“读取世界资料”，缓存和缺口修复只处理 delta | 要同时支持历史、并发、重连。Web host 已转发 runs.query/get，主要 UI 位于 SDK |

### 运行证据

在本机用 `@earendil-works/pi-ai` 的 fauxProvider 和真实 `Agent` 驱动两个模拟调用，未请求外部模型。对照安装包 `pi-agent-core/dist/{types.d.ts,agent-loop.js,agent.js}` 与 `pi-ai/dist/types.d.ts`。以下结果影响持久化时机。

| 场景 | 观察结果 |
|---|---|
| A 慢 B 快 | start A、B → execute A、B → end B、A → message_end(result) A、B。默认并行，任一工具指定 sequential 时整批串行 |
| 首个 start 立即 abort | 只得到 A 的错误结果，B 没有 start 或结果 |
| assistant stopReason=aborted | assistant 有两个调用块，未收到工具事件 |
| length 或参数非法 | 均有 start、end、错误结果，execute 未运行。Pi 自建错误 details 为 `{}` |
| 成功返回 structuredContent | 执行结果有此字段，Pi 构建 ToolResultMessage 时不带它。不能从消息反推完整执行返回值 |

## 3. 存储与关联

### 3.1 一次混合输出

示例省略各行共同的会话、Run、时间列。假设本轮关键词命中 `station`，第一次调用同时读角色和世界书，第二次调用读一个不可用的 ID。两条 assistant 分属两次模型响应。

| seq / id | parent_id | type / role | 含义 |
|---|---|---|---|
| 41 / u1 | 上一 tip | message / user | 本轮输入 |
| 42 / m1 | u1 | material / NULL | 关键词命中一条 |
| 43 / a1 | m1 | message / assistant | thinking、text、toolCall A、text、toolCall B |
| 44 / r1 | a1 | message / toolResult | A 返回两份资料 |
| 45 / r2 | r1 | message / toolResult | B 返回 unavailable，关联对象仍是 a1 |
| 46 / a2 | r2 | message / assistant | 工具续调后的答复 |

`m1.payload` 保留带标题的渲染快照。每个关键词条目仍独占一个 entryId、一个预算位置和一条模型输入。

```json
{"text":"【世界书 · 驿站】\n城东设有驿站。","details":[{"kind":"lorebook","id":"station"}]}
```

`a1.payload` 示意。实际写入完整可序列化消息，保留供应商原值，包括可选的签名、诊断、用量、停止原因和新增字段。工具顺序是过滤 toolCall 后从 0 开始的序号，分别为 0、1，块下标分别为 2、4。

```json
{
  "message": {
    "role":"assistant","api":"example","provider":"example","model":"demo",
    "timestamp":1800000000000,"stopReason":"toolUse",
    "content":[
      {"type":"thinking","thinking":"示例思考"},
      {"type":"text","text":"我先查一查。"},
      {"type":"toolCall","id":"A","name":"read_materials","arguments":{"ids":["li-niaoer","sealed-past"]}},
      {"type":"text","text":"再看另一处。"},
      {"type":"toolCall","id":"B","name":"read_materials","arguments":{"ids":["missing"]}}
    ],
    "usage":{"input":90,"output":38,"cacheRead":0,"cacheWrite":0,"totalTokens":128,
      "cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}
  }
}
```

`r1` 解码后的两列。调用键拆放在原生消息和 SR 扩展中，读取时组装。无需将 toolCallId 再抄一遍。

```json
{
  "payload":{"message":{
    "role":"toolResult","toolCallId":"A","toolName":"read_materials",
    "timestamp":1800000000100,"durationMs":57,"isError":false,
    "content":[{"type":"text","text":"【角色 · 李鸟儿】\n角色正文"},{"type":"text","text":"【世界书 · 尘封往事】\n条目正文"}],
    "details":[{"kind":"character","id":"li-niaoer"},{"kind":"lorebook","id":"sealed-past"}]
  }},
  "ext_data":{"tool":{
    "assistantEntryId":"a1","order":0,"status":"success","source":"pi",
    "display":{"label":"读取世界资料","summary":"已读取 2 条"}
  }}
}
```

`r2.payload.message` 的 toolCallId 为 B，content 仅含文本 `{"id":"missing","status":"unavailable"}`，details 为 `[]`。ext_data.tool 的 assistantEntryId 仍为 a1，order 为 1。沿用现有语义，按项不可用属于工具正常返回，显示“0 条已读取，1 条不可用”。参数失败、权限拒绝、执行异常才是工具错误。示例中 `Run.messages` 和 `savedMessageIds` 只含 u1、a1、a2，`Run.tools` 有两项。

### 3.2 DDL 建议

用下列定义替换 [schema.ts](../apps/server/src/infrastructure/database/schema.ts) 的表定义，并将末尾新索引追加到 `ENTRY_INDEXES_SQL`。保留原有 parent、run_user、run、role 四个索引。`COALESCE` 阻止路径缺失时 SQLite 以 NULL 通过 CHECK。

```sql
CREATE TABLE entries (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  parent_id TEXT,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('message','material','compaction')),
  role TEXT,
  timestamp INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload)='object'),
  ext_data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ext_data) AND json_type(ext_data)='object'),
  status TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(session_id,run_id) REFERENCES runs(session_id,id) ON DELETE CASCADE,
  UNIQUE(session_id,seq),
  CHECK (COALESCE(
    (type='material' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.text')='text'
      AND json_type(payload,'$.details')='array'
      AND json_array_length(payload,'$.details')=1
      AND json_extract(payload,'$.details[0].kind') IN ('character','lorebook')
      AND json_type(payload,'$.details[0].id')='text'
      AND length(trim(json_extract(payload,'$.details[0].id')))>0)
    OR (type='compaction' AND role IS NULL AND status IS NULL
      AND json_type(payload,'$.summary')='text')
    OR (type='message' AND json_extract(payload,'$.message.role')=role
      AND json_type(payload,'$.message.timestamp')='integer'
      AND json_extract(payload,'$.message.timestamp')=timestamp AND (
        (role='user' AND status='complete'
          AND json_type(payload,'$.message.content') IN ('text','array'))
        OR (role='assistant' AND status IN ('streaming','complete','partial')
          AND json_type(payload,'$.message.content')='array')
        OR (role='toolResult' AND status IS NULL
          AND json_type(payload,'$.message.content')='array'
          AND json_type(payload,'$.message.isError') IN ('true','false')
          AND json_type(payload,'$.message.toolCallId')='text'
          AND length(trim(json_extract(payload,'$.message.toolCallId')))>0
          AND json_type(ext_data,'$.tool.assistantEntryId')='text'
          AND length(trim(json_extract(ext_data,'$.tool.assistantEntryId')))>0
          AND json_type(ext_data,'$.tool.order')='integer'
          AND json_extract(ext_data,'$.tool.order')>=0
          AND json_extract(ext_data,'$.tool.status') IN ('success','failed','interrupted'))
      )), 0))
);

CREATE UNIQUE INDEX idx_entries_tool_result ON entries(
  session_id, run_id,
  json_extract(ext_data,'$.tool.assistantEntryId'),
  json_extract(payload,'$.message.toolCallId')
) WHERE type='message' AND role='toolResult';
```

### 3.3 应用层约束

1. `SessionEntry` 用上述五个判别分支收窄 payload 与 status。仓储编解码同时校验 role、timestamp、块结构、必填元数据、结果名、非空 ID、非空资料快照和摘要。Pi 的可扩展对象保留未知 JSON 字段，SR 自有的 MaterialRef 和 display 用严格白名单。只省略可选的 undefined 对象字段，沿用安全 JSON 编码，拒绝 getter、循环引用和非有限数。
2. 同一 assistant 内按块顺序提取调用，检查 id 非空且组内唯一。消息定稿后才允许执行。无法建立唯一关联时，在该次 assistant 的 `message_end` 监听器内阻止 Pi 继续调度，通过现有 failure 通道以 `MODEL_OUTPUT_INVALID` 结束。保留原始异常消息为 partial 并标记 `ext_data.invalidCalls=true`，不把它当已接受调用，不进入模型回放。不能按名称或第几个结果猜配。
3. 在 sessions 的短事务里用 permit 校验 owner，读取同 session、run 的指定 assistant，校验已定稿、调用名、toolCallId、order 和下一待写位置。关联用 `(assistantEntryId, toolCallId)`，parent_id 只维护线性 tip。入库先查同键，完全一致的重投返回已有 entryId，不推进 tip、不重发事件。不同内容或归属冲突停止本轮，保留原行。索引保证至多一条，结算检查保证不少于一条。
4. 每一条结果保存 `ext_data.tool`。只存关联、顺序、终态、来源和公开展示。成功要求 isError=false，失败与中断要求 true。执行中来自已定稿调用和暂缺的结果，不建占位结果，不在 assistant 保存第二份可变状态。禁止写原始参数、工具正文、完整错误或第二份消息到展示字段。
5. 仓储示意接口由 `SessionService` 持有写许可对外提供，事件发布者只收提交回执。更新只可作用于本 run 的 streaming 行。结果落库后仍将 Pi 原始对象写入 `entries: Map<AgentMessage,string>`，避免克隆破坏预算与压缩关联。

```ts
type MaterialRef = { kind: 'character' | 'lorebook'; id: string }
type LoadedMaterial = MaterialRef & { text: string }
type ToolMeta = {
  assistantEntryId: string
  order: number
  source: 'pi' | 'interruption'
  status: 'success' | 'failed' | 'interrupted'
  display: { label: string; summary: string }
}
type SaveAssistant = {
  id: string
  message: AssistantMessage
  status: 'streaming' | 'complete' | 'partial'
  partialDisplay?: { textSuffix?: string; thinkingSuffix?: string }
  invalidCalls?: true
}
interface RunRecorderWrites {
  saveAssistant(permit: RunWritePermit, value: SaveAssistant): { id: string; seq: number }
  appendToolResult(permit: RunWritePermit, message: ToolResultMessage,
    meta: ToolMeta): { id: string; inserted: boolean; view: ToolView }
}
```

这里的 Pi 类型表示边界签名。仓储使用允许的 Pi type import，service 可复用仓储参数类型。共享层只放与 Pi 无关的 JSON 形状、纯函数和资料引用。保持 [现有导入约束](../apps/server/eslint.config.mjs)，context 不反向依赖 narrative 或仓储。

## 4. 工具定义与执行上下文

### 4.1 职责和接口

```mermaid
flowchart LR
  N[叙事用例] -->|按场景选择定义和权限| B[通用 bindTool]
  C[context 冻结目录和 reader] -->|只读能力| N
  B -->|AgentTool| P[Pi Agent]
  P -->|参数校验和并发调度| T[SRToolDefinition.execute]
  T -->|ctx.materials.read| C
  P -->|AgentEvent| R[recordRun]
  R -->|写许可| S[sessions]
  S --> D[(SQLite)]
  R -->|提交后 run.tool| W[WorldStory]
  S -->|Run 查询| W
```

通用接口在 `module/agent` 内参数化上下文 C。只有叙事调用方认识 MaterialReader。工具定义只接收需要的能力，不能取得 db、完整世界、密钥、SessionService、写许可或事件总线。以下为接口草案，Pi 类型从 `@earendil-works/pi-agent-core` 公共导出引用。

```ts
// 以下展示 context 域现有 MaterialReader 改用新 LoadedMaterial 后的能力形状。
// 实施时复用 context 的公开类型，无需在工具模块重复声明。
type MaterialReader = {
  readonly catalog: readonly (MaterialRef & { name: string; description: string })[]
  read(ids: readonly string[], signal?: AbortSignal): Promise<
    ({ id: string; content: string; material: LoadedMaterial } |
     { id: string; material: null })[]>
}
type SRToolContext = Readonly<{
  meta: Readonly<{
    sessionId: string
    worldId: string
    execution: { kind: 'run'; runId: string } | { kind: 'oneshot' }
  }>
  materials: Readonly<Pick<MaterialReader, 'catalog' | 'read'>>
}>

interface SRToolDefinition<S extends object, D, C>
  extends Omit<AgentTool<S, D>, 'execute' | 'prepareArguments'> {
  authorize(params: AgentToolParams<S>, ctx: C): boolean
  execute(toolCallId: string, params: AgentToolParams<S>,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<D> | undefined,
    ctx: C): Promise<AgentToolResult<D>>
  validateResult(result: AgentToolResult<D>, params: AgentToolParams<S>, ctx: C): void
  display(result: AgentToolResult<D>): { label: string; summary: string }
}

declare function bindTool<S extends object, D, C>(
  def: SRToolDefinition<S, D, C>, ctx: C
): AgentTool<S, D>
```

- `name/label/description/parameters/outputSchema/executionMode` 等沿用 Pi 声明。用 `readMaterialsDefinition(catalog)` 生成本轮描述，catalog 只含已授权的公开目录。按名称检查定义唯一。没有目录就不注册。运行上下文与缓存按本次执行创建，不能从历史 tip 推断 oneshot 的 runId。
- 绑定器白名单复制 Pi 声明字段，四参 execute 先检查取消与授权，再调用五参 execute，校验后原样返回 Pi 结果。Pi 负责工具查找、参数 schema 校验与转换、调度、并发和续调。普通 JSON Schema 的 `AgentToolParams<S>` 可能推断为 unknown，工具用已存在的 Zod 做类型收窄，不用裸断言。保留 signal 与 reader 的组合取消，不额外启动并发循环。
- 只读资料工具允许并行。SR 在装配时筛选工具，执行时复核场景权限，reader 以同一目录约束数据。目录外单项仍返回 unavailable。拒绝整次调用时返回受控错误。校验内容块类型、JSON 可序列化、输出 schema、条目数量和次序、成功身份是否来自 reader。校验异常转为安全的 Pi 错误，内部异常文本不得直接 throw 给模型。中间 onUpdate 只走 Pi 进度通道，不持久化为结果。
- 展示函数由 SR 的注册表按工具名选取，针对已验证结果在 `tool_execution_end` 生成限长纯文本，仅使用受信标签、计数、枚举文案。未执行、未知工具或失败走统一安全文案。不得将 `args`、`result`、`details` 或模型自报的未知名称直接扩展到公开对象。
- 保留 Pi 的 `AgentToolResult<D>`。其中 content 给模型，details 记录该工具的结构化身份，structuredContent 服务程序调用方，usage/isError/terminate 尊重 Pi 语义。SR 不引入另一套 {ok,data} 包装。只有 `message_end` 的原生结果消息进入 payload.message，执行期字段不补抄进历史。

### 4.2 read_materials

```ts
// params 已收窄为 { ids: string[] }
const reads = await ctx.materials.read(params.ids, signal)
type ResultItem = { id: string; status: 'ok'; content: string }
  | { id: string; status: 'unavailable' }
const result: AgentToolResult<MaterialRef[]> = {
  content: reads.map(item => ({
    type: 'text',
    text: item.material?.text ?? JSON.stringify({id: item.id, status: 'unavailable'})
  })),
  details: reads.flatMap(({ material }) =>
    material ? [{kind: material.kind, id: material.id}] : []),
  structuredContent: {items: reads.map<ResultItem>(item => item.material
    ? {id: item.id, status: 'ok', content: item.content}
    : {id: item.id, status: 'unavailable'})}
}
```

保持现有 `ids` 批量参数与 `outputSchema.items`。一次调用多个 ID 只返回一个结果。例 `[A, missing, A, B]` 得到四个 content 块、四个结构化项，details 为三项 A、A、B 的身份对象。计数按读取项，激活按类去重。正文保存在原生 content，不从正文、标题、参数或 structuredContent 反推身份。其他工具可定义自己的 D，只有明确声明读取资料的结果参与资料逻辑。

**Pi 自建错误的特殊边界**。SR 工具自行返回失败时使用 `isError:true, details:[]`。Pi 在参数非法、截断等路径会绕过 execute，原生错误自带 `details:{}`。建议优先保留 Pi 原始消息，读取资料引用时所有 isError 统一投影为空数组。若要求每条 read_materials 错误的物理值也必须为数组，须确认允许在落库前将这些错误的空对象规范化为 `[]`，并同步本轮和跨轮回放口径。不能声称两者逐字段完全相同。

### 4.3 各执行入口

| 入口 | 绑定策略 | 持久化与事件 |
|---|---|---|
| narrative.submit | 按本轮快照注册已授权工具 | 有 permit，记录 entries，发布 run.tool |
| narrative.run | 同一套定义与绑定，执行标识 oneshot | 保留原生回调，不创建虚构 Run |
| capabilities.runAgent、轮后状态更新 | 本期工具集合为空，保留单请求、拒绝新调用和既有历史回放 | 沿用 invocationId、独立事件与计量，不写叙事轨迹 |
| 自动摘要 | 保留隔离的摘要请求，不绑定工具 | 保留 summaries 和阶段事件 |

全局复用的是工具接入方式。若要让插件也能主动读取目录，需另行明确调用方授权、调用次数与预算、独立录制归属、模型返回值及事件命名。只删除单请求保护会打破现有 SDK。

## 5. 记录、并发与中断

```mermaid
sequenceDiagram
  participant P as Pi Agent
  participant R as recordRun
  participant S as sessions
  participant W as 舞台
  P->>R: message_end assistant 含 A 和 B
  R->>S: 定稿 a1 并建立调用映射
  P->>R: start A 和 start B
  R-->>W: 每个调用各发 running
  par 并发返回
    P->>R: end B 缓存状态与公开摘要
  and
    P->>R: end A 缓存状态与公开摘要
  end
  loop 按声明顺序 A、B
    P->>R: message_end toolResult
    R->>S: 校验并追加一条结果
    S-->>R: 已提交的结果 ID
    R-->>W: run.tool 终态
  end
  P->>P: 续调或结束
```

**流式与定稿**。保留 `startRequest/pauseRecording`，忽略 Pi 在 prompt 时重发的历史。第一次可见正文或思考分配 ID，保存 Pi partial 的独立 JSON 快照，后续按同 ID 整体替换，禁止 json_patch 只改字符串。同步快照应在事件回调内完成，避免 Pi 后续修改数组。纯工具消息在定稿时直接插入，不造空 delta。无内容的请求失败按现有错误和计量通道处理，不产生空对白。保留 `run.delta` 的 UTF-16 双偏移、终态快照、redacted 过滤与已输出后禁止溢出重试的规则。

终稿以 Pi 原生 message 为准。对中断时终稿比已发布内容短的情况，保留当前可见性契约，仅将需要补足的已发布后缀放在 `ext_data.partialDisplay`，只用于公开快照与对白提取。沿用现有正文完全缺失和思考前缀条件，有 redacted 时不保留思考补片。正常终稿无补片，模型回放不拼补片。进程在流式期间退出时保留最后提交的 partial，记录 `ext_data.unfinalized=true`，其中未定稿的参数碎片不进入调用集合或工具回放。

**批次**。每个已定稿 assistant 建立局部映射 `toolCallId → {assistantEntryId, order, name}`。同一 Run 可多次续调并复用 ID。启动事件表示进入 Pi 调度，包括校验阶段。end 只暂存经校验的结束原因和摘要，不能写第二份结果。终态随结果事务提交发布，这会让快工具等慢工具完成后才在舞台变为成功，换取重连与已提交数据一致。下一次模型请求前校验上一批已闭合。

**失败与恢复**。四态判定不依赖错误字符串或整轮最终状态。每个结果只允许从 running 单向进入一个终态。

| 情况 | 处理 |
|---|---|
| 普通成功、单项 unavailable | success，保留合法成功项 |
| 未知工具、参数非法、执行失败、校验失败、length 拒绝执行 | failed，保存 Pi isError 结果。length 后按现有逻辑结束，不续调 |
| 取消、关服 | 用工具结束时的取消事实与错误标志判定 interrupted。已成功的结果仍成功，不能因后来停止整轮而改写 |
| 已定稿有效调用未收到 Pi 结果 | 先等 Agent 和监听器退出。在停止结算或启动恢复事务内，按声明顺序仅补缺项，随后更新 Run、tip 与终态。正常结束有缺项先转失败，不能作为完成发布 |
| 写库失败 | 中止后续调度，用 failure 通道保留持久化错误。结算事务也失败时沿用禁止新提交、不发布已落库终态的处理，重启再恢复 |

补记采用合法 `ToolResultMessage`，同一 id 与工具名，`content:[{type:"text",text:"Tool execution interrupted; no committed result."}]`、`details:[]`、`isError:true`、恢复时间戳。扩展标记 `source:"interruption"`，表示结果未知，不伪称 Pi 执行过或失败原因已知。只处理运行中或停止中的 Run，按 permit 或启动独占恢复路径复核当前 tip，已存在的结果不覆盖、不二次执行。若历史损坏或已有更新批次导致无法按序补齐，拒绝静默续写。在线补记提交后先发工具终态，再发原有 usage 和 Run 终态。离线恢复由查询还原。

Pi 部分提供商转换会跳过 error/aborted 的 assistant。构建模型历史时，整组排除这类未执行且仅有中断补记的调用与结果，以及未定稿的调用碎片和无效调用组，防止孤立 toolResult。已提交的可见文字保留在舞台和扫描投影。普通合法批次、length 的错误配对和正常定稿后被取消的批次保持成组回放。该策略需与补记一起确认。

## 6. 回放、资料和去重

| 消费方 | 应读数据 | 要守住的行为 |
|---|---|---|
| 模型上下文 | 按 seq 读取合法的 payload.message 原生对象 | assistant 块顺序、参数、签名和结果一一保留。开场在写入时复用 [toPiMessage](../apps/server/src/module/agent/to-pi-message.ts) 现有的 replay/sillyrealms/history 构造规则，零 usage，沿用开场完整状态。将纯构造逻辑下移到共享层，避免 sessions 导入 module/agent |
| 模板 history、最近两轮 scanMessages | user 字符串或文本块，assistant 仅顺序拼接 text。partial 使用允许的显示补片 | 不拼接不同消息，不扫描 thinking、签名、参数、结果、关键词正文和摘要。保持大小写、any/all、排除词和 activeMaterial=false 行为。显式临时输入仍按现有条件追加 |
| 关键词判重 | 当前保留历史中的 material.payload.details 与成功 read_materials 的 message.details | 仅提取合法成功身份后按 id 建 Set。按 order 渲染新命中项，跳过空白。历史移出保留窗口后可重新命中。常驻不写 material |
| 工具 reader | 当轮 on_demand 目录、同份模板环境和缓存 | 保留按请求次序、重复 ID、缓存命中、空白或越权为 unavailable。已有缓存只复用已完成读取，并发重叠可能重复渲染，本期不引入跨调用或跨轮的结果去重 |
| 请求激活 | 裁剪后实际发出的常驻节点、保留 material 引用和成功读取的 details | 按 kind 放入各自 Set。摘要提及不计，读取成功后尚未发起续调也不抢先计入。结算仍保存最后一次实际主请求 |
| 舞台及扩展 | 显式构造的 Message、ToolView | redacted 思考、签名、内容原块、诊断、参数和结果体均不出现在工具视图。保留既有非 redacted 思考通道 |

建议共享三个纯函数。单一的 `visibleText` 用于 SQL 取回后的文本投影、模板和公开正文。`materialRefs` 只识别两处授权的身份来源，`requestActivation` 与 `loadMatchedMaterials` 共用其校验。`publicThinking` 用于流式、定稿和查询的同一公开规则。

- 最近两轮仍按 runs.seq 从指定 tip 倒取两轮，按 entries.seq 和 tip 上限取 user/assistant 行。保留 idx_entries_run，去掉直接把 json_extract 结果当正文的路径。这一窗口与压缩后的保留历史分开。
- material 每行一个 details 元素。初次和历史都由同一个包装函数转义 ID 与快照，生成现有 `<material kind="…" id="…">…</material>` user 消息。工具结果直接回放原生 toolResult。关键词 EJS 不重新求值，工具历史不重新执行。
- `sessionTranscript` 保持新资料行与 appendMaterials 回执逐项对应，持久化执行校验数量。一次性执行无回执。保留 `firstKeptEntryId`、`retainedInputEntryId`、旧 checkpoint 读取和 includeCurrentTurn。滚动摘要、滑动窗口和溢出重试均验证切点不会把一条 assistant 与其任一结果拆开。重试回放不重复写入或分发工具。预算摘要沿用现有估算与指纹，输入变更时重新估算，不复用失配前缀。

## 7. 公开契约与前端

### 7.1 同一视图用于 SSE 和查询

```ts
type ToolView = {
  assistantEntryId: string
  toolCallId: string
  assistantSeq: number
  order: number
  afterMessageId: string
  label: string
  summary: string
} & (
  | { status: 'running' }
  | { status: 'success' | 'failed' | 'interrupted'; resultEntryId: string }
)

// 服务端 RunEventFields 与 SDK Execution 已包含 sessionId、runId、
// provider、model、timestamp。建议共享 ToolView 的唯一类型来源。
type RunToolEvent = Execution & { tool: ToolView }
// Run 增加必有 tools: readonly ToolView[]，无工具返回 []。
// SessionEventData['run.tool'] 与 AppEventData['run.tool'] 使用相同信封。
```

```json
{
  "event":"run.tool",
  "data":{
    "sessionId":"s1","runId":"run1","provider":"example","model":"demo",
    "timestamp":1800000000100,
    "tool":{"assistantEntryId":"a1","toolCallId":"A","assistantSeq":43,"order":0,
      "afterMessageId":"a1","label":"读取世界资料","summary":"已读取 2 条",
      "status":"success","resultEntryId":"r1"}
  }
}
```

- [查询路由](../apps/server/src/domains/sessions/routes.ts) 保持路径和游标。listRuns/getRun 同用 projectRun，每页一次批量取消息行，按 run、seq 分组。显式筛选公开 user 和有可见内容或可展示思考的 assistant。纯调用、纯结果不占对白，finishRun 用同一筛选生成 savedMessageIds。tipEntryId 始终指物理末端，可能指向结果或摘要。
- 按 assistant 的原生声明遍历，配对结果读其 ext_data.tool。活动轮已定稿但还没有结果的声明视为 running，含排队阶段。工具标签取服务端认可的展示字典，未知工具统一显示“工具调用”。终态 Run 必须没有悬挂项。回执、快照和 SSE 走同一白名单投影，绝不直接序列化 entry。调用 ID 按不透明字符串处理，不能当 HTML、CSS 选择器或日志模板。
- `afterMessageId` 指本条可见 assistant，纯工具时指本轮上一条可见消息，最早为玩家输入。查询和直播都据同一条目序列计算。按 assistantSeq、order 排序，工具组展示在锚点消息之后、后续回复之前。混合文本仍按既有 Markdown 消息整体渲染，原始交错顺序完整保存在模型消息中。若要精确穿插到段落内部，需另设计带位置的公开块协议，不能强切 Markdown。
- 建议用 `packages/sr-sdk/src/tool-contract.ts` 导出与 React 无关的类型，由服务端类型导入和舞台契约共用。保留 run.delta 和 Run.messages 格式。以逐调用事件替换 `active` 是破坏性变更。核对外部消费者，协同发布 Server、SDK 和宿主。若必须支持旧订阅，应先约定聚合 active 的期限与退出条件，避免把任一工具结束误报为整批结束。

### 7.2 交互与重连

1. 删除 WorldStory 全局 toolActive。每次调用一个紧凑行，默认显示“读取世界资料 · 执行中 / 已读取 2 条 / 读取失败 / 已中断”。执行中可用轻量动效，终态保留。多次调用可通过原生 details/summary 折叠为“2 次工具调用，1 次成功，1 次失败”，展开见各行，不展示原始参数。使用既有排版与主题令牌，状态有文字、键盘焦点可见，兼顾窄屏与减少动效。
2. 以 session、run、assistantEntryId、toolCallId 组合定位。工具事件只更新 tools，和 delta 共享订阅、首屏缓冲与按 Run 修复队列。重复消息幂等，终态不可被迟到 running 覆盖。遇到锚点缺失、冲突终态或缺 Run，重读目标或最近页，重放期间收到的事件。中止旧请求，防止切会话串数据。
3. 先订阅再查询。刷新、重连、翻页和 Run 终态以服务端快照校正，保留分页滚动锚点。不依赖历史 SSE 重播。工具不进入对白复制、朗读、正文插件或摘要输入。核对宿主转发、隔离舞台和已打包扩展对旧事件的依赖。

## 8. 新库、兼容与恢复

[工作区预检](../apps/server/src/infrastructure/database/workspace.ts) 要求 SRV2/v47，[连接层](../apps/server/src/infrastructure/database/connection.ts) 还逐项比对 SQLite 对象定义。当前 [开发说明](../docs/runtime/local-development.md) 同时写有 v47 限制和 v44 可直接打开，后者与代码冲突。只读检查本地 `data/database.sqlite` 为 SRV2/v45，1 个会话、1 条 assistant。该文件不能代表线上分布，也不能当 v47 迁移样本。未通过服务打开或变更它。

**推荐路径**。如实施时基线仍为 v47，使用 SRV2/v48 完整建库，沿用空工作区和旧库拒绝策略。版本号在合入时重新核对。保留旧目录、配套程序、密钥环境与备份。新库不会自动得到旧会话和模型配置，重新导入卡包也不会恢复进度。回退时停止新版，用旧版和原目录恢复。保留新目录，新产生的会话无法直接降级合并。

**如要求保留旧档**，先另行批准离线副本转换方案与实际执行范围。按来源版本分别识别完整 DDL、应用标识和目录资源，停写后做一致备份，转换到新目录。在临时副本中保留 id、seq、父链、Run、状态、检查点和有效用量。

| 源记录 | 副本转换规则 |
|---|---|
| message/user | 校验时间与角色，使用原消息 |
| message/assistant | 优先取可信 ext_data.modelMessage。纯文本开场按 replay 构造。没有原生消息的普通历史无法恢复签名和真实元数据，单列报告，需批准转换策略 |
| model_message/assistant | 取 payload.modelMessage，按停止原因确定状态，保留全部块 |
| model_message/toolResult | 按同轮前序未闭合 assistant 的调用 ID、名称和序号定位，保留结果正文，旧成功 details 将 role/materialId 投影为 kind/id。孤儿、重复、歧义不得静默选配 |
| material | 原 role、material_id 写入单元素 details，保留 text |
| compaction | 保留摘要、检查点与引用。重新验证切点和输入指纹 |

原生与公开内容冲突、缺失结果、未知版本、跨版本其他表差异均输出脱敏报告并停止切换。核对行数、外键、完整性、用户可见历史、工具配对、激活与下一轮回放后再决定切换。v45 还需单独处理其与 v47 的差异。当前方案不授权编写或执行迁移，不增加运行期双读。

## 9. 决策与验收

| 需在实施前确认的事项 | 本方案推荐 |
|---|---|
| 五种组合与归档粒度 | 采用第 1 节，关键词每条一行，工具每次调用一行 |
| Pi 自建错误的空对象 | 原生值优先，资料读取视为空数组。若物理数组为硬要求，明确批准仅此处规范化 |
| 取消时缺少结果 | 采用第 5 节显式中断记录，保证已接受调用一一对应，禁止自动重执行 |
| 旧档、旧事件与权限 | 新工作区、替换 active、同步升级 SDK，独立 Agent 保留原权限。需要旧档或新授权时先扩充设计 |

不影响契约的内部函数名、拆文件方式、索引查询优化和工具行视觉细节可在实现时决定。验收以 [任务清单](Entries与Pi工具标准化任务.md) 的配对、回放、发布顺序、重启与信息隔离断言为准。

**本次验证范围**。已走读源码、测试和已安装包，运行本地 Pi 模拟调用。在内存库用建议 DDL 替换现表定义，复用完整 SCHEMA_SQL 建库并通过 integrity_check。另在最小外键夹具中接受 7 次合法写入，拒绝 1 次重复结果和 11 次非法写入，foreign_key_check 为空。未实现服务与前端，尚无改造后集成、真机、浏览器或旧库转换结果。

## 10. 实施文件树

`+` 新增，`~` 修改。计划无整文件删除。删除项是旧类型、列、modelMessage 双读写、字符串更新路径和全局工具布尔状态。所列为实施时的预期范围，当前只新增两份计划文档。

```text
apps/server/
  ~ AGENTS.md                                  工具声明与场景授权的长期界限，业务规则留在 docs
  src/
    infrastructure/database/
      ~ schema.ts                              entries DDL 和唯一索引
      ~ workspace.ts                           版本基线
      ~ connection.test.ts                     旧库拒绝、五种组合、表达式索引
    shared/
      + transcript.ts                          纯文本投影、开场构造与资料身份校验
      ~ events.ts                              引用公开工具事件类型
    module/agent/
      + tools.ts                               SRToolDefinition 与 bindTool
      + tools.test.ts                          授权、参数、结果与取消
      ~ index.ts                               显式导出工具原语
      ~ to-pi-message.ts                       复用开场与作者文本的原生构造
    domains/sessions/
      ~ types.ts, schema.ts                    条目联合与分支校验
      ~ repository.ts                          追加、定稿、扫描、结算、恢复
      ~ service.ts, index.ts                   permit、查询与域公开类型
      ~ run.ts                                 安全消息与工具视图投影
      ~ operations/create.ts                    原生开场
      ~ run.test.ts, service.test.ts           关联、事务、公开字段和恢复
      ~ routes.test.ts                         HTTP 查询与分页契约
    domains/context/
      ~ materials.ts                           快照、成功引用和历史判重
      ~ stages/activation/index.ts             动态资料字段改名，匹配规则不变
      ~ stages/history/index.ts                纯文本历史
      ~ stages/render/index.ts                 原生回放、整组筛选与包装
      ~ context.test.ts                        两轮扫描、裁剪、缓存及转义
    domains/narrative/
      + tools/context.ts                       安全上下文、注册与展示策略
      ~ tools/read-materials.ts                五参执行、返回值校验和摘要
      + tools/read-materials.test.ts           批量、部分成功和安全错误
      ~ execute.ts, execute-run.ts             绑定、请求边界、失败中止
      ~ messages.ts                            消息映射与激活
      ~ record-run.ts, runs.ts                 调用关联、提交后事件与停止结算
      ~ compaction.ts                          校验整批切点
      ~ runs.test.ts, turn-log.test.ts         Pi 事件、回放、压缩与日志
    ~ domains/capabilities/agent.test.ts       独立 Agent 权限回归
    ~ testing/run-fixtures.ts, app/server.test.ts  原生消息夹具与重启
packages/sr-sdk/
  ~ package.json                               导出纯类型子路径
  src/
    + tool-contract.ts                         ToolView 唯一公开定义
    ~ stage-contract.ts, stage/index.tsx       Run.tools、事件、类型导出
    + stage/merge-tool.ts                      幂等状态归并与排序
    ~ stage/world-story.tsx                    共享缓冲、锚点、重连和工具行
apps/web/tests/
  ~ fixtures/inn-slots.tsx, inn-slots.test.mjs 舞台交互
  ~ fixtures/story-stop-notices.tsx            Run 夹具和停止态
  ~ stage-host.test.mjs                        快照、乱序、缺口修复
~ scripts/session-stage.test.mts               全链路 SSE、查询一致性
docs/
  ~ runtime/server-narrative.md                记录、工具、恢复、资料
  ~ runtime/server-http.md, runtime/server-events.md  查询和事件
  ~ runtime/local-development.md               基线与工作区，修正 v44 描述
  ~ runtime/desktop.md, runtime/android.md     平台旧库处置
  ~ sdk/02-session.md, sdk/03-events.md        类型、订阅和升级说明
  ~ reference/world-card.md                    批量读取与身份约定
```
