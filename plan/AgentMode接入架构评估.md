# 首期通用 Agent Runtime 架构与接口评审

首期交付一个可由配置启动、能独立完成任务、可被其他 Server 能力调用的 Agent Runtime。验收时，使用一个没有世界、角色、叙事 Run 或插件安装记录的调用方，完成“提交输入 → 模型选择工具 → 加载技能与参考资料 → 执行工具 → 模型续调 → 返回结果”，然后用同一个会话继续下一次任务。七个 Hook 全部在这条真实链路执行。本文为拟实施契约。

## 与当前主线的接点

基线为 2026-12-10 的 `main@8d39c4c`。本方案负责可独立调用的 Agent 能力。较早的[会话内叙事模式草案](./Agent叙事模式技术方案.md)描述将来的消费者，其中的帮答预设、旧模块路径和插件能力假设不能作为现有依赖。当前代码提供下列接点。

| 主线已有能力 | 首期如何使用或验证 |
| --- | --- |
| ModelClient 已提供文本、推理、工具参数增量、带 ID 的最终工具调用、配对的 tool 消息和可空 usage。Pi 的 `sdkContext` 已能将工具结果送回 SDK。 | 直接复用消息、错误、取消和计量类型。新增请求侧工具声明；保留需要精确回送的混合块原序和路由专属续调数据。当前适配器把助手历史按 thinking、text、tools 重组，单靠公开 snapshot 无法还原交错顺序和签名。用两次连续请求验证第二次实际交给 SDK 的载荷。[模型端口](../apps/server/src/infrastructure/model/client.ts) · [Pi 请求映射](../apps/server/src/infrastructure/model/adapters/pi/client.ts) · [流式投影](../apps/server/src/infrastructure/model/adapters/pi/stream-content.ts) |
| `app/usecases.ts` 组装可注入 ModelClient、模型目录和 TTS；现有模型连接保存 provider/model 与凭据引用。当前叙事的采样与推理参数取自预设。 | Agent 使用自己的冻结定义、实际连接及限额，经同一模型边界调用。支持文本生成只证明可发文本请求；工具续调能力按实际路由验证。仓库里的模型连接参数、请求代理各自仍是方案，首期不依赖它们先落地。[应用装配](../apps/server/src/app/usecases.ts) · [预设契约](../apps/server/src/domains/presets/schema.ts) |
| SR 主 SQLite 为 v35，已有 `runs`、`entries` 及插件 Run 数据。叙事有自己的锁、checkpoint、tip 和终态事务。 | 独立 Agent 的对话、工具回执、窗口与事件写入自己的 store。关闭 Agent 时仅启动原应用；启用时先完成主工作区校验及建库，再初始化 Agent store。主库首次打开会拒绝含额外文件的未初始化目录，两个 store 使用不同文件及版本校验。[工作区检查](../apps/server/src/infrastructure/database/workspace.ts) · [主库 DDL](../apps/server/src/infrastructure/database/schema.ts) |
| 插件 SDK v3 的执行身份绑定叙事会话，`mode` 为 `model`。叙事成功提交后可调用 `output.afterGenerate`，插件按 execution 身份保存 Run 数据。 | 七个 Agent Hook 使用独立的执行身份和注册表。相同名称也须分别验证触发次数、参数与授权。Agent 的终态、计量、订阅游标均由 Agent store 提供。[插件 SDK](../packages/sr-plugin-sdk/src/index.ts) · [会话事件](../docs/runtime/server-events.md) |

### 将来接入叙事时沿用的契约

以下是第二阶段接入时的约束。首期的 `AgentClient.start` 仍只需要 Agent conversation 和本次输入，验收中可以完全没有 SR session。

1. **每个叙事尝试只准备一次上下文。** 由叙事宿主按现有 `sessionId` 捕获、恢复、激活、渲染并采纳窗口。未来桥接应向执行器传递已组装的有序消息，不能用独立 Agent 的纯文本 `start` 再发送一遍玩家输入。后续模型步骤只加入本次工具调用、回执和增量正文，逐次核算预算。不可容纳时走约定的容量错误。叙事历史的窗口由叙事宿主拥有，不能同时由两个组件裁剪。[上下文入口](../apps/server/src/domains/context/prepare.ts)
2. **区分模型可见与关键词扫描。** 当前输入加上一条真实历史对白构成通常的两条扫描语料。角色与世界书动态条目共用 order，在最终保留窗口按 material_id 去重。上下文回放已有摘要、保留消息和资料；本轮输入在本轮新增资料之前。相同命中也仍计入本轮激活判定。常驻与本次判定命中的 ID 写入会话激活记录。资料台账由实际窗口中的 material entries 给出。工具回执不能因带有关键词而充当真实对白。[激活](../apps/server/src/domains/context/stages/activation/index.ts) · [材料查重与压缩](../apps/server/src/domains/context/stages/compact/index.ts)
3. **保留预设与摘要的实际位置。** v5 叙事预设有一个不可编辑的 context 标记，内含本轮输入；默认 worldState 是其后的 user 节点，两者之间允许自定义节点。userInput 是给已有 Hook 的临时投影。摘要在存储中保留覆盖边界，回放在保留窗口开头以 system 消息呈现。滚动摘要保护当前 Run 以及最近两个完整历史 Run，摘要输入为旧摘要与被覆盖的真实对白。独立 Agent 的 keepRecentTurns 指自己的历史执行轮次。[渲染](../apps/server/src/domains/context/stages/render/index.ts) · [摘要边界](../apps/server/src/domains/context/stages/compact/rolling-summary.ts) · [摘要输入](../apps/server/src/domains/context/stages/compact/summary-request.ts)
4. **正式资料和状态归叙事事务。** 主线在生成前发布获采纳的 checkpoint 和成功摘要；有非空可见正文时，结算事务写入新资料和助手输出。重生成保留 runId 与原 user 消息 ID，为新尝试分配助手 ID 并清除旧尝试的材料和输出。读取舞台历史只返回普通消息。当前主叙事在插件渲染后向有可写 run 根的本轮输入附加状态协议，成功结算时落入 runs.state。Agent 工具化的状态写入仍是未来消费者的设计事项。AI 帮答执行链路与预设已移除，保留的 reply_assist_goal 仅是会话设置。[叙事结算](../apps/server/src/domains/narrative/execute.ts) · [再生验收](../apps/server/src/domains/narrative/regenerate.test.ts) · [已实施的上下文方案](./叙事上下文加载方案.md)

## 一、从 Fanto 取什么

| 实际实现 | SR 采用的部分 | 需要改变的边界 |
| --- | --- | --- |
| [definition.ts](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/harness/definition.ts) 和 [registry.ts](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/harness/registry.ts) 从 YAML 解析定义，校验模型与技能引用，并计算 revision | 启动前验证整份定义，受理时冻结有效版本 | 工具名从已注册 descriptor 解析。配置指定默认 Agent 或调用方显式选 ID。配置无需写进 TypeScript 枚举。 |
| [build-runtime.ts](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/harness/build-runtime.ts) 组合模型、工具、skill 索引与压缩；prompt 前读取 Fanto 会话设置 | 用组合根装配工具和模型，保留可取消的运行句柄 | [启动入口](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/agent-runtime.ts) 依赖 FantoService 和数据库。SR 的执行循环只依赖通用模型、工具、时间和执行记录接口。 |
| [SkillLoader](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/skills/loader.ts) 与 [skill_read](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/tools/skills.ts) 分离发现和正文读取 | 模型先看获准技能名称和描述，按需读取正文及包内参考文件 | 只暴露逻辑资源名。校验包根、实际路径、类型、体积；执行中读取冻结版本。 |
| [工具工厂](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/tools/index.ts) 按名称 switch，工具携带 UI 展示信息；[默认配置](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/agent.yaml) 的 tools 和 skills 都为空 | 工具声明、实现、权限、模型可见结果有明确归属 | SR 用注册表接第三方宿主工厂，展示由消费者决定。用启用工具和技能的配置做首期验收。 |
| [运行驱动](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/harness/run.ts) 与 [恢复逻辑](/Users/wanghuiru/Workspace/side-project/fanto/apps/server/src/agent/checkpoint/restore.ts) 区分执行、断连和恢复 | 执行寿命独立于订阅；重启后识别未配对工具 | 对可能已产生副作用的调用保留明确的未知结果，恢复时不重新执行。 |

**关于复用 Pi。** Fanto 本地安装的 pi-agent-core 是 0.85.1，依赖同系列 pi-ai；SR 锁定 pi-ai 1.5.0，并已有模型目录、凭据、请求参数调整、取消和计量契约。建议沿用 SR 的 ModelClient，在 Pi 适配器内补工具声明、有序混合块和续调所需私有元数据。实施第一步验证现有兼容依赖能否接管单一循环，同时使用 SR 模型端口和七个 Hook 的位置。如果可以，薄封装；否则实现一个小的本地循环。只允许一个组件负责“下一次模型调用”、工具调度与压缩，避免 SDK 自动执行后宿主再执行一次。[SR 模型端口](../apps/server/src/infrastructure/model/client.ts) · [SR Pi 适配器](../apps/server/src/infrastructure/model/adapters/pi/client.ts)

## 二、架构决定

1. **模型调用和 Agent 执行是两种可独立组合的能力。** 模型端口只负责一次请求的生成、流、工具声明和 usage。Agent 负责跨请求的工具协议、预算、历史与终态。未来给插件提供单次模型能力可直接调用前者；需要工具和技能时调用后者。避免为了生成一段文字创建 Agent 会话。
2. **一个执行可以包含多次模型调用。** agentId 标识可配置定义，conversationId 标识通用 Agent 对话，executionId 标识一次已受理输入到终态，step 是该执行中从 1 开始的生成步骤，requestId 标识每次真正发出的模型请求（含摘要），callId 标识执行内的工具往返。Hook 名中的 chain 指一次 execution。一次对话可顺次容纳多次 execution。首期无须另建 chain 对象、父 Agent 树或叙事 Run。
3. **运行时有 I/O，决策代码保持纯。** 一个小的纯转换决定完成、调用工具、继续或停止。驱动负责模型流、工具调用、取消、记录与通知。配置装载、SQL、鉴权、SSE、插件 RPC 都有自己的边界。若引入现成循环，直接用测试验证同样的决定，不重复实现状态机。
4. **持久事实只覆盖 Agent 拥有的数据。** 通用 Agent 对话日志是本能力的唯一持久事实源，内容、当前窗口、执行状态和读模型由它投影。首期采用独立版本的 agent.sqlite，由通用能力宿主管理，置于配置的 Agent 数据目录，使用独立文件名和版本。现有 v35 主库沿用自己的文件头与 DDL 校验；首期不需要主库迁移。进程内可用相同接口的内存实现做契约测试。世界、叙事、插件 KV、远端工具系统继续各自拥有权威数据。将来业务宿主需要原子提交自己的结果，应由其在本域事务消费带 executionId 的结果，不承诺跨库原子提交。
5. **首期对外提供可用的宿主接口及独立 HTTP/SSE 适配。** 两者调用同一服务。配置可选启用这个能力，未配置的既有部署照常启动。没有可读取的 Agent 配置或授权绑定时，不开放 Agent 路由。现有叙事、会话 SDK、Web 舞台、数据库 schema 和插件 v3 分派均不纳入首期变更。

```mermaid
flowchart TB
  C["宿主调用方 / 独立 Agent HTTP"] --> S["通用 Agent 服务：权限、受理、读取、停止"]
  CFG["配置、工具工厂、Skill 包、模型连接"] --> R["冻结定义和授权目录"]
  S --> R
  S --> D["执行驱动"]
  D --> P["上下文投影与每步预算"]
  D --> M["模型端口：一次请求"]
  D --> T["工具注册表与执行"]
  T --> SK["skill_read：读取获准包内资源"]
  D --> H["七个 Hook 的分派器"]
  D --> J["追加 Agent 事实"]
  J --> V["结果查询和事件投影"]
  V --> E["独立 Agent SSE"]
```

将能力放在 `domains/capabilities/agent`，通用协议和调度放在 `infrastructure/agent-runtime`。前者负责调用者、模型连接、所有权、独立存储及生命周期；后者不知道 SR 的 session/run/preset/state、QuickJS 或 HTTP。先用公开入口和依赖检查保证可复用，有第二个进程级消费者时再提 workspace 包。

## 三、宿主 API、配置与工具闭环

以下名称是计划中的稳定入口。宿主从已认证身份取得绑定后的 client；授权上下文由服务端注入，调用正文不能自报 owner。示例中的 summary 和 skill 都可换掉。

```ts
interface AgentClient {
  listAgents(): Promise<AgentInfo[]>
  createConversation(agentId: string): Promise<{ conversationId: string }>
  start(input: { conversationId: string; text: string; clientRequestId: string }): Promise<{ executionId: string }>
  get(executionId: string): Promise<ExecutionView>
  events(executionId: string, afterSeq?: number): AsyncIterable<AgentEvent>
  cancel(executionId: string): Promise<ExecutionView>
  result(executionId: string): Promise<AgentResult>
}
```

`ExecutionView` 给出身份、状态、已确认文本、最新公开序号及可选终态结果。状态为 running、cancelling、succeeded、failed、cancelled。AgentResult 给出 executionId、status、text、reason、usage、startedAt、finishedAt；成功时 reason 为 null，失败或取消时 text 可为部分正文。usage 含逐 requestId 的用途、模型与可空用量，汇总已知值及未知条数。result 在终态 resolve，包括业务失败和取消；权限、找不到或存储不可读才作为调用错误。一次 start 可立即取得句柄，消费者按需 await result 或订阅事件。读、取消与订阅均复核归属。

每个 conversation 同时只接纳一个 execution，不同对话可并行。同一 conversation 内相同 clientRequestId、相同原始输入返回原 receipt，即使该执行已结束；同键异文冲突。防重在变换 Hook 之前完成。请求级与总时限、最大模型调用数（摘要计入）、最大工具调用数、并发配额与输出限额均可执行。取消先登记，向模型和工具传播 signal，终态事务决定竞态胜者；重复 stop 返回当前状态。调用方断开只释放订阅。模型超时、循环耗尽、格式错误、上下文放不下、取消和宿主中断保留不同原因。

配置示例，模型绑定引用 SR 已保存的连接，工具与 Hook 名引用宿主已注册实现，配置不加载任意代码。

```yaml
version: 1
defaultAgent: reference-assistant
agents:
  - id: reference-assistant
    modelConfigId: local-text
    instructions: 根据获准的参考资料回答，先按需阅读技能说明。
    tools: [skill_read, reference_lookup]
    skills: [reference-guide]
    hooks: [reference-policy]
    limits: { maxRequests: 8, maxToolCalls: 12, timeoutMs: 90000, maxOutputTokens: 2048 }
    compaction: { strategy: rolling_summary, keepRecentTurns: 2, maxSummaries: 1 }
```

注册工厂和 Hook 集 → 扫描 skills → 严格解析配置并检查重复键、模型能力、ID 引用、预算和依赖 → 原子发布不可变定义 → 接收请求。显式配置错误应在启用该能力时列出准确路径并拒绝部分发布。模型凭据仅在适配器边界按引用解析。配置文件变更首期随重启生效。受理时捕获定义 revision、实际模型和参数、工具/Hook 版本与顺序、技能文件版本；revision 覆盖实际内容，避免“同一 ID、文件已改”。新执行可使用新版，历史只能重放已采用的事实。若 modelConfigId 没有文本或所选工具续调能力，明确拒绝该组合。

**工具注册接口。** 宿主启动时调用 `registerTool({name, version, description, inputSchema, outputSchema, effect, execute})`。name 唯一并符合目标提供方工具命名限制，schema 使用受支持的 JSON Schema 子集，effect 取 read 或 externalWrite。execute 收到经 schema 验证的参数和绑定好的 `{executionId, callId, idempotencyKey, signal}`，返回符合 outputSchema 的 JSON；对端服务依赖通过工厂闭包注入。同一注册记录生成模型声明、执行入口与结果验证，启动时校验重复名称、schema 兼容性和实现存在性。定义白名单与调用者授权取交集，缺少定义声明的必需能力时受理失败；执行中不得动态增加权限。

模型结束一段响应后，宿主按已完成的工具块顺序串行执行。部分参数、孤立回执、同 ID 异名或异参属于协议错误。未知名称或无效参数如能可靠配对，返回有界错误回执。相同 executionId/callId 和相同规范参数命中既有回执，重复模型引用仍得到对应结果。每次真正执行先记调用意图，再调用 handler 并校验结果，记录真实状态，最后把获准投影作为配对 tool result 送回模型。副作用已发出、随后超时或丢失回执时标为 unknown，停止并禁止自动重试；幂等键只有在工具对端实现幂等时才提供跨崩溃保护。首批随附只读工具即可验收注册机制，默认不提供 shell 或通用文件写工具。

**Skills。** 从明确配置的根发现 `<id>/SKILL.md`，校验 front matter 的 name、description、目录一致性与唯一性。编译阶段绑定允许的文本资源和内容哈希，以有界字节快照或内容寻址读取保证版本一致。提示只注入获准 skill 的名称和描述。模型调用真实注册工具 `skill_read({skill, path})` 获取 SKILL.md 或包内 references；支持技能包中的相对资源引用。验证调用者白名单、规范路径、真实路径、文件类型和大小，拒绝符号链接逃逸。配置了 skills 必须同时授权 skill_read；技能文件的文字和工具回执按实际投入预算。skill 能提供操作说明，其声明不授予工具或文件权限。

**上下文与逐步预算。** 按执行冻结系统指令、技能索引和初始可编辑节点；每个模型请求重新投影窗口与新增消息。计算完整消息、工具 schema、成对调用和结果、提供方续调块、输出预留与必要的安全余量。等于硬上限即溢出。支持关闭压缩、滑动窗口和滚动摘要。裁剪按完整历史轮进行，保留本次输入、当前执行及未完成工具批次；不可拆的固定部分超限即失败。摘要也消耗请求数和独立预算，不递归触发压缩。只有真正采纳的新窗口触发 afterCompact；失败的摘要调用如已发出仍计量。每次覆盖边界必须前进。本次执行过长时可通过分页工具限制结果，不能靠切半个工具回执继续。模型端口保留有序的文本与调用块；最终 snapshot 替换相应 step 的流式文本，保留先前 step。适配器私有续调凭据或签名不暴露给 Hook/SSE。

### 首期样例的一次执行

使用上面的 reference-assistant 定义。样例技能包的参考文件声明“灯塔每日 18:00 关门”。玩家输入“灯塔几点关门？”，宿主返回同一个 executionId，下面三次生成各分配一个 requestId。表里同一条消息在后续请求中沿用原内容与调用 ID。

| 请求 | 按序送入模型的消息 | 模型返回，以及宿主随后的动作 |
| --- | --- | --- |
| 1 | system（定义指令和获准技能目录）→ user（灯塔几点关门？） | assistant 调用 skill_read，callId 为 c1，读取 reference-guide/SKILL.md。宿主验证、执行并记录回执，技能正文说明可用 reference_lookup 查询开放时间。 |
| 2 | 请求 1 的输入 → assistant（调用 c1）→ tool（c1 的技能正文） | assistant 调用 reference_lookup，callId 为 c2，查询灯塔开放时间。只读工具返回“18:00”，宿主保留对应回执。 |
| 3 | 请求 2 的输入 → assistant（调用 c2）→ tool（c2 的查询结果） | assistant 返回“灯塔每天 18:00 关门。”并正常结束。宿主提交一次成功结果，公开正文和终态，分别记录三次请求的 usage。 |

三次请求都传入该定义冻结的工具声明，每次发出前校验整份预算。本例预算充足，afterCompact 的调用次数为零。再次向同一 conversation 追问时，生成新的 executionId，从已采纳的对话窗口开始；无需把工具往返投影为叙事 Run、资料 entries 或舞台消息。

## 四、七个执行 Hook 的完整首版契约

首版在 Agent 宿主注册 `registerHooks({id, version, handlers})`，Agent 定义中的 hooks 数组决定串行顺序；ID 重复或引用缺失在启动时拒绝。执行开始冻结该数组。可依赖现有 QuickJS 技术单独装配受限实现；首版标准注册者是受信宿主，现有 v3 插件不会因同名自动获得 Agent 访问权。`plugin:installed` 属于已有的安装生命周期，和这里的七个执行 Hook 分属不同契约。

**共同签名和限制。** `handle(payload, context) → result | Promise<result>`。context 固定为 `{contractVersion:1, agentId, definitionRevision, conversationId, executionId, occurrenceId, signal}`；signal 是宿主取消句柄，跨隔离边界时映射为中断。payload 只读、可序列化，结果严格校验，返回 undefined 只在契约允许时有效。执行器设置每个监听器的超时和大小上限，并受执行剩余时间约束；终态观察有独立受限清理时限。无通用 SQL、模型凭据、KV 写入或事件广播 API。日志按 executionId、occurrenceId、handlerId、耗时和结果码诊断。变换按上一个有效值串行工作，一个 handler 的整批结果原子采纳；门禁故障拒绝；观察故障仅记诊断。重放和 SSE 补发均不执行 Hook。下列“一次”均为活动进程内一次分派，提交后观察在进程崩溃时可能漏送；可靠消费方可按 executionId 读取终态、自行幂等。

| Hook 与类别 | 确切触发点、次数和输入 → 返回 | 采纳、异常、取消及可见性 |
| --- | --- | --- |
| **input:beforePersist** · 新增，变换 | 通过权限和原文预校验、取得对话租约并预留执行身份后，在有效用户输入首次进入对话历史前一次。位置键 input。输入 `{inputId, text}`，text 是前一监听器的有效文本；返回 `{text}` 或 void。 | 替换只限该条正文，复核非空和长度。非法、抛错、超时跳过该监听器。原文与最终输入各存一次，模型和后续步骤只用有效输入。重试同请求不重复改写。输入采纳前取消则关闭已预留执行，不产生有效用户消息。 |
| **context:afterRender** · 同名既有，Agent 变换 | 采纳输入后、首次预算前一次。位置键 render。输入 `{nodes:[{id,kind,messages:[{role,content}]}]}`；kind 为 system/custom/context，role 为 system/user/assistant。仅列出由配置标记为可编辑的稳定文本节点；返回 `{edits:[{nodeId,messageIndex,content}]}` 或 void。 | 仅改本次模型投影里的字符串，不改已存输入、历史身份、节点顺序、工具块或权限约束。一次结果内重复或越界目标使整批无效；沿用上一有效版本。按最终内容计预算。续调与压缩均复用编辑结果。SR v3 仍消费原 SDK 的节点、可选消息 ID 与 execution/api；Agent 单独版本化绑定。 |
| **context:afterCompact** · 新增，观察 | 成功提交滑窗或滚动摘要的有效窗口后，每次新采纳一次，普通预算检查及摘要失败零次。位置键 compact/decisionId。输入 `{decisionId,step,strategy,coveredThroughId,retainedFromId,summaryId,beforeTokens,afterTokens,inputLimit}`；边界、摘要 ID 缺失为 null，tokens 为宿主估算。返回 void。 | 监听器只能观察已采纳结果，无法修改窗口、摘要或消息。异常、超时、非 void 只记诊断。取消若先于采纳则零次，采纳后保留事实。即使之后生成失败，已提交决议仍可读取。 |
| **tool:beforeExecute** · 新增，门禁 | 仅对新鲜、可执行、已通过宿主授权与 schema 的完整调用，在 handler 开始前一次。位置键 tool/callId/before。输入 `{step,requestId,callId,toolName,toolVersion,args,effect}`；返回 `{decision:'allow'}` 或 `{decision:'deny',code,modelMessage?}`。 | 已注册门禁全数 allow 才执行，无注册门禁则执行宿主策略。首个 deny、无效返回、异常、超时均拒绝，拒绝产生配对错误回执，限制模型可见文案大小。参数、权限不可改写。取消优先，进入收尾。缓存回执复用不再触发。 |
| **tool:afterExecute** · 新增，观察 | 每个首次形成最终处置的可配对调用一次，包括 succeeded、failed、denied、cancelled、unknown；允许参数无效导致只有 after 没有 before。位置键 tool/callId/after。输入 `{step,requestId,callId,toolName,status,executed,modelResult,errorCode,durationMs}`。modelResult 为拟回传的有界 JSON 或 null，errorCode 可空，executed 表示是否已进入 handler。返回 void。 | 在处置和可见结果已记录后调用。允许观察拒绝或错误；不能改写事实、伪造成功、重新执行。异常不影响原结果；已取消的执行不再向模型续调。去重命中及恢复只读取原处置。不存在可靠 callId 的协议错误直接结束执行。 |
| **output.afterGenerate** · 同名既有，Agent 成功观察 | 成功结果已提交、租约释放后，一次。位置键 output。输入 `{text}`，为整个执行的最终公开助手文本，以权威终帧修订各 step 后合成；返回 void。 | 在成功路径的 chain:completed 监听器前串行分派，异常及超时隔离。部分输出、失败和取消零次。旧叙事 Hook 的 text 是成功生成的原文，仍可在身份校验后使用 runData.save；Agent 监听器读公开文本，原插件既不自动转接也不取得此处写权限。 |
| **chain:completed** · 新增，终态观察 | 每个已受理执行在终态提交并释放租约后一次，涵盖 succeeded、failed、cancelled；恢复判为 interrupted 的执行记 failed/reason=interrupted。位置键 completed。输入 `{status,reason,outputText,usage,startedAt,finishedAt}`，与 result 对应字段完全一致；返回 void。 | completed 表示整个调用已结束，成功看 status。成功时排在 output.afterGenerate 分派之后；其余直接分派。读取 result 和 SSE 终态不等待观察者。恢复进程可为其**新提交**的 interrupted 终态分派；读取既存终态不补跑。观察失败不产生第二终态。受理前拒绝没有此 Hook。 |

### 处理器类型草案

以下类型固定返回值和可空字段，运行时还需按上表校验内容。Agent 运行期不得向处理器暴露可修改的内部对象。模型可见回执统一使用结构化成功／错误包络，以区分成功返回 JSON null 和没有回传。

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Awaitable<T> = T | Promise<T>
type Outcome = 'succeeded' | 'failed' | 'cancelled'
type ToolStatus = 'succeeded' | 'failed' | 'denied' | 'cancelled' | 'unknown'
type ToolResult = { ok: true; value: Json } | { ok: false; code: string; message: string }
type StopReason = 'cancelled' | 'interrupted' | 'timeout' | 'request_limit' | 'tool_limit'
  | 'context_capacity' | 'summary_failed' | 'model_error' | 'model_output_incomplete'
  | 'tool_protocol_error' | 'tool_outcome_unknown' | 'internal_error'
type Tokens = { inputTokens: number; outputTokens: number; totalTokens: number }
type Usage = {
  requests: { requestId: string; purpose: 'generation' | 'summary'; modelId: string; usage: Tokens | null }[]
  knownUsage: Tokens
  unknownUsageRequestCount: number
}
type Terminal = {
  status: Outcome; reason: StopReason | null; outputText: string
  usage: Usage; startedAt: number; finishedAt: number
}
type TextNode = {
  id: string; kind: 'system' | 'custom' | 'context'
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
}
type Edit = { nodeId: string; messageIndex: number; content: string }
type Call = { step: number; requestId: string; callId: string; toolName: string }
type Gate = { decision: 'allow' } | { decision: 'deny'; code: string; modelMessage?: string }
type AgentHookMap = {
  'input:beforePersist': [{ inputId: string; text: string }, void | { text: string }]
  'context:afterRender': [{ nodes: TextNode[] }, void | { edits: Edit[] }]
  'context:afterCompact': [{
    decisionId: string; step: number; strategy: 'sliding_window' | 'rolling_summary'
    coveredThroughId: string | null; retainedFromId: string | null; summaryId: string | null
    beforeTokens: number; afterTokens: number; inputLimit: number
  }, void]
  'tool:beforeExecute': [Call & { toolVersion: string; args: Json; effect: 'read' | 'externalWrite' }, Gate]
  'tool:afterExecute': [Call & {
    status: ToolStatus; executed: boolean; modelResult: ToolResult | null
    errorCode: string | null; durationMs: number
  }, void]
  'output.afterGenerate': [{ text: string }, void]
  'chain:completed': [Terminal, void]
}
type DeepReadonly<T> = T extends object ? { readonly [P in keyof T]: DeepReadonly<T[P]> } : T
type HookContext = Readonly<{
  contractVersion: 1; agentId: string; definitionRevision: string; conversationId: string
  executionId: string; occurrenceId: string; signal: AbortSignal
}>
type AgentHandlers = {
  [K in keyof AgentHookMap]?: (
    payload: DeepReadonly<AgentHookMap[K][0]>, context: HookContext
  ) => Awaitable<AgentHookMap[K][1]>
}
```

终态时间取 Unix 毫秒；status=succeeded 对应 reason=null，status=cancelled 对应 reason=cancelled。异常中断和超时使用 failed 及具体 reason。result 字段 text 与终态 Hook 的 outputText 采用同一份已提交值。步序只数生成请求，压缩绑定将使用该窗口的 step，摘要以独立 requestId 计量。配置可缩小宿主的监听器时限与字节上限；变换、门禁必须在执行取消后丢弃迟到结果。工具或模型无视取消时，宿主按时限脱离等待并隔离过期回调。工具处置如已被确认为 unknown，后续事实不能伪装成原调用未发生。

对既有两个 Hook 的修改限定在**新 Agent 上下文中的绑定、输入语义与权限**。现有 SDK 中 context:afterRender 和 output.afterGenerate 均绑定 NarrativeExecution；其携带真实 sessionId、latestRunId，且现有分派以“插件 ID + Hook 名”去重，无法正确承载逐工具调用。新增独立 AgentHookMap，并以 occurrenceId 区分执行位置。不要给旧类型伪填会话 ID，或给现有插件偷偷多投递一次。[现有插件 SDK](../packages/sr-plugin-sdk/src/index.ts) · [现有宿主分派](../apps/server/src/domains/plugins/service.ts)

## 五、SSE 的命名与可靠性

**保留既有会话 SSE 名称，新增独立的 agent.* 事件。** run.completed 已向舞台承诺叙事结算、消息 ID 和 tip；一次 Agent 执行完成无法兑现这些字段。旧会话流不提供 SSE id 与回放，Web 和 SDK 也直接按 run.* 名称订阅。全局改名或往旧流双发会使客户端漏收或重复消费。[现有 SSE 规范](../docs/runtime/server-events.md) · [舞台订阅](../packages/sr-sdk/src/stage/world-story.tsx)

建议 HTTP 表面为 GET /api/v1/agents，POST /api/v1/agent/conversations，POST /api/v1/agent/conversations/:id/executions，GET /api/v1/agent/executions/:id，POST /api/v1/agent/executions/:id/cancel，GET /api/v1/agent/executions/:id/events。提交返回 202 与 executionId；重试复用 receipt，异文冲突或对话占用返回 409。宿主注入与调用者绑定的访问策略，读写按 owner 和资源授权，越权与不存在统一响应。Agent 的 conversationId 不经叙事会话 access 校验。启动能力只对受信宿主入口开放；未提供身份适配时仍可使用绑定的进程内 client。所有 HTTP 参数、结果都用上述同一领域投影。

| 新 SSE 名称 | 附加载荷 | 客户端可据此判断 |
| --- | --- | --- |
| agent.execution.started | agentId、definitionRevision | 已受理，可能尚未发出模型请求 |
| agent.message.updated | step、messageId、revision、text | 已持久的该段可见文本，按 revision **替换**。可合并短 delta 后提交，首期不公开思考和工具参数 |
| agent.tool.started | step、callId、toolName | 已进入执行阶段，不保证对端完成 |
| agent.tool.finished | step、callId、toolName、status、executed、errorCode | 已得工具处置；被拒的调用允许只有 finished |
| agent.context.compacted | step、decisionId、strategy、beforeTokens、afterTokens | 已采纳新窗口，只披露元数据 |
| agent.execution.finished | status、reason、usage | 该 Agent 执行的唯一终态，成功、取消、失败都由同一个事件承载 |

每条公开事件含 version、conversationId、executionId、seq、timestamp，SSE id 编码 executionId 与 seq。seq 在一次执行内单调；跳过私有事实后允许不连续。订阅按 Last-Event-ID 回放所见序号之后的已提交公开事实，再跟随实时追加；以同一存储游标读取到实时高水位，消除“先查再订阅”的空窗。游标属错执行或格式错误在握手前拒绝。消费端按 executionId+seq 去重，慢连接可断开后重接。收到 finished 后关闭；已消费终态的重连返回 204。Hook 是宿主控制点，SSE 是已发生的公开结果；二者不逐个同名映射。授权输入、工具参数、技能正文、原始模型元数据和内部 Hook 诊断不会因订阅事件而泄露。

## 六、持久性、扩展与实施面

受理以 clientRequestId 去重，在短事务内独占 conversation、冻结定义、预留 executionId，并记录原始输入。有效输入另行采纳。只增记录覆盖输入、合并的可见正文修订、模型请求及已知／未知计量、工具意图与结果、压缩决议和终态。必要的提供方续调数据限内部使用。所有查询投影与相应事实同事务更新，提交后才广播。每一步外部调用都在事务外。启动时独占恢复未终态执行，保留已确认正文；无回执的已派发副作用记 unknown，补唯一终态，不自动重做。下一次输入从已采纳历史构造有效且配对的模型视图，保留未决操作的诊断和可见部分正文，不把孤立工具消息发送给模型。相同历史在关闭所有外部调用端口的条件下必须能重建同样的查询和 SSE 结果。

插件未来取得的应是授权后的 AgentClient 和模型调用能力，凭据、工具实现和数据目录均由宿主绑定。若将来 Agent A 委派给 B，可由受控工具调用相同 start/result/cancel 接口，届时补父子身份、权限收窄、取消传播、共享预算与防递归；首期以两个独立定义并行执行验证隔离。先不引入多 Agent 调度器、消息总线、通用 workflow DSL 或业务专属终审。部署内只有一个宿主进程拥有这份 store；多进程调度是单独的租约与恢复问题。

### 计划变更文件目录

以下为建议实施面，本轮只更新 plan 文档。目录树中的分组表示文件职责，测试与各属主同目录放置。

```text
.
├── apps/server/src/
│   ├── infrastructure/agent-runtime/                   [新增] 通用执行协议与驱动
│   │   ├── index.ts、types.ts、execute.ts               [新增] 端口、状态转换、步骤与终态
│   │   ├── tools.ts、skills.ts、hooks.ts                [新增] 注册、资源目录和七个生命周期
│   │   ├── context.ts、events.ts                        [新增] 窗口与标准事件投影
│   │   └── {execute,tools,skills,hooks,context}.test.ts [新增] 通用契约测试
│   ├── infrastructure/model/{client,adapters/pi/client,adapters/pi/stream-content}.ts
│   │                                                   [修改] 可选工具声明与有序续调；保持单次调用兼容
│   ├── infrastructure/model/adapters/pi/client.test.ts  [修改] 真实格式夹具与回归
│   ├── domains/capabilities/agent/                      [新增] 对外能力宿主
│   │   ├── index.ts、service.ts、config.ts、store.ts      [新增] Client、定义、独立 SQLite 日志与恢复
│   │   ├── routes.ts、stream.ts                         [新增] 独立 HTTP/SSE 与授权
│   │   └── {service,config,store,routes}.test.ts        [新增] 受理、防重、重连和恢复
│   ├── app/{usecases,mount,create-app,server}.ts         [修改] 按配置装配、生命周期与路由
│   └── domains/capabilities/index.ts                    [修改] 导出 Agent 公开能力
├── apps/server/src/app/server.test.ts                   [修改] 空工作区首次启动、启停、失败清理和关闭顺序
├── apps/server/{AGENTS.md,eslint.config.mjs}、AGENTS.md  [修改] 落地后约束依赖方向
├── apps/server/test/agent-reference/                    [新增] 可执行配置、参考工具、SKILL.md 和样例资源
└── docs/runtime/{agent-runtime,agent-hooks,agent-events}.md [新增] 实施后发布消费者契约
```

预计无文件删除。现有 v3 SDK、会话 SSE、叙事和舞台目录不在变更树内。参见[实施任务与验证矩阵](./AgentMode接入实施任务.md)。
