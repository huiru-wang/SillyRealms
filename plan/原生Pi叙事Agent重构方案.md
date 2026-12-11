# 原生 Pi 叙事 Agent 完整重写方案

本方案取代单会话试用方案及之前的双阶段设计。建议整体替换叙事执行、剧情存储、命令与事件、舞台消费端；继续使用 Pi 1.5.0、SQLite 和现有世界创作能力。本次交付是设计。[实施任务与验收](./原生Pi叙事Agent重构任务.md)

## 1. 先确定产品语义

- **一个玩家输入对应一个 Run。** Run 可以产生零条或多条助手消息、多次工具调用和多个模型请求。runId 用于停止、查询和插件记录；messageId 只在一条公开消息实际产生时分配，用于展示、增量和历史；requestId 用于单次模型请求计量。工具调用用其 requestId 与原生 toolCallId 配对。
- **停止整个 Run。** 停止请求只指向会话中的 runId。从受理开始到终态提交，都可以点击停止。没出字、正在检索、两条消息之间、正在摘要或正在输出都有效。同一 runId 正在重新生成时，抵达的停止命令停止当下的工作。终态后重复停止返回既有终态，其他 Run 不受影响。
- **重生成先删后跑。** 最新已结束的玩家 Run 才能重生成。受理事务保留 runId、原用户消息与更早剧情，删除该轮旧生成结果，再执行普通任务。新任务失败就记录失败，旧回复不会复活。Agent 接口没有 send/regenerate 参数，也没有历史 Attempt 表、选择版本或草稿采纳流程。
- **公开正文允许多条。** 例如 R 先输出 A“她翻开了航海日志”，调用工具读取船长条目，再输出 B“最后一页有他的签名”。舞台依次显示 A、B；停止 R 不需要知道当前是哪条消息。重生成删除 A、B，R 的玩家输入只出现一次。A 完成后、B 写了一半时停止，保留完整 A 和本次 B 的有效前缀。

## 2. 旧逻辑审计与处置

| 旧假设及代码证据 | 完整改造决策 |
| --- | --- |
| 受理时预订 assistantEntryId，stop、上下文发布、最终 SQL 都校验它。现有进程锁本身已经按 permit 对象身份区分所有者。[命令](../apps/server/src/domains/narrative/index.ts) · [写许可](../apps/server/src/infrastructure/cache/index.ts) | 删除预订与公开 executionId。用户命令按 runId 处理；内部迟到回调按宿主持有的当前写许可校验。用户停止与回调丢弃是两个不同的操作。 |
| 默认 ModelClient 与按会话启用的 Pi driver 并存。driver 固定空工具、首 turn 结束、取 generated[0]；共享结果映射把 tool_calls 判为失败。[Pi 试用代码](../apps/server/src/domains/agent/pi/run.ts) · [终态映射](../apps/server/src/shared/turn-outcome.ts) | 删除双选路、单快照正文执行器和无条件工具错误映射。消费完整 Pi 生命周期。每次真实模型派发单独记账。 |
| 旧收集器拒绝第二次 request_started，正文/摘要由不同路径派发；正文计量和上下文诊断曾整体关联首个请求。[收集器](../apps/server/src/infrastructure/model/collect.ts) · [摘要调用](../apps/server/src/domains/narrative/start.ts) | 每请求一行，绑定自己的窗口、策略和用途；摘要同走原生 Pi。一次请求的结束与 Run 结束分别处理。 |
| runs.assistant_entry_id 为必填唯一列；开场用助手消息 ID 填这个槽位；finishRun 接受一个 reply；重生成用首条 assistant 的 seq 推断该删哪些摘要；用量查询也会按该 ID 连接 entries。[Schema](../apps/server/src/infrastructure/database/schema.ts) · [仓储](../apps/server/src/domains/sessions/repository.ts) | 明确 opening/player 两种 Run；输出按外键和序号一对多；摘要按来源覆盖范围与生成阶段判定能否复用；记录查询按 Run/请求键。保留开场原子创建和重生成清理语义。 |
| 正文、材料、压缩条目同处 parent/tip 链；context 从最后一条普通 user 猜 user.input，恢复阶段把助手投影为纯文本。prepareContext 既读世界又发起摘要、写检查点。[历史投影](../apps/server/src/domains/context/stages/history/index.ts) · [上下文入口](../apps/server/src/domains/context/prepare.ts) | 分开剧情消息、材料和检查点；任务显式携带原用户输入，历史只取此前 Run；本轮原生 transcript 始终由 Pi 持有。context 负责确定性计算，宿主负责摘要派发及提交。 |
| 历史裁剪按整 Run，滚动摘要额外保护两个历史 Run。旧估算主要看 message.content；动态材料在窗口移出后可能重载。[压缩](../apps/server/src/domains/context/stages/compact/index.ts) · [保护边界](../apps/server/src/domains/context/stages/compact/rolling-summary.ts) | 保留整轮边界、待处理输入和作者顺序。把保护多少历史轮次显式写进策略；默认可沿用 2。预算覆盖原生工具声明、参数、结果和输出预留；多轮内按来源版本去重并计费。 |
| SSE 无回放；WorldStory 使用一个 activeId、一个 live 缓冲和 messages[0]；Web 异常提示、host stop、SDK 终态也认预订的助手 ID。[SSE](../apps/server/src/infrastructure/events/session-events.ts) · [WorldStory](../packages/sr-sdk/src/stage/world-story.tsx) · [Host](../apps/web/src/stage-host/commands.ts) | 重新定义 Run 与消息事件。舞台按有序消息集合归并；恢复时覆盖为同一水位的快照。展示进度和停止按钮只订阅 Run。 |
| 插件读 Run 数据通过 sessions.executionId 判断存在，审计清理比较执行 ID。驾驶世界把 assistantEntryId 用作仿真/播放来源；角色立绘 ZIP 也读取该字段。[插件读路径](../apps/server/src/domains/plugins/operations/query-run-data.ts) · [驾驶舞台](../data/initial/worlds/driving-lesson/components/DrivingStage.tsx) | 插件按可访问 session、Run 和启用状态读取。重生成在同一事务重置 Run 数据；若保留审计则按 Run 清理。世界按 Run 重置，按 messageId 播放新内容。重做受影响包并标注 SDK 要求。 |
| provider 特定的中途 system、thinking/sampling 和未知 usage 处理有实际协议依据；媒体目录也有声明但未必有执行驱动。[模型适配](../apps/server/src/infrastructure/model/adapters/pi/client.ts) · [用量](../apps/server/src/infrastructure/model/adapters/pi/usage.ts) · [媒体路由](../apps/server/src/domains/capabilities/routes.ts) | 迁移经验证的能力、路由和参数测试到原生 Provider 边界。保留精确数值、零与省略的区别；过时例外按实际 Pi payload 验证后再决定。TTS/生图独立调用。 |

保留的工程约束还包括：用户输入先落库、每会话单写、会话访问控制、世界更新与运行互斥、状态三种作用域、凭据隔离、事务外网络 I/O、提交后通知、隔离 EJS 和作者模板顺序。冻结状态与只读工具足以完成首版，插件 Hook 调度和可写工具不在本次重写范围内。

## 3. 目录、入口与实际调用

~~~mermaid
flowchart LR
  W[Web / SDK] --> N[narrative 命令]
  N --> R[Run 写许可与 SQLite]
  N --> C[context 捕获和编译]
  N --> A[narrative/agent]
  A --> P[Pi runAgentLoop]
  P --> T[只读世界资料工具]
  P --> M[pi-ai Models.streamSimple]
  M --> X[内置及扩展文本 Provider]
  A --> O[narrative 持久化和公开事件]
  O --> W
  W --> K[capabilities/tts 与 image]
~~~

- **domains/narrative** 拥有命令、Run、剧情消息、执行期写许可、持久化和面向舞台的协议。决定对哪个 Run 发命令和保存哪些公开消息。**domains/narrative/agent** 接收 `execute(task, signal, sink)`。task 是冻结的原生模型绑定、预算、已编译输入和本世界的工具；sink 交付消息/工具/请求的生命周期。SQL、HTTP 和命令种类留在宿主。
- **domains/context** 拥有世界材料、预设渲染和历史窗口算法，输入为宿主捕获的数据，输出带来源的有序块、检查点或待执行的摘要工作。**sessions** 管理会话与配置。创建会话的用例由组合根注入“创建开场 Run”的写操作，与会话和初始状态在同一事务提交。state、plugins 通过最小的 Run 读写接口接入，避免 narrative 与它们互相导入内部实现。
- **infrastructure/pi** 初始化一个 pi-ai Models 目录，在装配阶段以 setProvider 注册额外文本 Provider，按 providerId/modelId 解析原生 chat model。兼容端点复用 Pi 协议；新协议实现原生 stream、streamSimple、AssistantMessageEventStream、工具参数、usage、取消及错误。setProvider 会按供应商 ID 覆盖，扩充同一供应商须先组成完整条目。每次绑定连接自身的 credentialRef、端点版本和选项，并发会话不更改进程级密钥。外层 StreamFn 只做准入、计量及选项绑定，直接返回原生流。
- **domains/models** 维护可选连接和能力投影。文本探测是独立的无工具任务，不创建剧情。**domains/capabilities/{tts,image}** 分别处理媒体输入、取消和结果。TTS 复用现有协议；生图补齐可执行驱动、HTTP 和 SDK，可由 capability 调用 Pi 的专用 generateImages 或对应媒体协议。目录中只有任务标签的模型不对外声称可生成。音频、图像字节和媒体计量不进入叙事 Run。

## 4. 一个自然续调的原生 Agent 循环

**默认一次叙事任务启动一个 Pi 循环。** 模型可以直接答，也可以输出可见正文、调用工具、读取结果、再写下一条。取消“先强制研究一次、再启动第二个无工具循环”的默认策略。这样普通剧情一请求可结束，复杂剧情自然多轮，同一任务内完整保留供应商需要的原生工具配对和回放字段。摘要若有需要，是独立、无工具、共享本次预算的辅助调用。

1. 受理时捕获有效模型、预设、角色、世界版本、三域状态、历史版本和当前输入。模型覆盖次序为会话连接、预设绑定；受理后使用冻结的配置。凭据只在发送边界解析。模型不支持作者所需的角色顺序或工具时，给出明确错误。
2. 通过 runAgentLoop 启动；编译后的初始消息包含本次玩家输入一次。Pi 的 prepareRequest 处理每轮上下文准备，最后的原生 StreamFn 复核归一化后的真实请求。beforeToolCall 在执行前验证会话范围和额度。首版工具顺序执行，自然 toolResult 触发续调；普通完成默认结束。仅在策略确有待核实事项、有剩余额度时才通过 finishTurn/prepareNextTurn 指定下一项任务。供应商 error/aborted、截断参数、循环无进展均有有界出口。
3. **展示策略明确到原生内容块。** 叙事任务内模型公开 text 是可展示的助手发言，含工具调用的 turn 也可有公开文本。首个非空公开文本创建消息，后续 delta 更新同一 ID；若只有最终快照有文本，在收到快照时创建。一个原生 assistant 消息最多对应一个公开助手条目；下一条原生 assistant 消息独立分配 ID。纯工具调用只发工具进度，模型 thinking、签名、原始 toolResult、摘要任务文本不进入舞台。作者需要最终呈现的内容直接输出为公开文本；无需从隐藏推理猜测哪些句子可公开。
4. message_end 校正该消息的最终内容；turn_end 只关闭一个模型步；整个循环结束才结算 Run。自然结束且本次至少有一条有效剧情消息即成功。只调用工具而没有任何可见正文时，在余量内安排一次明确的收尾请求；仍无正文则以 no_public_output 结束。中途出错保留已完成消息和当前有效部分消息。每个 Run 的一次执行只发布一个终态。

**材料的两种入口。** 作者常驻角色、关键词材料和固定状态进入准备好的 context 标记，保留自定义前后置节点。关键词只扫描当前玩家输入和历史剧情。隔离 EJS 渲染按世界版本、条目和本次状态冻结值缓存。新增 search_materials、read_materials 原生只读工具：搜索返回限长候选，读取按已绑定的世界与作者可检索性返回带版本的正文。禁用/隐藏项、跨世界 ID 均无法通过直接 read 绕过。已读取结果只在当前原生 transcript 出现一次，记录来源；下一 Run 的历史材料仅使用已提交的有效快照。相同 ID 不同类型用 (world, kind, id, revision) 区分。工具与摘要均不伪造玩家发言。

**预算。** 先从预设与服务器上限得到每步窗口、累计输入/输出、请求数、工具次数、结果体积、deadline 和最短收尾时间。单步输入必须严格小于 min(预设输入上限, 模型窗口 − 本步最大输出 − 估算余量)。按最终消息、system、工具声明和调用/结果一起计数；无精确 tokenizer 时标记估算方法。每次实际重发上下文都计入累计输入。单请求 thinking level 与允许的模型步数分别配置。开启检索时，预留一次有界的收尾请求，但模型直接完成即释放预留。接近上限时关闭新工具、将有限证据带入收尾；模型不支持中途调整工具声明时，收尾采用单独的原生无工具调用并占用同一预留。禁止无界追加或自动跨执行器重发。

历史超窗先截短可选检索内容，随后按完整历史 Run 裁剪；一次 assistant toolCall 与相应 toolResult 同进同出。滚动摘要至多一次，摘要不能递归触发摘要；其输入、输出、用时也要占用账户。缩至最小仍不够就返回 context_overflow。建议初始上限为每次玩家生成 4 次模型请求（含摘要和收尾）、4 次只读工具执行，单次工具结果最多 8 KiB；实际总 token、超时与有效最大输出按预设和供应商限额冻结。数值是待实测的默认值。usage 缺失记 NULL，与实报零区分；未知消耗按预留上界管控后续派发。单列首个模型事件耗时和玩家看见第一段正文的耗时。

## 5. 存储、删除与恢复

采用新 SQLite schema。以下表名是目标模型，索引和约束随 schema 一次创建。

| 实体 | 最小数据与约束 |
| --- | --- |
| sessions | 会话配置、worldId、当前剧情 revision、事件高水位。revision 用于命令并发控制；事件 seq 用于增量读取。 |
| runs | runId、sessionId、ordinal、kind(opening/player)、status、stopReason、冻结配置、Run 状态、开始/结束时间。UNIQUE(sessionId, ordinal)，活跃状态在每会话上有部分唯一索引。opening 是已完成的作者开场，承载初始状态，不能重生成。 |
| messages | messageId、sessionId、runId、ordinal、role、正文、streaming/complete/partial。复合外键强制归属，UNIQUE(runId, ordinal)，每 player Run 恰有一个用户输入，助手可有任意条。开场助手消息有正文才建，不预留空消息。普通列表按 Run 与消息序号读取。 |
| model_requests、tool_calls | 请求保存 requestId、runId、序号、用途、连接与模型版本、窗口估算、预留、实际 usage、耗时、状态；工具表通过 (requestId, toolCallId) 关联发起方，保存状态、时长、来源引用与截断标记。凭据、原始供应商 payload、私有思考不入库。 |
| material_snapshots、context_checkpoints | 记录条目来源、版本、实际用于哪个请求、需要跨轮保留的渲染内容；检查点记覆盖的完整历史 Run 区间、内容指纹、对应摘要及请求。用显式来源区分“执行前的历史压缩”和“本轮产生的内容”。 |
| narrative_events、command_receipts | 叙事日志 (sessionId, seq) 唯一，保存有界公开事件和保留水位。发送/重生成用客户端 commandId 去重，记录请求摘要及最小受理回执；同键同命令返回原回执，同键不同输入拒绝。回执不复制已删消息正文。 |
| plugin_run_data、状态记录 | 插件数据归属 (sessionId, runId, pluginId)；Run 状态从前一个 Run 的已提交状态继承。首版检索工具只读。会话/全局状态按其属主服务的既有权限与写许可变更。 |

**写入顺序及失败行为**

1. **受理。** 宿主验证会话访问、预期 revision 和幂等键，领取独占写许可。发送事务写玩家输入与新 Run；重生成事务检查最新终结的 player Run，**先删除这次旧生成的全部助手消息、主请求/工具数据、材料、插件记录和依赖该输出的摘要/计量**。输出前的历史摘要仅在覆盖区间与指纹仍有效时保留并关联原请求。重置 Run 状态、从前驱继承状态，递增 revision，记录删除集合与受理回执。事务提交后再构建任务。事务自身失败原子回滚；一旦受理提交，后续模型失败也不恢复旧内容。旧正文的事件载荷一并清除，提升日志保留水位。
2. **执行。** 所有异步写入经过宿主闭包，在短事务内检查同一 permit 仍为当前持有者，以及 Run 状态是否允许此次写入。permit 按对象身份比较，沿用当前单进程、独占数据库启动前提；无需向客户端分配执行版本。停止命令在同一串行化位置校验活动 Run，进入 stopping、触发共享 AbortSignal，关闭新的模型/工具派发。已发出的外部请求可能继续收费，本地脱离等待并拒绝它的迟到增量；收尾只接受宿主已观察到的内容和允许结算的计量。
3. **流式提交。** 消息开始/完成写入自身记录。正文增量按时间或大小合并；同一事务更新消息前缀与事件。每个模型请求在调用 Pi 前持久化预留及派发意图，收到回执后按 requestId 幂等结算。调用 Pi 与远端接收间不存在跨系统原子性，崩溃时这段区间标记为未知，不能据此重复提交。活动任务无有效正文时不建助手消息。
4. **终态。** completed、stopped、failed、interrupted 明确区分。终态事务确认当前许可，更新最后的部分消息、材料、计量、状态和终态事件；已完成的 A 不因 B 被停止而降为 partial。提交后释放许可，再唤醒订阅者。重生成时同一 Run 允许从终态重新进入 running，事务仅在一次 running/stopping → 终态转移时追加一个终态事件，不能给 runId 建“终身仅一条终态”约束。重复 stop 在终态返回当前状态。存储提交失败不能发布成功；不可恢复时停止受理，由启动恢复处理。
5. **重启。** 独占启动先扫描 running/stopping，保留已有消息和已提交前缀，未完成的非空消息转 partial，未结算的已派发请求记未知，用 interrupted 关闭 Run 后再开放请求。启动不续跑旧原生 transcript。对会话截断、删除、历史编辑同步清除或失效引用其内容的材料、摘要和检查点，防止下轮读到旧剧情。

Run 用量显示该轮当前保留的数据，符合“重生成直接删除”的交互。已经删除的请求可能产生了真实费用；此处不是供应商账单。如将来需要财务审计，应单独定义不含剧情的账务保留规则。

## 6. HTTP、事件与消费端切换

| 操作 | 目标契约 |
| --- | --- |
| 发送 | POST /sessions/:s/narrative/runs，传 text、commandId、expectedRevision，202 回 runId、userMessageId、revision、seq。 |
| 重生成 | POST /sessions/:s/narrative/runs/regenerate，传 commandId、expectedRevision。服务端定位最新可重生成 Run；回相同 runId、原用户消息 ID、deletedMessageIds 和新 revision。重复 HTTP 请求不重复删除或调用。 |
| 停止 | POST /sessions/:s/narrative/runs/:runId/stop，空请求体。按 session 访问权限与 runId 操作；已结束返回终态，其他会话的 ID 按不可访问处理。 |
| 查询 | stage 快照返回 activeRunId、最新逻辑 Run、按顺序的公开消息、当前进度、revision 和 seq；Run 列表按完整 Run 分页，详情按请求列出安全计量。 |

以上路径使用现有 /api/v1 前缀，新服务和 SDK 同版交付。叙事事件信封为 `{v, sessionId, seq, runId, kind, data}`。受理产生 run.started 或 run.restarted（含删除集合），进度用 run.phase；message.started、message.delta、message.finished 均带 messageId，增量另带 offset（明确为 UTF-8 字节）和 text；工具仅发布有权公开的状态与显示名；结束用 run.finished 带 status、reason、usage。消息结束不关闭 Stop 按钮。旧消息 ID 与旧 run.delta 格式一起退役。

叙事日志只保证叙事事件的顺序。状态、世界、插件等既有 SSE 通知可共用连接，使用各自快照校准；其非持久通知不得推进叙事游标。提交事务分配 seq；服务端先订阅唤醒信号再分页读已提交日志，心跳补读，发送 SSE id。断线按游标续读；落后于保留水位时发送 reset，客户端用同一读事务的快照和 seq 替换本地投影。快照读取与重连之间的事件按 seq 补齐，旧 seq 幂等丢弃。

SDK 维护 activeRunId 和按 (runId, messageId) 排序的消息集合。只要 Run 活跃，即便消息集合为空，Stop 也可用。任意消息完成或打开下一条都不会改变 Stop 的目标。重生成事件一次删除公告中的全部 ID 并清空旧临时状态；恢复旧游标不能重现已删正文。驾驶世界重置其本轮播放队列，按消息分别接收增量；重连仅恢复显示，不重复播放历史语音。同步更新错误通知去重、用量面板、StageHost 命令、插件 SDK 和世界/插件资源包的目标运行版本。

## 7. 不兼容切换与撤回

选用**新数据根 + 新 schema 版本**，不提供 v35 SQLite 迁移或旧 wire 格式读写。现在启动会检查 SQLite 头和整库版本，新根意味着旧会话、世界状态、导入的世界、预设、模型连接、插件安装/KV 和设置均不会自动带入。可按已有公共包格式重新导入仍受支持的内容，模型连接按新根重新绑定凭据。可移植世界卡/预设的作者输入单独版本化；本次保留可用作者格式，要求新字段或新 SDK 的内容声明最低版本。既有库和凭据文件不被清空或覆盖。[当前工作区校验](../apps/server/src/infrastructure/database/workspace.ts)

- 开发可在隔离的新根实现完整纵线；发布产物只有一个生产叙事入口。Server、Web、Stage、SDK、受影响 ZIP 和分发宿主一起发布。桌面/Android/单服务器分别显示所用数据根和版本；备份涵盖 SQLite（含一致的 WAL 状态）、导入文件与凭据配置。
- 版本撤回靠**旧程序 + 原数据根**。新程序在新根产生的剧情不会自动回灌旧库。没有安装包回退、原根备份与新根路径验证前，不发布自动更新。
- 驾驶世界源码与归档 2.3.0、2.2.6 均含旧字段；角色立绘 1.5.1 的组件也含旧字段。发行时另出兼容新 SDK 的版本，保留历史制品。当前 manifest 只安装小饭馆，不应为迁移把驾驶世界或插件加入默认安装。行动建议归档读取 latestRunId，验证事件时机；TTS 归档另做 capability 回归。

## 8. 实施变更文件树

相对当前工作区；花括号列出同类文件。新增/迁移的测试与实现同目录。归档版本号在实际发版时确定。

~~~text
apps/server/
├─ eslint.config.mjs、src/testing/architecture.test.ts                 改：原生 SDK、域与仓储边界
├─ src/app/{usecases,services,mount,server}.ts                         改：唯一叙事入口与同版装配
├─ src/domains/
│  ├─ agent/                                                          删：独立试用域，原生测试随职责迁移
│  ├─ narrative/
│  │  ├─ {index,routes,types,events,narrative-query,regenerate}.ts    重写：命令、查询、公开事件
│  │  ├─ {start,execute,model-call}.ts                                删：旧正文/摘要双派发、单快照结算
│  │  ├─ {run,service,repository}.ts                                  新：Run 生命周期、短事务、剧情与请求记录
│  │  └─ agent/{execute,budget,messages,tools/materials}.ts            新：Pi 循环、准入、公开投影与只读工具
│  ├─ context/{index,types,prepare,stages/**}.ts                       重写接口，迁用渲染/激活，拆出压缩计划
│  ├─ sessions/{run,service,repository,schema,projection,types}.ts     改/迁：剧情 SQL 移至 narrative，保留会话配置
│  ├─ sessions/operations/create.ts、state/、plugins/                   改：开场、状态、Run 查询与数据重置
│  ├─ presets/{schema,default}.ts、worlds/、models/                     改：策略、资料可见性、连接能力与探测
│  └─ capabilities/{routes,index,tts/index,image/index}.ts             改/新：分离媒体执行与目录
├─ src/infrastructure/
│  ├─ pi/{models,connection,providers/*}.ts、media/{speech,images}/    新/迁：原生文本 Provider、独立媒体驱动
│  ├─ model/{client,collect}.ts、model/adapters/pi/{binding,client,request,stream-content}.ts  删：旧 SR 流适配
│  ├─ model/adapters/pi/{sampling,request-options,usage,testing/provider}.ts   迁：协议测试、有效参数与用量
│  ├─ model/{catalog,speech,speech-audio}.ts、model/adapters/{speech/,mosi.ts,minimax-cn.ts,novelai.ts}  改/迁：目录投影与媒体声明
│  ├─ database/{schema,workspace,connection}.ts、cache/index.ts         改：新库版本、约束、内部写许可
│  └─ events/{session-events,event-hub}.ts、logging/run-logger.ts      改：叙事游标、唤醒与诊断
└─ src/shared/turn-outcome.ts、src/testing/{fixtures,run-fixtures}.ts  改/删旧分支：Run 终态与多消息夹具
apps/web/src/
├─ features/sessions/{SessionPage,SessionSettingsDialog,client,types,usage,session-error-notices}.*  改：绑定 Run、恢复与设置
├─ features/{presets,models}/、transport/session-events.ts              改：预算、能力与 SSE
└─ stage-host/{commands,StageHost,frame-commands,tts}.*、images.ts¹     改/新：停止命令、媒体桥
packages/
├─ sr-sdk/src/{stage-contract,story-types,stage/{context,runtime,world-story,capabilities}}.*  重写剧情契约、集合和能力
└─ sr-plugin-sdk/src/index.ts                                         改：插件事件与 Run 记录
data/initial/{presets,worlds/driving-lesson/components/DrivingStage.tsx}  改：默认策略、消息级渲染和语音队列
data/initial/worlds/、resource/plugins/                                新：受影响世界与角色立绘的新版本 ZIP
apps/web/tests/、packages/sr-sdk/test/                                 改：双消息、重置、恢复与世界夹具
apps/{desktop,android}/、scripts/bundle-runtime.mjs、deploy/             改/验证：新根、原生依赖、版本撤回
docs/runtime/{server-narrative,server-events,server-http,web-runtime,server-plugins,state-v2}.md
docs/{sdk,creator,reference}/                                         改：新协议、作者材料与 SDK 升级说明
~~~

¹ 生图桥新增位置为 apps/web/src/stage-host/images.ts。AGENTS.md 只维护长期工程原则。上述业务契约落在运行与 SDK 文档中。
