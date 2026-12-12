# 原生 Pi 叙事 Agent 首版

> 范围更新：语音合成已从产品移除。下文涉及该能力的历史设计不再实施。

用户在会话输入框选好模型，发一句话，舞台就开始显示 Agent 的回复。Agent 可以直接回答，也可以查阅世界资料后接着回答。用户的下一条输入接续已经保存的对话。首版以这段体验作为交付标准。

## 从输入到舞台

1. **发送。** 复用现有输入框与会话选模。服务端读取会话已保存的 apiModelConfigId，绑定本次模型、已有对话、预设与世界材料，保存玩家消息。一次发送对应一个活动 Run。
2. **执行。** 由 domains/narrative/agent 启动 Pi 原生循环，使用 pi-ai 的模型和 Provider。模型自然结束即完成；有工具调用就由 Pi 执行，将结果交回模型继续。首个工具是按当前世界读取允许检索的材料。额外文本模型在 Pi Provider 层接入；TTS、生图归现有 capability 边界。
3. **展示。** 复用会话 SSE。公开助手文本出现时建立消息，后续增量追加到同一 messageId；下一条助手消息独立展示。一条消息结束后，Run 仍可继续调用工具或生成下一条消息。工具执行期间显示简短状态。原生推理和内部工具数据留在服务端。
4. **结束。** 消息随输出落库。Run 结束时单独记录结果和用量，刷新和下一次发送都能读到已提交的对话。用户点击停止时，只按 runId 取消整个循环，保留已经显示的有效输出。模型失败则结束等待，在前端显示原因。

例如玩家问“日志最后是谁签的名？”模型可以直接回答。它也可以先说“她翻到了最后一页”，读取航海日志条目，再说“落款是林船长”。两段话是同一 Run 里的两条助手消息；前端要能在它们到达时分别显示。

## 实施边界

- narrative 管发送、历史、停止和事件。其下的 agent/ 管一次 Pi 循环、工具和原生消息投影。context 提供编译好的叙事上下文；初版复用可用的材料渲染与窗口处理，避免把独立的压缩策略改版绑到首次接通。
- 首版命令只有发送和停止。移除现有重新生成的服务端与输入框入口。普通对话允许玩家连续发送多轮，每轮由 Pi 自行决定是否调用工具以及何时结束。

## SQLite v37 表结构

以当前 v36 最终结构为基线。首版直接在空数据根初始化 v37，打开旧版本时明确提示使用新的数据根。既有文件由用户保留。以下是计划实施的完整叙事存储差异。

| 表 | 字段变更 | 约束与用途 |
| --- | --- | --- |
| `sessions` | 保留全部列。`runtime_config` 存会话选模和预设，`model_ref`、`narrative_preset_ref` 继续从中生成。`tip_entry_id` 指向最后追加的条目。 | `tip_entry_id` 可指向消息、材料或摘要，只用于追加校验和捕获上下文边界。 |
| `runs` | 删除 `assistant_entry_id TEXT NOT NULL UNIQUE` 及其唯一约束。将 `runs.page_key` 改名为 `runs.seq`，沿用 `INTEGER PRIMARY KEY AUTOINCREMENT`。保留 `id, session_id, status, stop_reason, state, context_config_json, context_checkpoint_json, metrics_json, created_at, finished_at`。 | 给 `session_id` 增加引用 `sessions(id) ON DELETE CASCADE` 的外键。会话分页索引改用 `(session_id, seq DESC)`。保留 `UNIQUE(session_id,id)`、每会话至多一个活动 Run 的部分唯一索引，以及终态、原因和时间的一致性检查。 |
| `entries` | 保留 `id, session_id, parent_id, run_id, seq, type, role, material_id, timestamp, payload, ext_data, status, created_at, updated_at`。扩展助手消息的 `status` 检查，可取 `streaming / complete / partial`。 | 新增 `FOREIGN KEY(session_id,run_id) REFERENCES runs(session_id,id) ON DELETE CASCADE`。保留 `UNIQUE(session_id,seq)`、`(session_id,run_id,seq)` 索引及每 Run 至多一条玩家消息的部分唯一索引。一个 Run 可有零至多条助手消息。 |
| `plugin_run_data` | 继续通过已有的 `(session_id,run_id)` 外键归属 Run。 | 插件读取用这两个字段验证 Run 归属，移除借助手 ID 判断 Run 存在的路径。 |

`runs.seq` 在全库按 Run 创建顺序分配，因此单个会话的 Run 序号可以有间隔。`entries.seq` 在各会话内按条目写入顺序分配。

首版新增表数和列数均为零，唯一删除的列是 `runs.assistant_entry_id`。删除对应的应用字段 `assistantEntryId` 和由它派生的 `executionId`。模型、预设、世界及独立媒体能力使用各自现有存储。

### 消息怎样写入

1. **玩家发送。** 同一事务内新建 `running` Run，保存当次模型、预设、预算配置和状态快照，追加一条 `type=message, role=user, status=complete` 的条目。事务提交后开始执行。创建会话时的作者开场沿用已完成的 Run，只写开场助手消息。
2. **公开文本。** 每条 Pi 助手消息首次产生可展示正文时分配 `entries.id`（对外的 `messageId`），插入 `message / assistant / streaming`。正文按已有封装存储，例如 `{"message":{"role":"assistant","content":"她翻到了最后一页。","timestamp":1000}}`。只保留这三个消息属性，时间与条目的 `timestamp` 一致。流式增量可以合批，更新同一行的完整正文和 `updated_at`，提交后才发对应 SSE。每条消息结束时以最终公开正文更新这一行并标记 `complete`。同一 Run 的下一条助手消息获得自己的 ID。
3. **条目顺序。** 每个会话的首条 `entries.seq=1`。每次追加在同一写事务内校验会话尾部，分配本会话上一条 `seq+1`，令 `parent_id` 指向上一条（首条为 NULL），再推进 `sessions.tip_entry_id`。正文更新只改原行，保留 ID、序号和父条目。
4. **材料和工具。** 现有上下文策略采纳的世界书、角色快照继续按 `type=material` 存，已采纳摘要按 `type=compaction` 存。只读检索工具把结果直接交回当前 Pi 循环；工具调用本身不产生材料快照。工具参数、结果与原生推理只在本轮内存中使用，工具状态通过 SSE 展示。纯工具调用没有公开正文，因而没有助手消息行。
5. **结束、停止和失败。** 整轮按 `runId` 结算。自然结束记 `completed`，取消或模型失败记 `stopped` 并保存具体 `stop_reason`。异常结束时在同一事务将尚在输出的消息收为 `partial`、保存可用用量并写 Run 终态；之前已完成的消息保持 `complete`。首字前失败只保留玩家输入。启动恢复也在事务内把中断 Run 的 `streaming` 行收为 `partial`，结算后再开放读取。每次 Pi 模型调用的用量按调用顺序计入现有 `metrics_json.main.requests`，摘要沿用 `summaries`；最近一次有用量记录的 Run 限定会话后按 `runs.seq DESC` 查找，覆盖纯工具调用或零公开回复。

### 历史按什么顺序读

| 读取场景 | 读取规则 |
| --- | --- |
| 舞台首屏与向前翻页 | 在同一读事务内先取完整 Run，再取消息。限定 `session_id`，按 `runs.seq DESC` 取最近 N 个 Run，多取 1 个判断是否还有前页。下一页使用本页实际返回的最小 `runs.seq` 作排他上界。用选中的 Run ID 批量读本会话 `type='message'` 的条目，按 `entries.seq ASC` 展示；Run 分组从旧到新。这样分页边界总落在两个 Run 之间。 |
| 单个 Run、刷新与重连 | 按 `(session_id,run_id)` 取全部公开消息，含 `streaming` 和 `partial`，按 `entries.seq ASC`。Run 状态单独读取，零回复的 Run 也可见。重连先订阅并缓冲实时事件，再取快照，按消息 ID 和正文位置合并重叠增量，防止重复或漏字。 |
| 下一轮 Pi 输入 | 在本次发送捕获的会话尾部，读取已采纳检查点指定的摘要和保留区间。上下文标记先放摘要，再按 `entries.seq ASC` 遍历区间内的公开对话与材料；完整和部分助手正文均可进入历史。本次玩家消息按条目 ID 提取到当前输入位置一次，之后依预设加入本次激活的材料。 |

例如某 Run 依次写入 `41 玩家消息 → 42 助手 A → 43 助手 B`，A、B 之间的世界书工具查询没有占用序号。若 B 流出一半时停止，刷新会按 41、42、43 读到玩家输入、完整 A 和部分 B。即使三行的时间戳相同，显示次序也由 `entries.seq` 唯一确定。

## 计划变更文件树

~~~text
apps/server/src/
├─ domains/narrative/{index,routes,start,execute,events,types}.ts   修改：发送、运行、停止和消息事件
├─ domains/narrative/agent/{execute,tools/materials}.ts             迁入/新增：Pi 循环与只读工具
├─ domains/agent/、domains/narrative/model-call.ts                  迁出/删除：旧试用入口与正文直调
├─ domains/narrative/regenerate.ts                                 删除：退出首版命令面
├─ domains/context/{prepare,types}.ts                              修改：为 Agent 提供有序上下文
├─ infrastructure/pi/{models,providers/}                           迁入：原生文本模型及 Provider 注册
├─ app/{server,usecases}.ts                                        修改：默认装配原生 Agent
├─ infrastructure/database/{schema,workspace,connection}.ts         修改：v37 新库 DDL、约束与版本校验
├─ domains/sessions/{repository,run,service,schema,types}.ts        修改：有序追加、更新、恢复、分页和用量
├─ domains/sessions/operations/create.ts                            修改：开场 Run 与开场消息
└─ domains/plugins/operations/query-run-data.ts                     修改：按会话与 Run 验证归属
packages/sr-sdk/src/{stage-contract,stage/runtime,stage/world-story}.*   修改：活动 Run 与消息流渲染
apps/web/src/{stage-host/commands,frame/PlatformComposer,features/sessions/SessionPage}.*  修改：发送、停止与输入状态
data/initial/worlds/driving-lesson/components/DrivingStage.tsx       修改：适配该世界直接消费的消息事件
docs/runtime/{server-narrative,server-events}.md、docs/sdk/          修改：实际交付的运行与消息契约
~~~

实施顺序及可观察的完成条件见[任务清单](./原生Pi叙事Agent重构任务.md)。
