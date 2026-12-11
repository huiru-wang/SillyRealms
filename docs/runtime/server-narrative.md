# Server 叙事执行

## 从输入到回复

一次发送创建一个 Run。服务端按会话选中的模型配置读取凭据，按预设构建上下文，在 `domains/narrative/agent` 中调用 Pi Agent Core 的原生循环。Pi 可以直接回答，也可以多次调用工具、读取结果后再作答。`infrastructure/pi` 将同一 Pi 模型目录用于会话选模和原生流调用。扩展文本模型时，将模型和流实现注册到传给 `createPiModels` 的 Pi registry；组合根复用同一 registry 解析会话选模和发起请求。TTS 和生图独立于叙事循环。

| 阶段 | 数据和事件 |
| --- | --- |
| 受理 | 同一事务保存 Run、玩家输入及本轮配置。每个会话同时只能运行一个 Run。提交后发布 `run.created`。 |
| 模型调用 | 每条助手消息首次产生可展示正文时分配消息 ID，追加 `streaming` 行。后续增量更新同一行，再发布 `run.delta`。消息结束时以定稿更新原行。同一轮的后续回复单独建行。 |
| 读取资料 | 有可读条目时注册唯一的 `read_materials({ids})`。本轮工具说明列出启用的 on_demand 角色和世界书的 ID、类别、名称与用途，并计入输入预算。目录为空时以零工具运行。 |
| 停止和失败 | 按 `runId` 取消模型、工具或上下文准备。Run 记为 `stopped` 并保存原因，正在输出的行收为 `partial`。首字前失败仅保留玩家消息及已提交的上下文记录。启动时将中断的 Run 和未完成的消息一并收尾。 |
| 完成 | 保存本轮各次模型请求的计量和 Run 终态。释放会话锁后发布激活通知、`run.usage` 和终态。下一次发送按序恢复保留的公开对话与资料快照。 |

### read_materials

参数为非空数组 `ids`，每项是本轮可读目录中的条目 ID。工具按请求顺序逐项返回。重复 ID 在同批和跨调用时都保留各自的位置。正文用本轮捕获的用户和状态渲染 EJS，同一条目可复用渲染结果。

每次成功读取产生一条 `material` 快照。下一次模型请求在对应位置收到带标题和正文的 `user` 消息。助手在发起调用时写出的叙事文字保留为 `assistant` 消息。Pi 在循环内处理调用与结果的配对，续调和跨 Run 回放沿用相同的资料消息顺序。舞台只显示公开叙事，并用 `run.tool` 表示工具活动。

工具的结构化返回形如 `{"items":[{"id":"ledger","status":"ok","content":"…"},{"id":"unknown","status":"unavailable"}]}`。目录外的 ID 和渲染为空的项向本轮模型返回临时的 `unavailable` 提示。只有成功写入的快照进入资料历史和本轮激活 ID。后续写入失败时，已提交批次仍参与正常结算的激活 ID 写入。每条快照分别占用输入预算，整轮滑出窗口或被摘要覆盖后，后续上下文才移除这些快照。

## 消息与计量

SQLite v37 在空数据根初始化。`runs.id` 标识 Run，`runs.seq` 全库自增。读取会话历史时按 `session_id` 筛选，以 `runs.seq DESC` 分页选取整轮。`entries.seq` 在会话内递增，决定对话、材料、摘要的原始次序；舞台只展示消息，按条目序号升序排列。`entries.id` 是对应消息的 `messageId`。角色或世界书快照和摘要各有独立条目类型。

`metrics_json.main.requests` 包含每次已开始的 Pi 模型请求，按调用顺序记录。成功摘要另存于 `metrics_json.summaries`。已知 token 数求和，缺少供应商用量的请求计为 unknown。首次请求的组成统计描述预设编译结果；工具续调的输入 token 数取该调用的实际回报。

## 上下文构建

世界、玩家身份和预设来自会话的 worldId、userCharacterId 和 runtimeConfig.narrativePresetId。每次发送读取会话的 apiModelConfigId，并在缺少选择时提示选模。本轮摘要、主请求与计量使用当轮捕获的模型配置；输出语言另取应用设置 locale。快照在凭据或模型异步等待前完成，本轮不受后续配置、语言或消息内容编辑影响。

只接受合法的 user/assistant 历史消息，payload.message 的角色须与 entry.role 一致，content 为文本、timestamp 为有效非负数。reasoning/tool_calls 不进入正文投影、材料关键词扫描或模型提示词。历史恢复读取前驱链上最近已发布的 checkpoint 和其中明确引用的摘要，按原始顺序补齐之后的实际消息。没有 Run 或 Run 快照为空时，run 视图为空；叙事提交不重复初始化 opening，新会话已由创建用例保存首条消息及状态。

每次发送只扫描当前和上一个 Run（起始开场也计一轮）的全部公开 user/assistant 正文，包含部分回复。服务端按 runs.seq 选轮、entries.seq 取消息，独立于摘要检查点。关键词按字面区分大小写，支持 any、all 和排除词。常驻项进入角色与世界书预设变量。角色与世界书 ID 在卡内共同唯一，新增动态项按共享 order 升序排列，默认 0。同值时世界书先于角色，同类保留声明顺序。空白正文跳过。

宿主在不可编辑的 context 节点依次输出采用的 system 摘要、按 seq 排列的对白和已存资料、当前输入、本轮新增资料。资料独立作为 user 消息，首行标明世界书标题或角色名。关键词自动加载按保留窗口内的 material_id 去重。裁掉已有资料所属 Run 时，对本轮仍命中关键词的资料重新加载并计入预算。按需读取的每次成功请求各自追加，回放保留重复条目。

叙事每次构建把已启用 prompt 交给同一 EJS 渲染器。每次渲染在工作线程中的独立 QuickJS 环境运行；顶层声明按执行顺序共享，每个节点独立收集输出。选中角色、条目的 prompt 在首次读取时用独立环境执行，只能访问身份及三域只读快照，每条在候选内缓存一次。模板同步执行，每次候选共用 1.5 秒执行时限，工作线程有 5 秒终止时限；每个 JS 环境限制为 48 MiB 堆与 512 KiB 栈，候选累计模板输出最多 4 MiB。并发最多占用四个工作线程。失败返回可用的节点或材料位置并结束准备。历史、输入和插值结果按文本处理。预算按最终消息估算。

系统和自定义提示词按 config.nodes 的顺序渲染，每个节点按指定角色独立生成消息。空提示词不产生消息，模板编译失败返回错误。

标准预设以 context 结尾。自定义节点可放在 context 前后；需要向模型提供状态时，作者通过 EJS 显式输出所需记录。三域记录按卡内顺序构建，缺失快照值时省略 value。

资料和真实对白有独立类型。新资料以 entries.type=material 保存，role 为 lorebook 或 character，material_id 为卡内 ID，payload.text 为发给模型的标签和正文快照。历史回放读取快照。角色和世界书的动态正文可读取用户身份及三域状态。

### 资源目录

世界模块从已捕获的目录生成主叙事变量 `resources`，每组包含 type、可选 prompt 和 items，每项包含 id、prompt。context 将绑定交给预设，节点按需要读取。默认 worldResources 以 type 原文作标题，依次输出可选分类说明和每项的「- ID：说明」，只有空组时省略整条消息。关闭该节点不影响其他节点读取目录。

### 叙事输出语言

应用设置保存 `locale: "zh-CN" | "en" | "ja"`，默认简体中文。context 通过 SettingsReader 在首次异步等待前捕获 locale，与本轮领域快照一起固定；本次渲染使用该值。运行过程中切换语言只影响下一次上下文准备。语言不写入会话、消息或世界状态，不翻译已有历史及摘要。

预设通过 `<%- system.language %>` 读取简体中文、English 或日本語。新标准叙事的 main 含语言要求。摘要提示词按保存的文本发送。

自然语言输出可以切换；协议标签、JSON 字段名、状态路径、约定状态取值保持原义。语言切换本身不产生状态更新，状态值仍依据事实与作者规则处理。

### 唯一上下文入口

调用方只使用 context/index.ts 的 prepareContext(dependencies, input) 和显式公开类型，不读取内部阶段。业务输入只有 sessionId；signal、可选 writePermit/onProgress 属于执行控制。入口不接收 kind、runId、userEntryId、previousTipEntryId 或 inputText，不判断调用来源，也不保存用户消息。准备结果包含最终模型请求、后续 parentEntryId、已提交摘要回执和准备失败信息；摘要草稿不会交给外层叙事保存。context 编排器经公开 Service 完成摘要持久化，外层负责主调用、run 事件及终态。

主叙事依次捕获数据、恢复历史、激活材料、渲染预设节点、判断预算并压缩、组装最终请求。渲染结果是按预设顺序迭代的 Map，每个节点持有自己的消息。compact 只移除 context 中完整的历史 Run，或用新摘要替换被覆盖的原文与旧摘要。固定节点、本轮输入和激活结果贯穿本次构建。

发送在受理事务中写入 `runs.context_config_json`。它记录有效预设与模型配置 ID、当轮策略及预设 token 配置、模型窗口与输出上限。模型目录解析失败的尝试可保留用户输入，模型上限记为 null。开局没有生成配置。

组装完成且通过预算和模型消息顺序校验后，在主模型调用前写入 `runs.context_checkpoint_json`，例如 `{"firstRunId":"r5","summaryEntryId":null}`。左界包含 r5；右侧自然延伸至下一次读取时已保存的消息。开局或尚未成功构建的 Run 没有 checkpoint。独立构建在助手尾裁空全部历史时，已发布记录中的空左界表示从该 Run 之后恢复。生成停止或供应商报错时，先前发布的记录仍然有效。

PreparedContext 以 ok 判别，成功返回 request 和独立的 diagnostics，失败返回 failure.code；两种结果都有 parentEntryId 和可选 summary:{entryId,metrics}。parentEntryId 表示捕获的实际 tip 或本次新保存摘要的 ID；空会话或尚未捕获成功时为 null。读取构建使用同一快照，发布前同步复核实际 tip 与 Run 归属，无许可的独立摘要构建另复核原文指纹；发生变化返回 TIP_CONFLICT，不写入过期摘要。request 包含 credentialRef，不包含 API key；素材目录与本轮模型输入使用同一捕获版本。本轮摘要与正文的凭据读取在 narrative 闭包内复用，不进入上下文返回值或数据库。

narrative/index.ts 先排入执行微任务，再同步调用 prepareContext；入口在首次 await 前捕获领域快照及应用语言，后续准备发生在 run.created 之后。内部进度 summary_started 在凭据就绪、摘要实际调用前发出，summary_saved 在成功保存后发出；外层映射到既有 run.summarizing/run.summarized。

### 自动裁剪与滚动摘要

按 entries.runId 划分完整轮次，首条开场 assistant 和只有用户的失败轮次均正常计数。优化阶段接收全部有效 entries。若最新普通消息为 user，则保护其整个 run（包括该 run 更早的条目），不允许滑窗裁剪或摘要覆盖；不依赖调用方提供“当前输入”。最新普通消息为 assistant 或会话为空时，不虚构待回复输入。交错 runId 不允许被拆开。

- sliding_window：从最旧完整 run 开始移除模型输入中的历史，选择符合软目标的最长连续后缀；达不到软目标则使用符合硬预算的最长候选。允许移除全部旧历史，不删除或改写数据库条目，不生成摘要，也不复用旧摘要替代原文。
- rolling_summary：复用有效旧摘要及未覆盖原文，保护最近 2 个历史 run，末尾受保护的用户 run 另计；选择更早的完整前缀，必要时与旧摘要合并生成一份摘要。摘要输入保留所选消息的完整正文，不携带 reasoning/tool_calls。每次构建最多一次摘要，不为单独重写旧摘要发起调用；无可压缩前缀且超限时报 summary_capacity_exceeded。
- 滑窗在渲染后先移出已恢复的摘要，再按剩余全量输入判定。切回滚动摘要时，从上一轮留下的原文继续；已经滑出的正文及废弃的摘要不会自动恢复。
- 摘要和正文共用本轮模型与凭据。摘要只接受正常 stop、非空正文且无工具请求的最终快照；允许最终快照修正之前增量。摘要失败/截断/中断不保存任何摘要记录及指标，不生成空 compaction。
- 估算达到硬上限即超限。真实摘要替换后按整份消息复算；仍超限时返回 summary_capacity_exceeded。成功产生的摘要与计量保留为收据，只有通过最终校验的构建才发布 checkpoint。

成功摘要追加到捕获的实际 tip 后，归属该 tip 的 run；普通发送时仍与 user/assistant 同 run：

```ts
{
  type: 'compaction', role: null, parentId: capturedTip.id, runId: capturedTip.runId,
  payload: { summary: '完整摘要正文' }, state: null,
  extData: { summary: { coveredThroughEntryId, sourceHash } },
  status: null
}
```

sourceHash 是本次新增覆盖段内普通消息的 id、seq、runId、role、content 规范化 JSON 的 SHA-256。合并旧摘要时记录 previousSummaryEntryId。摘要模型只接收有效旧摘要与新增覆盖的消息正文。主叙事直接恢复 checkpoint 上采用的摘要。

成功摘要与 runs.metrics_json.summaries[摘要 ID] 同事务提交。失败或取消的摘要调用没有持久回执。主请求写入 main，即使只保存了用户消息也可记录本次用量。

本轮受理先写 user，成功的摘要由准备阶段写入。待写的关键词快照在首次保存助手正文或首次成功读取资料时一并提交，排在该正文或该批按需资料之前。每批按需快照在工具完成时按请求顺序事务写入，随后停止或续调失败仍可回放已提交的条目。后续可独立在助手之后保存摘要。savedMessageIds 和舞台轮次查询只返回 message。

### 预算和生成参数


主叙事读取预设 maxContextTokens、maxOutputTokens。请求中的 maxOutputTokens 必须为正且不超过模型目录 maxTokens；本地输入预算为：

```text
B = min(preset.maxContextTokens, model.contextWindow - preset.maxOutputTokens - 1024)
T = floor(B * 60%)
```

输入预算非正返回 INVALID_MODEL_BUDGET。估算达到 B 时整理；T 是软目标，B 是硬上限。滑动窗口无法满足 B 返回 context_budget_exceeded；摘要输入超限、无可压缩前缀而超限或一次摘要后仍超限返回 summary_capacity_exceeded。可整理历史已耗尽且估算恰好等于 B 时同样返回容量错误。粗估与实际计费用量分开，不建立 usage 校准或请求指纹。供应商拒绝实际窗口超限时返回对应失败，不重试、不删历史。

maxOutputTokens 交给 pi 既有预算映射，供应商实际输出参数可能因 thinking/context 调整；这不是对供应商总输出参数的精确保证，上下文整理按上述输入预算执行。thinkingEnabled 开启且目录模型支持 reasoning 时请求 medium；关闭时沿用 pi 的默认映射，能否完全关闭取决于 SDK 对该模型的能力描述。

摘要输出上限 S=min(2048, model.maxTokens)，摘要输入上限 min(floor(model.contextWindow*75%), model.contextWindow-S-1024)。它是独立辅助调用预算，可以大于主叙事 maxContextTokens；超出时不发起调用、不分块重试。摘要关闭思考。

## 模型、预算与停止

首次调用为工具声明预留输入预算。每次续调按发给模型的助手内容、逐条资料消息和临时错误反馈估算新增输入，达到输入上限时以 `context_budget_exceeded` 结束，保留已提交的正文与资料。每次调用沿用本轮的输出上限。支持 reasoning 的模型通过 Pi 选择思考深度。

发送响应表示已受理。HTTP 或 SSE 断开后 Run 继续执行。停止接口只需要 Run ID。重连时先订阅，再取最近一页快照，用消息 ID 和正文偏移合并实时更新。SDK 定稿可替换先前正文。详见[会话事件](server-events.md)和[HTTP 契约](server-http.md)。

## Run 单行日志

叙事默认写入进程 stdout，每条观测一次输出，格式为 `[yyyy-MM-dd HH:mm:ss] [事件] [JSON对象]`。时间使用服务器本地时区；JSON 紧凑序列化，正文换行与 Unicode 行分隔符转义，长正文不截断。每条数据固定以 runId/sessionId 开头，同一 run 的摘要、主模型和结算可按 runId 筛选；不同会话可以正常交错，不等 run 结束后才批量输出。

```text
[2026-11-20 18:30:00] [run.created] [{"runId":"r-1","sessionId":"s-1","messages":[{"id":"u-1","role":"user","content":"购买食物\n询问店主"}]}]
```

正文模型只记录调用元数据，原生推理和工具调用参数留在当前 Pi 循环内，成功读取的资料正文写入 material 条目。

| 事件 | 数据 |
| --- | --- |
| `run.created` | 已保存的用户消息全文和标识、provider/model；受理后立即记录，先于同步停止请求 |
| `context.completed` | 最终请求的所有节点名称、启用/加入结果、来源及最终消息位置；角色和世界书名称、配置条件、实际关键词/排除词 结果及原因；压缩前与固定输入估算、移除 Run 数、窗口左界、恢复与采用的摘要 ID、最终估算及预算 |
| `context.failed` | 实际准备失败代码，不宣称构建完成 |
| `run.summarizing` / `run.summarized` | 摘要开始及真正保存后的回执 |
| `model.request` | `purpose:summary\|narrative`、实际 provider/model、`source:provider_payload`；仅摘要诊断带脱敏的请求体 `raw` |
| `model.response` | 相同调用归属；仅摘要诊断带脱敏的 `raw`；`sdk_message` 为归一化前的最终 SDK 消息，`sdk_error` 为 SDK 错误消息，`adapter_error` 表示取消、抛错或缺失终态 |
| `run.settlement_failed` | 记录最终事务失败，随后尝试保存停止原因 |
| `run.stop_requested` | 用户取消或关机的停止请求，与最终停止结果分开 |
| `run.usage` | 结算用量事件的全部字段，保留零和未知 null 语义 |
| `run.completed` / `run.stopped` | 完整终态，包括实际 savedMessageIds、tipEntryId 和适用的 stop_reason |

上下文日志只记录一次激活与最终消息的诊断，不输出 prompt、历史、角色/世界书正文或完整状态快照，沿用同一份关键词匹配结果。不打印 `run.delta` 或供应商 delta，也不把 delta 列表拼成“原始响应”；流式接口的完整 SDK 消息与 HTTP 原始响应字节通过 source 明确区分。

日志属于独立观测通道，不新增 SSE 事件、数据库字段、日志 HTTP 或文件生命周期。context 只返回诊断数据，仍不依赖叙事、EventHub 或日志实现。Pi 的原始数据只进入可选诊断钩子，不进入业务 ModelEvent、公开消息或 entry。

API Key、鉴权 header、明确凭据字段及模型错误中的已知密钥值先脱敏；普通业务 secret/token 字段保留。诊断副本不会改写模型请求、SDK 终态；序列化、写入和异步观察者失败均独立兜底，不改变运行终态或结算。

## 会话上下文激活

主叙事的 prepareContext 成功回执携带压缩前一次激活的 activation。lorebook 为通过加载条件并已排序的条目 ID，characters 为通过同次加载判定的角色 ID（含命中的玩家角色）。两个数组分别先列常驻，再列本轮命中的动态条目。组内按 load.order 升序排列，省略按 0，同值沿用卡内顺序。查询接口与激活面板沿用保存的 ID 顺序。动态资料追加到模型上下文时，角色和世界书仍按共享的 order 排列。成功按需读取的条目按首次读取顺序追加到对应数组。目录曝光、不可读 ID、空白渲染结果均不计入。重复引用同一记录只计一次。采集复用选择结果，保留常驻和当轮命中的全部 ID，包括已在窗口中去重、或因正文为空跳过的条目。

叙事在同一结算事务中覆盖 sessions.context_activation_json。SQL NULL 表示尚无记录；本轮零命中时两个数组均为空。准备成功后凭据失败、模型失败或取消，只要主结算提交就保存该次结果。准备失败、主事务回滚、失败补偿、开局保留原记录。每次写入后由叙事在释放许可后通知平台。

插件管理和舞台组件独立于主叙事。[服务端插件](server-plugins.md)
