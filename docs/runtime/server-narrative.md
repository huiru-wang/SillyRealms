# Server 叙事执行

## 能力与目录边界

Server 在现有会话上提供按预设整理上下文、可选一次摘要调用、一次正文调用、正文/公开 reasoning/工具请求增量和显式停止。用户受理时先保存；助手完整或部分公开内容在正常结束、失败或停止时独立结算。用户、成功摘要及助手各自保存，不使用跨模型调用的整体事务。SSE 只使用 Server 自有契约，外部仅发布一次 run 总 usage，异常终态仅使用 stop_reason。

现有 Web 运行页的实现见 [运行接入](web-runtime.md)。前端直接消费 Run 查询与原生会话事件。Server 直接发送模型正文增量，定稿快照替换流式内容并用于持久化。执行状态保存在 runs，独占启动时收尾遗留活动轮。SSE 传递实时输出。

会话创建由独立 create-session 用例完成开局选择、{{user.name}} 替换、session/run 初始状态和首条 assistant 消息的一次事务保存，只发 session.created。首条消息是普通 run 分组的一部分，不分类；其正文参与后续历史，新轮受理时复制开场轮的状态。开局不调用模型。

主叙事读取本轮状态并生成故事正文。显式状态更新由状态 API 执行，重新生成从前一轮继承状态。[状态接口](server-http.md#状态接口)

| 位置 | 职责 |
| --- | --- |
| `src/infrastructure/cache/index.ts` | 全应用共享内存写锁、持有者校验与解锁 |
| `src/domains/narrative/index.ts` | 普通提交/重新生成准入、运行锁和执行身份、查询、停止与关闭 |
| `src/domains/narrative/start.ts` | 用户就绪后的公共生命周期、唯一上下文入口、通知与释放锁 |
| `src/domains/narrative/regenerate.ts` | 最新目标校验、删除及清除终态事务、提交后删除与状态回执 |
| `src/domains/narrative/execute.ts` | 调用正文执行器、发布增量与最终快照、保存助手及提交终态 |
| `src/domains/context/index.ts` | prepareContext 唯一公开入口及显式公开类型 |
| `src/domains/context/stages/capture/` | 首次异步等待前通过公开 Service 冻结 session 当前消息、当前轮次状态及配置 |
| `src/domains/context/prepare.ts` | 会话上下文阶段编排、成功摘要保存、准备结果与已提交回执 |
| `src/domains/context/stages/render/` | 一次 EJS 渲染，输出含原生 context 节点的有序 Map |
| `src/domains/context/stages/history/`、`activation/` | 恢复前轮采用的历史，投影本轮输入，执行一次角色和世界书激活 |
| `src/domains/context/stages/compact/` | 预算判定、Run 边界选择、可选一次摘要及消息级替换 |
| `src/domains/context/stages/assemble/` | 按节点顺序组装最终消息、复算整份输入、生成下标和用量诊断 |
| `src/domains/agent/index.ts` | 正文执行契约和 Agent 工厂，汇总回合输出、请求计量及停止原因 |
| `src/domains/agent/pi/run.ts` | 调用 Pi Agent Core，选择工具集和回合结束条件，将 Pi 事件映射为正文输出 |
| `src/infrastructure/model/client.ts`、`collect.ts` | SDK 无关模型契约、collectModel/raceAbort、快照复制和调用指标；不依赖业务或事件传输 |
| `src/infrastructure/model/adapters/pi/` | 解析模型、绑定单次供应商请求，转换请求参数及公开结果 |
| `src/infrastructure/database/`、`events/` | 数据库连接/同步事务及 EventHub/SSE 传输 |
| `src/domains/sessions/` | entries、线性历史、计量、激活记录与轮次结算 |
| `src/domains/state/` | 状态读取、继承、字段候选 |
| `src/domains/state/operations/update.ts` | 按目标查询有效字段，经属主 Service 逐项更新并发布已提交的有效变化 |
| `src/domains/models/operations/test-model.ts` | 已保存模型配置的一次短文本连通性检测 |

业务域通过 `index.ts` 显式公开能力；叙事用例不读取 Repository、存储行或 SQL，不接收数据库连接；装配注入同步 TransactionRunner，事务分别覆盖受理、上下文发布和最终结算，不包含模型/网络等待。用例、路由和编译器依赖自有 ModelClient/ModelInfo/ModelMessage，不接触 SDK Model、StopReason 或具体 PiClient；只在装配入口选择 PiClient 实现。pi 不依赖业务模块、会话、entry、EventHub 或 HTTP。装配方为叙事与 SSE 注入同一个 EventHub。context 生产代码不依赖 narrative、其他 usecase 或事件传输，只通过进度通知交由外层映射 run 事件；外部代码和类型只能从 context/index.ts 导入。

主叙事与滚动摘要请求均携带本轮接受时捕获的 modelParameters，包含可选温度、Top P、频率惩罚、存在惩罚，以及 thinkingEnabled 和可选 thinkingLevel。标准深度为 minimal、low、medium、high、xhigh、max；开启思考且未指定深度时沿用 SR 的默认行为，传 medium 给 Pi，由对应路由处理。叙事与滚动摘要共用 Pi 请求适配入口。对于显式档位，适配器直接用 Pi 的 clampThinkingLevel 解析原始选择：优先保留该档，其次向上选择第一个可用档位，没有更高档时向下选择。关闭思考或模型不支持思考时省略 SDK reasoning 选项。对开启思考后的显式档位调整，诊断 reasoning_adjusted 记录请求档位 requested、解析档位 effective 及原因 reason。

### 正文执行器

源码 Server 在受理发送或重生成时按会话 ID 选择本次正文执行器。可用已有会话的精确 ID 启动试用：

```sh
SERVER_NARRATIVE_AGENT_SESSION_ID='<会话 ID>' pnpm dev
```

从该会话的 Web 舞台发送或重生成一次，查看 Server 对应的 `run.created` 日志。命中的会话记录 `"bodyExecutor":"pi-agent"`，未配置或未命中的会话记录 `"bodyExecutor":"model"`。移除环境变量并重启源码 Server 即恢复默认选路。Agent 请求失败按原始停止原因结算，同一次尝试不会切换执行器重新请求。

`domains/narrative` 捕获本轮有效的预设与模型配置，调用 `domains/context` 准备完整有序消息，然后将消息交给选定的正文执行器。世界书、角色材料及位于 context 标记之后的预设节点均保留原位置。滚动摘要单独调用模型。默认正文执行器使用 `ModelClient.stream`。试用执行器在每次发送和重生成时启动独立的 `runAgentLoop`，只在打开供应商请求时计量。两条路径共用 Pi 模型目录、采样选项与结果转换。[会话选路](../../apps/server/src/domains/narrative/index.ts) · [Pi 循环](../../apps/server/src/domains/agent/pi/run.ts) · [单次模型请求绑定](../../apps/server/src/infrastructure/model/adapters/pi/binding.ts)

本期工具集为空，循环在第一个回合结束。收到意外工具请求时，以 `tool_execution_unsupported` 结算。停止时保留已收到的公开正文。SR 的叙事流程持有写许可、发布会话事件，并将消息、请求计量和终态写入原有 Run。重生成从 SR 恢复上下文，为本次尝试创建新的循环。

### 采样参数发送规则

PiClient 按目录中的精确服务商、接口、端点、模型与思考模式决定用户覆盖。每一项单独校验，超出该路由范围、模式固定或能力未知时忽略该项，并通过开发日志的 sampling_omitted 记录原因。没有设置的键保留 SDK 和模型默认行为；不探测、不重试、不改写预设。实际 SDK payload 继续由只读诊断记录。

| 当前已验证的路由 | 可发送的用户覆盖 |
|---|---|
| OpenRouter 的 openai/gpt-4o-mini，Chat Completions | 四项均支持，包含显式 0。[路由端点能力](https://openrouter.ai/api/v1/models/openai/gpt-4o-mini/endpoints) |
| DeepSeek 官方 V4 Pro | 非思考模式可调温度及 (0,1] 的 Top P。思考时四项覆盖均省略。[参数说明](https://api-docs.deepseek.com/api/create-chat-completion/) |
| DeepSeek 官方 Flash | 非思考模式可调温度；思考模式可调 [0.95,1] 的 Top P。[模式说明](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/) |
| OpenAI 官方 Responses，API Key | 目录内 GPT-4o、4o mini、4.1、4.1 mini、4.1 nano 支持温度和 Top P；GPT-5.2／5.4 仅在有效 effort 为 none 时使用这两项。[模型参数兼容性](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-5.4) |
| Google 原生 Gemini 2.5 Flash、Flash-Lite、Pro | 当前 Pi 原生调用通道传递具名温度。 |
| Anthropic 原生 Haiku／Sonnet／Opus 4.5、Sonnet／Opus 4.6 | 固定 SDK 使用的旧版协议在关闭思考时可传 [0,1] 的温度。已登记的快照 ID 见适配器。 |

pi-ai 1.5.0 的 OpenAI 兼容适配器在模型及思考档位默认值之后合并请求的 samplingParams。原生适配器按已实现的具名选项传递。升级 SDK、改变 API 版本或路由端点时，需复核映射和最终请求体。

## 提交与结束

1. HTTP 检查来源、真实会话和可选访问权限。用例检查输入非空白、expectedTipEntryId、同会话并发和停机状态；拒绝的请求不追加消息。
2. 首次 await 前占用当前会话，生成 runId、userEntryId、assistantEntryId。running Run 与 complete 用户消息同时写入，追加到请求指定的前驱；写入失败则不受理、不调用模型。
3. 用户保存后仅传 sessionId 及执行控制参数调用 prepareContext；其同步部分在首次异步等待前捕获 session 当前领域快照。Context 自行识别末尾用户消息并映射 user.input，状态读取本轮受理时从直接前驱复制的快照。上下文准备失败作为本轮执行错误处理，已经保存的用户消息保留。
4. 返回 202 及受理标识、已保存的 userMessage，发布携带同一用户消息的 run.created；客户端可按 HTTP 响应立即展示，SSE 按消息 ID 确认或补偿。后续上下文准备包括激活、渲染、预算判断、可选一次摘要和最终消息顺序检查。context 编排器独立保存成功摘要并回传准备结果、后续父节点和摘要回执；外层取得可用请求后调用正文模型。摘要进度必须在 run.created 后，保存成功后才发布 run.summarized。尚未取得模型配置时 provider/model 为 null。
5. 模型 content、公开 reasoning 和工具参数独立累积并发布 run.delta。最终快照替换增量结果。
6. 模型结束、错误或停止时保存完整或部分公开助手消息。完全没有公开内容时仅保留此前提交的消息。
7. 同一结算事务保存助手、激活记录、主请求计量和 Run 终态。释放锁后发布激活、用量和终态。

同会话同时只允许一轮，冲突返回 RUN_ALREADY_ACTIVE/409，不排队；不同会话独立执行。app/services.ts 装配的 RuntimeCache 在全应用共享，用户保存前加锁，覆盖摘要、正文和结算；失败/取消/关闭均释放。会话编辑、删除、手工追加、正文/扩展/计量/结束结果写入返回 SESSION_WRITE_LOCKED/409；session/run 状态写入及该世界任意 run 活跃时的 global 状态写入返回 STATE_WRITE_LOCKED/409，空更新批次和同值也不例外。内部本轮持有者令牌只授权消息、摘要和结束结果落库，不向外部事件订阅者传播。结算完成、通知之前解锁，finally 按对象身份幂等释放，避免覆盖新 run。active Map 仅保留停止/查询所需的执行句柄；读取、SSE、stop 不受写锁影响。不提供多进程锁或可恢复任务存储。

run.completed 要求模型正常 done、finishReason=stop、无工具请求、正文非空且助手写入成功。叙事正文请求因 length 截断时按 output_limit_reached 结束，舞台提示调高当前预设的「最大输出长度」。deferred 或缺少终态仍按 output_incomplete 结束；工具请求按 tool_execution_unsupported 结束；只有 reasoning 的正常结果仍保留但不视为完整正文回答。SDK 最终结果可以修正增量，明确的 snapshot 使用替换语义。模型消息 finish 与 run 持久化成功分开：生成正常而保存失败，最终仍为 run.stopped。

请求通过输入、权限、会话、tip 校验并完成用户保存后，上下文、模型配置、凭据或供应商失败均不删除用户。外部追加使 tip 改变时，助手写入返回 TIP_CONFLICT，不覆盖新消息；会话被删除后也不会重新创建它。

## 消息与计量

SQLite v35 使用 runs 和 entries。每次发送先预留 assistantEntryId。Run 保存执行状态、终止原因、分页键、时间和请求指标。Run 保存完整轮次状态。entry 维护轮次归属、父链和正文。用户与开场消息完整性为 complete，助手可为 complete 或 partial，摘要的 status 为 null。

开场 Run 直接完成。正常发送先写用户，准备阶段按需写摘要；结算追加新增资料和助手回复。助手可以只有公开思考或工具片段。中断且没有公开内容时，预留的助手 ID 仍属于本次执行，详情只显示用户。

`runs.metrics_json` 形如 `{main,summaries:{[compactionEntryId]:requestMetrics}}`。实际发起但缺 token 的请求保存 usage:null。每次公开统计同时返回已知 token 合计、记录数和未知用量请求数。再生替换 main，保留已提交的 summaries。缓存读写属于输入分项。

## 上下文构建

世界、玩家身份和预设来自会话的 worldId、userCharacterId 和 runtimeConfig.narrativePresetId。每次提交或重新生成优先取会话的 apiModelConfigId，空值取当前叙事预设绑定。本轮摘要、主请求与计量使用当轮捕获的模型配置；输出语言另取应用设置 locale。快照在凭据或模型异步等待前完成，本轮不受后续配置、语言或消息内容编辑影响。

只接受合法的 user/assistant 历史消息，payload.message 的角色须与 entry.role 一致，content 为文本、timestamp 为有效非负数。兼容原来的纯正文 payload；reasoning/tool_calls 不进入正文投影、材料关键词扫描或模型提示词。历史恢复读取前驱链上最近已发布的 checkpoint 和其中明确引用的摘要，按原始顺序补齐之后的实际消息。没有 Run 或 Run 快照为空时，run 视图为空；叙事提交不重复初始化 opening，新会话已由创建用例保存首条消息及状态。

每次准备只扫描窗口末两条真实 user/assistant 的公开正文，包含待回应输入。关键词按字面区分大小写，支持 any、all 和排除词。常驻项进入角色与世界书预设变量。角色与世界书 ID 在卡内共同唯一，新增动态项按共享 order 升序排列，默认 0。同值时世界书先于角色，同类保留声明顺序。空白正文跳过。

宿主在不可编辑的 context 节点依次输出采用的 system 摘要、按 seq 排列的对白和已存资料、当前输入、本轮新增资料。资料独立作为 user 消息，首行标明世界书标题或角色名。按保留窗口内的 material_id 去重；裁掉已有资料所属 Run 时，对本轮仍命中的资料重新加载并计入预算。

叙事每次构建把已启用 prompt 交给同一 EJS 渲染器。每次渲染在工作线程中的独立 QuickJS 环境运行；顶层声明按执行顺序共享，每个节点独立收集输出。选中角色、条目的 prompt 在首次读取时用独立环境执行，只能访问身份及三域只读快照，每条在候选内缓存一次。模板同步执行，每次候选共用 1.5 秒执行时限，工作线程有 5 秒终止时限；每个 JS 环境限制为 48 MiB 堆与 512 KiB 栈，候选累计模板输出最多 4 MiB。并发最多占用四个工作线程。失败返回可用的节点或材料位置并结束准备。历史、输入和插值结果按文本处理。预算按最终消息估算。

系统和自定义提示词按 config.nodes 的顺序渲染，每个节点按指定角色独立生成消息。空提示词不产生消息，模板编译失败返回错误。

标准预设以 context 结尾。自定义节点可放在 context 前后；需要向模型提供状态时，作者通过 EJS 显式输出所需记录。三域记录按卡内顺序构建，缺失快照值时省略 value。

资料和真实对白有独立类型。新资料以 entries.type=material 保存，role 为 lorebook 或 character，material_id 为卡内 ID，payload.text 为发给模型的标签和正文快照。历史回放读取快照。角色和世界书的动态正文可读取用户身份及三域状态。

### 资源目录

世界模块从已捕获的目录生成主叙事变量 `resources`，每组包含 type、可选 prompt 和 items，每项包含 id、prompt。context 将绑定交给预设，节点按需要读取。默认 worldResources 以 type 原文作标题，依次输出可选分类说明和每项的「- ID：说明」，只有空组时省略整条消息。关闭该节点不影响其他节点读取目录。

### 叙事输出语言

应用设置保存 `locale: "zh-CN" | "en" | "ja"`，默认简体中文。context 通过 SettingsReader 在首次异步等待前捕获 locale，与本轮领域快照一起固定；本次渲染使用该值。运行过程中切换语言只影响下一次上下文准备，发送和重新生成共用此行为。语言不写入会话、消息或世界状态，不翻译已有历史及摘要。

预设通过 `<%- system.language %>` 读取简体中文、English 或日本語。新标准叙事的 main 含语言要求。摘要提示词按保存的文本发送。

自然语言输出可以切换；协议标签、JSON 字段名、状态路径、约定状态取值保持原义。语言切换本身不产生状态更新，状态值仍依据事实与作者规则处理。

### 唯一上下文入口

调用方只使用 context/index.ts 的 prepareContext(dependencies, input) 和显式公开类型，不读取内部阶段。业务输入只有 sessionId；signal、可选 writePermit/onProgress 属于执行控制。入口不接收 kind、runId、userEntryId、previousTipEntryId 或 inputText，不判断调用来源，也不保存用户消息。准备结果包含最终模型请求、后续 parentEntryId、已提交摘要回执和准备失败信息；摘要草稿不会交给外层叙事保存。context 编排器经公开 Service 完成摘要持久化，外层负责主调用、run 事件及终态。

主叙事依次捕获数据、恢复历史、激活材料、渲染预设节点、判断预算并压缩、组装最终请求。渲染结果是按预设顺序迭代的 Map，每个节点持有自己的消息。compact 只移除 context 中完整的历史 Run，或用新摘要替换被覆盖的原文与旧摘要。固定节点、本轮输入和激活结果贯穿本次构建。

普通发送与重新生成在受理事务中写入 `runs.context_config_json`。它记录有效预设与模型配置 ID、当轮策略及预设 token 配置、模型窗口与输出上限。模型目录解析失败的尝试可保留用户输入，模型上限记为 null。开局没有生成配置。

组装完成且通过预算和模型消息顺序校验后，在主模型调用前写入 `runs.context_checkpoint_json`，例如 `{"firstRunId":"r5","summaryEntryId":null}`。左界包含 r5；右侧自然延伸至下一次读取时已保存的消息。开局或尚未成功构建的 Run 没有 checkpoint。独立构建在助手尾裁空全部历史时，已发布记录中的空左界表示从该 Run 之后恢复。生成停止或供应商报错时，先前发布的记录仍然有效。重新生成清除本轮旧记录，使用当前配置和前驱窗口。历史删除的粒度是尾部连续的完整 Run，存留轮次的 checkpoint 无需回写。

PreparedContext 以 ok 判别，成功返回 request 和独立的 diagnostics，失败返回 failure.code；两种结果都有 parentEntryId 和可选 summary:{entryId,metrics}。parentEntryId 表示捕获的实际 tip 或本次新保存摘要的 ID；空会话或尚未捕获成功时为 null。读取构建使用同一快照，发布前同步复核实际 tip 与尝试身份，无许可的独立摘要构建另复核原文指纹；发生变化返回 TIP_CONFLICT，不写入过期摘要。request 包含 credentialRef，不包含 API key；素材目录与本轮模型输入使用同一捕获版本。本轮摘要与正文的凭据读取在 narrative 闭包内复用，不进入上下文返回值或数据库。

narrative/index.ts 先排入执行微任务，再同步调用 prepareContext；入口在首次 await 前捕获领域快照及应用语言，后续准备发生在 run.created 之后。内部进度 summary_started 在凭据就绪、摘要实际调用前发出，summary_saved 在成功保存后发出；外层映射到既有 run.summarizing/run.summarized。

### 自动裁剪与滚动摘要

按 entries.runId 划分完整轮次，首条开场 assistant 和只有用户的失败轮次均正常计数。优化阶段接收全部有效 entries。若最新普通消息为 user，则保护其整个 run（包括该 run 更早的条目），不允许滑窗裁剪或摘要覆盖；不依赖调用方提供“当前输入”。最新普通消息为 assistant 或会话为空时，不虚构待回复输入。仅有 reasoning/tool_calls 的记录不成为模型正文，但仍参与完整轮次边界；交错 runId 不允许被拆开。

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

本轮受理先写 user，成功的摘要由准备阶段写入。结算在同一事务内依次写入本轮新增 material 和可见助手回复（含部分正文）。没有可见正文时跳过资料写入。后续可独立在助手之后保存摘要。savedMessageIds 和舞台轮次查询只返回 message。

### 预算和生成参数


主叙事读取预设 maxContextTokens、maxOutputTokens 及 modelParameters。请求中的 maxOutputTokens 必须为正且不超过模型目录 maxTokens；本地输入预算为：

```text
B = min(preset.maxContextTokens, model.contextWindow - preset.maxOutputTokens - 1024)
T = floor(B * 60%)
```

输入预算非正返回 INVALID_MODEL_BUDGET。估算达到 B 时整理；T 是软目标，B 是硬上限。滑动窗口无法满足 B 返回 context_budget_exceeded；摘要输入超限、无可压缩前缀而超限或一次摘要后仍超限返回 summary_capacity_exceeded。可整理历史已耗尽且估算恰好等于 B 时同样返回容量错误。粗估与实际计费用量分开，不建立 usage 校准或请求指纹。供应商拒绝实际窗口超限时返回对应失败，不重试、不删历史。

maxOutputTokens 交给 pi 既有预算映射，供应商实际输出参数可能因 thinking/context 调整；这不是对供应商总输出参数的精确保证，上下文整理按上述输入预算执行。thinkingEnabled 开启且目录模型支持 reasoning 时请求 medium；关闭时沿用 pi 的默认映射，能否完全关闭取决于 SDK 对该模型的能力描述。

摘要输出上限 S=min(2048, model.maxTokens)，摘要输入上限 min(floor(model.contextWindow*75%), model.contextWindow-S-1024)。它是独立辅助调用预算，可以大于主叙事 maxContextTokens；超出时不发起调用、不分块重试。采样与思考配置沿用本轮预设。

## 叙事正文与结算

模型返回的正文直接进入可见消息。正文中的标签作为普通文本保存。消息、主调用计量和终态原子提交。助手保存失败时回滚结算并尝试记录停止，先前已提交的用户消息和摘要保留。

## 模型与连通性

PiClient 实现项目自有 ModelClient，固定使用 `@earendil-works/pi-ai@1.5.0`。pi-ai 导入位于 `infrastructure/model/adapters/pi/`。组合根为 Agent 的 Pi 驱动绑定原生模型和单次流调用。模型目录的 resolve 对外返回自有 ModelInfo，调用时在适配器内按 providerId/modelId 精确解析。未知模型失败；显式传入凭据与 AbortSignal，maxRetries=0，不传 tools。

适配器将 SDK text/thinking/toolcall 事件转换为自有 delta。contentIndex 映射为消息内工具序号；工具 ID/名称允许晚到，最终参数由 SDK 权威结果转换为字符串，不能把 partial 参数对象反复 stringify 后追加。done/error 返回独立公开快照；SDK partial 是可变对象，不直接跨边界暴露。公开 reasoning 不包含内部签名或 redacted 数据；工具执行循环与 SDK 私有回放数据的持久化不在本期。

编译结果含中途 system 消息时，仅在适配明确支持保持其位置时调用。不会把中途 system 全部前移以适配模型。兼容性取 pi openai-completions 的 supportsMidConvoSystemMessages，并仅保留已验证 DeepSeek V4.1 Flash 官方端点的窄特例。

目录按 provider 分组提供模型及 SDK 能力元数据（包含有效思考档位和预期缓存保留秒数），字段见 HTTP 契约；目录展示不改变叙事请求参数。目录的 supportsMidConversationSystemMessages 标记表示能处理包含中途 system 节点的叙事编排；标记为 false 的模型仍可能支持没有这种节点的具体请求。检测接口只发短文本，因此检测成功不等于任意预设顺序都可执行。

连通性检测使用已保存配置，单次请求的 maxTokens 传入 min(64, model.maxTokens)，整体等待上限 30 秒。仅返回 connected、providerId、modelId、durationMs 和标准 usage；不创建 entry/run、不回显模型回复或供应商错误文本，也不更新模型配置。具体路径见 [HTTP 契约](server-http.md)。

## 停止、连接与关闭

POST 或 SSE 断开不取消叙事；只有显式 stop 或服务正常关闭触发本地取消。停止不等待供应商一定遵守 AbortSignal：本地消费者及时结束，忽略迟到结果，保存已收到的公开内容，发布一次总 usage 和终态。

服务正常关闭先停止受理，取消当前运行，等待本地结束保存和终态发布，然后关闭 SSE、HTTP 与数据库。强制结束进程时，已保存用户仍在；尚未进入结束保存步骤的内存公开内容可能丢失。不逐分片刷盘，不保留重启恢复记录。

实时事件只有 event/data，没有事件 id、确认或回放。断线或重启后通过 narrative/runs 查询已保存内容，不能从 202 或预分配助手 ID 推断生成完成。终态及字段定义见 [会话事件](server-events.md)。

## 轮次查询与结束记录

客户端从 /sessions/:id/narrative/runs 读取最近一页，通过 nextCursor 翻页，通过 /runs/:runId 精确回读。页返回当前 activeRunId 和实际 tipEntryId。Run 持有 status、stopReason 和 assistantEntryId，公开历史仅包含已保存消息。详见 [HTTP 契约](server-http.md#叙事查询与用量)。

启动必须独占数据根。监听前将遗留 running 收尾为 stopped/server_shutdown，将 stopping 收尾为 stopped/cancelled。重复启动保留已有终态。重启期间没有流式重放和模型重试。

## Run 单行日志

叙事默认写入进程 stdout，每条观测一次输出，格式为 `[yyyy-MM-dd HH:mm:ss] [事件] [JSON对象]`。时间使用服务器本地时区；JSON 紧凑序列化，正文换行与 Unicode 行分隔符转义，长正文不截断。每条数据固定以 runId/sessionId 开头，同一 run 的摘要、主模型和结算可按 runId 筛选；不同会话可以正常交错，不等 run 结束后才批量输出。

```text
[2026-11-20 18:30:00] [run.created] [{"runId":"r-1","sessionId":"s-1","messages":[{"id":"u-1","role":"user","content":"购买食物\n询问店主"}]}]
```

示例只展示格式及部分字段；实际日志保留对应事件或处理结果的完整字段。

| 事件 | 数据 |
| --- | --- |
| `run.created` | 已保存的用户消息全文和标识、provider/model；受理后立即记录，先于同步停止请求 |
| `context.completed` | 最终请求的所有节点名称、启用/加入结果、来源及最终消息位置；角色和世界书名称、配置条件、实际关键词/排除词 结果及原因；压缩前与固定输入估算、移除 Run 数、窗口左界、恢复与采用的摘要 ID、最终估算及预算 |
| `context.failed` | 实际准备失败代码、当前父 entry 和已保存摘要 ID，不宣称构建完成 |
| `run.summarizing` / `run.summarized` | 摘要开始及真正保存后的回执 |
| `model.request` | `purpose:summary\|narrative`、实际 provider/model、`source:provider_payload` 与 SDK 发送前钩子取得的真实请求体 `raw` |
| `model.response` | 相同调用归属及完整 `raw`；`sdk_message` 为归一化前的最终 SDK 消息，`sdk_error` 为 SDK 错误消息，`adapter_error` 表示取消、抛错或缺失终态 |
| `message.persist_failed` | 助手保存失败原因及 `persisted:false`；先前 prepared 结果不构成已提交声明 |
| `run.stop_requested` | 用户取消或关机的停止请求，与最终停止结果分开 |
| `run.usage` | 结算用量事件的全部字段，保留零和未知 null 语义 |
| `run.completed` / `run.stopped` | 完整终态，包括实际 savedMessageIds、tipEntryId 和适用的 stop_reason |

上下文日志只记录一次激活与最终消息的诊断，不输出 prompt、历史、角色/世界书正文或完整状态快照，沿用同一份关键词匹配结果。`model.request` 则按要求保留真实请求正文，不再另写重复的 `model.input`。不打印 `run.delta` 或供应商 delta，也不把 delta 列表拼成“原始响应”；流式接口的完整 SDK 消息与 HTTP 原始响应字节通过 source 明确区分。

日志属于独立观测通道，不新增 SSE 事件、数据库字段、日志 HTTP 或文件生命周期。context 只返回诊断数据，仍不依赖叙事、EventHub 或日志实现。Pi 的原始数据只进入可选诊断钩子，不进入业务 ModelEvent、公开消息或 entry。

API Key、鉴权 header、明确凭据字段及模型错误中的已知密钥值先脱敏；普通业务 secret/token 字段保留。诊断副本不会改写模型请求、SDK 终态；序列化、写入和异步观察者失败均独立兜底，不改变运行终态或结算。

## 最新 AI 回复重新生成

玩家点击后，服务端按会话内最大的 page_key 选择 Run，并在写许可与重置事务内复核。另一窗口已完成新一轮时，重跑新一轮。空会话、作者开场及仍在执行的轮次均不能重跑。普通轮即使没有产出，也保留原 runId、分页位置、创建时间和 user prompt，重新捕获配置并走常规上下文构建、压缩、生成与结算。

事务删除本轮资料、旧助手输出，以及首条输出之后的本轮摘要和对应计量。首条输出前提交的摘要继续参与正常上下文复用。事务修复父链与 tip，从该轮直接前驱复制完整状态快照，重置主请求计量，为新执行预约 assistantEntryId。受理失败整体回滚。受理后执行失败则按本次实际输出结算。删除通知和实际状态变化先于 run.created，停止和结算按当前执行身份校验。

## 会话上下文激活

主叙事的 prepareContext 成功回执携带压缩前一次激活的 activation。lorebook 为通过加载条件并已排序的条目 ID，characters 为通过同次加载判定的角色 ID（含命中的玩家角色）。两个数组分别先列常驻，再列本轮命中的动态条目。组内按世界书的 load.order 或角色的 order 升序排列，省略按 0，同值沿用卡内顺序。查询接口与激活面板沿用保存的 ID 顺序。动态资料追加到模型上下文时，角色和世界书仍按共享的 order 排列。重复引用同一记录只计一次。采集复用选择结果，保留常驻和当轮命中的全部 ID，包括已在窗口中去重、或因正文为空跳过的条目。

叙事在同一结算事务中覆盖 sessions.context_activation_json。SQL NULL 表示尚无记录；本轮零命中时两个数组均为空。准备成功后凭据失败、模型失败或取消，只要主结算提交就保存该次结果。准备失败、主事务回滚、失败补偿、开局保留原记录。重生成按新执行结果覆盖。每次写入后由叙事在释放许可后通知平台。

插件管理和舞台组件独立于主叙事。[服务端插件](server-plugins.md)
