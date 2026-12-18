# V1 Agent Runtime

平台提供正式对话、临时 Agent 任务和直接模型请求。世界卡、插件与主输入框通过同一套 [SDK 调用契约](../../packages/sr-sdk/src/agent-contract.ts) 使用模型。创作者通过[系统指令、Provider 和工具](agent-definitions.md)定义行为，Runtime 固定消息顺序和执行流程。

## 会话与对话

一个世界可以有多个 Session。Session 保存标题、玩家、开局、默认预设、模型、思考等级、字号和会话状态。全局状态属于世界。每条 Thread 用 `(sessionId, threadId)` 唯一定位，拥有独立的消息、摘要、执行状态与用量。所有 Run 都归属一条 Thread。

[创建会话](../../apps/server/src/domains/sessions/operations/create.ts)时，服务端校验世界、开局和玩家，准备配置与状态，在同一个事务中写入 Session、主对话 `main`、已完成的开局 Run 和首条 assistant 消息。消息成为主线 tip。开局无需模型、没有 token 消耗。提交后只发布一次 `session.created`。失败则整体回滚。重新进入时若缺失主线，服务端报告存档异常。

`main` 是每个会话内固定的主对话 ID，`narrative` 是内置标准叙事的预设 ID。两者独立。主线不能单独创建或删除。其他对话由组件或命令显式创建，初始为空，返回 `{ id }`，不改变主输入框。名称、头像和成员由业务方维护。ID 非空且不能有首尾空白，同一会话内重复创建返回冲突。

同一 Session 内的组件和插件可以操作该会话中任意 Thread。Thread 没有包所有者、授权名单或实例代次。不同会话可以使用相同的局部 ID，Run、游标、停止和扩展数据均按完整目标校验。删除非活动的附加对话会级联清理所属 Run、Entry 与 RunData。删除会话才会连同主线一起清理。

## 选择执行方式

[服务端路由](../../apps/server/src/domains/threads/routes.ts) 的公共前缀为 `/api/v1`。下表中的 `T` 表示 `/sessions/:sessionId/threads/:threadId`。

| SDK 入口 | HTTP | 对话与用量 |
| --- | --- | --- |
| `agent.run({ input })` | `POST T/runs` | 默认使用 main 和会话当前预设。可指定已有 Thread 与预设。正式写入并结算 |
| `agent.execute({ agentId, threadId, input })` | `POST /agent/execute` | 必须指定已注册预设。threadId 可省略，仅显式绑定 Thread 才读历史。只返回本次用量 |
| `agent.complete({ messages })` | `POST /agent/complete` | 直接请求模型，不执行定义、模板、Provider、工具或摘要。只返回本次用量 |
| `session.threads.create/list` | `POST` 或 `GET /sessions/:sessionId/threads` | 创建空对话或按游标列举，包括空对话 |
| `session.threads.get/delete` | `GET T` 或 `DELETE T` | 查询或删除指定对话 |
| `session.runs.query/get` | `GET T/runs` 或 `GET T/runs/:runId` | 按 Run 分页读取历史或查询单轮详情 |
| `session.stop`、`session.usage` | `POST T/runs/:runId/stop`、`GET T/usage` | 停止正式执行、查询该对话累计与最近诊断 |

`run` 和 `execute` 接收字面量 `input`。显式指定的 Thread 必须存在，空值与未知目标都会失败。两者都不能注入消息或外部上下文。绑定条件相同、预设相同的调用共享同一组装流程。省略 `threadId` 的 `execute` 不会借用主线，但仍可使用会话模型和世界变量。

`complete` 接收非空消息数组，各项仅含 `role` 和文本 `content`，允许 `system`、`user`、`assistant`。传入的 EJS 字样保持原文。适配器无法保持消息角色与顺序时返回能力错误，超限直接报告。该入口不接受预设、Thread 或额外输入。无会话的两种临时调用都需要显式提供 `modelConfigId`。

## 执行、受理和互斥

[执行用例](../../apps/server/src/domains/threads/operations/runs.ts)负责持锁和写入顺序。[Context](../../apps/server/src/domains/context/prepare.ts) 负责准备和构建，[Agent](../../apps/server/src/domains/agent/execute.ts) 负责推理与工具循环。下面是绑定对话时的执行路径。

```mermaid
sequenceDiagram
    participant U as 执行用例
    participant T as Thread
    participant C as Context
    participant A as Agent
    opt 正式 run
        U->>T: 用 runId 获取 Thread 写入凭证
    end
    U->>T: 读取当前 tip 作为历史上界
    U->>C: prepareTurn 加载变量、指令和动态资料
    opt 正式 run
        U->>T: 事务写入 Run、动态资料和输入
        T-->>U: 提交后返回持久引用
        U-->>U: 发送 accepted
    end
    U->>C: buildMessages 分页读取历史并控制预算
    U->>A: 推理与工具执行
    loop 工具续调或安全重试
        A->>C: prepareNext 处理完整批次和预算
        C-->>A: 下一次模型输入
    end
    opt 正式 run
        U->>T: 结算 Run 并增量累计用量
        U->>T: 释放写入凭证
    end
```

| 同一 Thread 的当前状态 | 新的 `run` | 绑定的 `execute` |
| --- | --- | --- |
| 空闲或仅有临时推理 | 可受理 | 可并发 |
| 正式 Run 准备中、执行中或正在结算 | HTTP 409 `RUN_ALREADY_ACTIVE` | 可并发 |
| 进程内已释放凭证，数据库仍有未结算 Run | 恢复后才可受理 | 可读取当前历史，不负责恢复 |

只有 `run` 获取[写入凭证](../../apps/server/src/infrastructure/cache/index.ts)。凭证按进程内的 `(sessionId, threadId)` 互斥，必须携带正式 `runId`，只有原凭证可以释放。不同 Thread 可以并发。正式执行期间保护目标对话、共享配置和状态，数据库活动唯一索引另行保护正式 Run。受理前失败释放凭证且不创建 Run。受理后即使正文失败也保留已写入的事实和已知用量。终态事件在结算事务提交并释放凭证后发布。

`execute` 保留权限和目标校验，使用相同的准备、预算与工具循环。绑定时按当前 tip 分页读取历史，不等待正式结算，也不提供一致性快照。可能读到尚未回复的输入，或因工具批次不完整、目标已删除等原因失败。调用方负责选择时机、取消和丢弃过期结果。临时调用本身不阻止会话编辑、状态写入、合法删除或世界更新，其他权限和资源限制仍然生效。

临时推理仅向本次请求发送事件和用量，摘要留在内存，不创建 Run、Entry 或 RunData，不推进 tip、更新正式检查点或累计用量。工具仍可按自身契约产生副作用，取消请求不会撤销已完成的操作。`complete`、查询和只读预览也不获取写入凭证。

## 历史与上下文

[ThreadRepository](../../apps/server/src/domains/threads/repository.ts) 分别为用户历史和模型上下文提供查询。

- 玩家历史按 Run 的顺序游标从新到旧分页，每页 1 至 5 轮。非空页一次批量取出该页关联的消息，空页不查 Entry。摘要不会删除原始记录。
- 模型上下文先固定本轮之前的 tip，查找该范围内最新有效的 Compaction Entry，再按恢复边界从早到晚分批读取。无摘要时从有效历史起点开始。每页按行数和载荷字节控制，工具批次可以跨页。读取方保留预算内的待处理内容、当前摘要、固定部分及必要的跨页批次。
- [调用准备](../../apps/server/src/app/turn.ts)按会话装配 [WorldProvider](../../apps/server/src/domains/worlds/operations/context/world-provider.ts) 和当前可用的其他来源。World 每次准备读取一次世界和状态，按玩家角色投影变量，并单独匹配关键词。Context 每个来源解析一次，每条启用的指令渲染一次。工具目录复用同一份世界快照，Agent 按预设选择工具，Context 仅使用声明计算预算。预览不绑定可执行工具。工具续调、重试和压缩复用准备结果。单条指令预览也通过 `renderInstructions` 使用同一作用域规则。历史关键词扫描和资料去重规则见[世界模板与资料](agent-definitions.md#世界模板与资料)。

[消息组装](../../apps/server/src/domains/context/build-messages.ts)保留各组的结构和 Entry 引用。首次请求的顺序固定为系统指令、摘要、有效历史、本轮动态资料、用户输入。只有执行过程中才能在其后追加助手工具调用和对应结果。材料与用户输入的持久化顺序和模型可见顺序一致。正式和临时调用都不会根据文本、角色或消息位置猜测所属轮次。

滚动摘要是唯一的压缩方式。达到预算阈值时，Context 选取较早的有效历史与已闭合工具批次，将其与旧摘要一起交给模型生成新摘要。摘要请求也计算序列化开销和输出预留。必要指令、本轮资料、当前输入及必要工具批次始终保留。固定内容超限时，`budgetFailure` 记录阶段、各项开销、总计、限制和超额。摘要失败或没有可安全推进的边界时明确报错。供应商报告上下文超限时，仅在本次请求尚未发布输出且可安全压缩时重试一次。

| 持久化位置 | 内容与恢复用途 |
| --- | --- |
| 消息、资料 Entry | 原始输入、动态资料、助手消息、工具调用和结果 |
| Compaction Entry | 摘要正文、`coveredThroughEntryId`、`firstKeptEntryId`、必要时的 `retainedInputEntryId` 和压缩前估算量 |
| `runs.context_checkpoint_json` | `compactionId`、`throughEntryId` 和 `diagnostics`，仅保存引用及预算诊断 |

摘要一经成功提交即可复用，即使后续正文失败。若某轮内较早的工具批次已被压缩，恢复时根据保留输入引用还原其前面的动态资料与该输入，再连接未压缩的完整批次。检查点不复制模板、消息、摘要正文或工具结果。参见[千轮存储与万轮恢复测试](../../apps/server/src/domains/context/history-recovery.test.ts)。

## 工具执行与恢复

工具由 `SRToolDefinition` 声明，按预设选择并通过 `bindTool` 绑定本次上下文。模型只收到本次可用的工具声明。工具调用 ID 在所属助手批次内配对，已保存的工具结果直接参与历史重建。中断时补齐未完成工具的终止记录，保留已产生的可见内容。重启恢复只收尾尚未结算的 Run，不重新执行工具或推理。舞台通过工具事件呈现进度和结果，没有独立激活事件或激活清单。

## 流式调用与取消

三个推理 POST 均支持 `Accept: text/event-stream`。每次调用拥有自己的响应流，SDK 通过 `onEvent` 转交增量。只有正式请求先发送 `accepted` 并触发 `onAccepted(runId)`，随后按实际进度发送 `run.delta`、`run.tool`、`run.summarizing`、`run.summarized` 和 `run.usage`。最终响应为 `result` 或 `error`。普通 JSON 请求中，正式执行返回 HTTP 202 和回执，临时推理返回结果。临时推理不提供持久 Run ID。

同一页面中的组件与命令共用一条 `GET /api/v1/sessions/:sessionId/events` 长连接，接收该会话所有对话的正式事件。对话事件在 `data` 中携带 `threadId`，运行事件另有 `runId`。会话级事件无需对话标识。订阅方自行选择目标，主输入框只维护 main 的界面状态。对同一轮的增量选择一个消费来源，避免重复拼接。

SDK 调用控制支持 `signal` 和 `timeoutMs`，默认 120 秒，上限 300 秒。关闭推理响应流会触发取消。已受理的正式 Run 可按标识停止或查询。重连后通过历史与运行记录恢复，不自动重发。取消临时调用使用对应的 AbortSignal。交互示例见[舞台 SDK](../sdk/02-session.md)。

## 计量与扩展数据

`runs.usage` 汇总本轮所有正文、摘要、工具续调和重试的输入、输出、缓存与总量。缺失报告时保留已知用量并标记 `complete: false`。运行中更新本轮累计值，首次终态结算在同一事务内将其增量计入 `threads.usage`。重复收尾不会重复入账。查询直接读取汇总，最近上下文诊断单独来自检查点。未指定对话的会话用量视图默认指向 main。

扩展结果通过 `session.runData.get/set/delete` 读写，对应 `POST T/runs/:runId/data/get`、`set` 和 `delete`。先确认 Run 属于目标会话和对话，再由服务端按调用绑定派生命名空间，例如 `plugin:sr/relationship`、`world:restaurant`。同一会话可共享对话，业务键仍按 `(run_id, namespace, key)` 隔离。调用方指定 key 和 JSON 值，可用 `version` 检查单键冲突，0 表示期望尚不存在。删除所属记录时级联清理。开局和普通执行不自动写入业务键。状态只保留 global 和 session 两级，没有 Run 状态读写或自动更新。

## 工作区

当前 [SQLite 工作区](../../apps/server/src/infrastructure/database/workspace.ts) 使用 v50 和独立的应用标识。请将 `SERVER_DATA_ROOT` 指向空目录或同版本的有效工作区。旧库不会自动清空或迁移。回退时停止新版，用原程序打开原目录。两个工作区分别保留，新写入的数据不会回迁。
