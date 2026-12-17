# V1 Agent Runtime

世界卡、插件和普通 Agent 共用 [execute](../../apps/server/src/module/agent/execute.ts)。Agent 处理一次输入，模型在这次执行中可能多次推理。Run 记录一次执行，Thread 管理连续对话。一个世界会话用同一个 ID 关联它的 Thread，Server 也可通过 `services.threads.create(id)` 建立独立 Thread。

## 选择执行方式

| SDK | HTTP 路径，前缀为 `/api/v1` | 记录与事件 |
| --- | --- | --- |
| `agent.execute` | POST `/agent/execute` | 返回文本、结束原因和本次用量。无 Run、无 Entry、无主线广播 |
| `runs.start` | POST `/runs` | 新建独立 Run，`thread_id` 为空。只记录本次新增内容 |
| `thread.run` | POST `/threads/:id/runs` | 在指定 Thread 创建 Run，保存输入、模型输出、工具和用量，推进历史 |
| `thread.getContext` | GET `/threads/:id/context` | 返回最近完成轮的固定引用 `{threadId, runId}`，开局也可作为来源 |
| `runs.get`、`runs.stop` | GET `/runs/:id`、POST `/runs/:id/stop` | 查询或停止有记录的执行 |
| 历史、记录和用量 | GET `/threads/:id/runs`、`/runs`、`/threads/:id/usage` | 对话按 Run 分页，记录列表支持游标，累计用量读汇总 |

[SDK 示例](../sdk/02-session.md)展示主线完成后如何借用上下文生成行动建议。无会话的独立调用需要指定 `agentId` 和 `modelConfigId`，可省略上下文，也可传入固定引用或显式的 user、assistant 消息。借用历史不建立 Thread 归属。绑定会话可提供模型、世界变量和定义，具体取决于 [AgentDefinition](agent-definitions.md)。

```mermaid
flowchart TD
  T[thread.run] --> R[记录本次 Run]
  S[runs.start] --> R
  R --> P[按定义组装消息和工具]
  A[agent.execute] --> P
  P --> E[execute / Pi 循环]
  E --> F[调用流与结果]
  E -->|有记录时| W[写入 Entry 并结算 Run]
  W -->|存在 thread_id| U[同事务累计 Thread 用量]
```

## 流式调用与取消

三个 POST 推理入口均支持 `Accept: text/event-stream`。有记录的请求先发送 `accepted`，提供 runId。生成阶段根据实际进度发送 `run.delta`、`run.tool`、`run.summarizing`、`run.summarized` 和 `run.usage`。最终帧为 `result` 或 `error`。临时执行没有持久 runId。客户端取消请求或关闭调用流时，取消信号传递到推理和工具，已创建的 Run 仍需收尾。SDK 通过 `onEvent`、`onAccepted` 和 Promise 交付进度、回执及结果。

普通 JSON 请求中，临时推理直接返回结果，两类有记录的请求返回 HTTP 202。主线另有 Session 事件流，可在视图恢复时与历史对齐。重新订阅不会重新提交。主线提交期间客户端禁止重复发送，服务端在创建前占用 Thread，直到结束或停止结算后才释放。独立 Run 可以并行。

## 历史与上下文

[ThreadRepository](../../apps/server/src/domains/threads/repository.ts) 维护两种读取路径。

- 玩家历史先按 Run 的 seq 游标取一页，再批量取该页的 Entry。空页不查 Entry。滑窗与摘要均保留原消息。
- 模型上下文先查目标位置之前最近一次有效 compaction，用 `firstKeptEntryId` 确定 SQL 下界，再读取保留区间。世界卡的关键词扫描单独使用最近两轮。
- 预算优先保留固定节点、本轮输入和完整工具配对。滚动摘要通过模型合并已有摘要与需要移出的增量。滑窗在 `runs.context_checkpoint_json.window` 中记录采用的起点、终点、单独保留的输入和策略标识。下轮即使没有新裁切，也延续有效边界。模型、预算或策略变化时重新核对范围。
- 固定引用通过来源轮最后一次有效请求的 Entry 范围、摘要引用、已渲染模板和最终回复恢复。回复只追加一次。来源丢失时返回错误，禁止改借更新一轮。目标 Agent 可以按自己的预算裁切，不修改来源窗口、原始消息、用量或工具记录。

## 工具执行与恢复

服务端用 `SRToolDefinition` 声明工具，用 `AgentRegistry` 登记并按定义选择，`bindTool` 在本次调用绑定上下文。世界卡提供变量、资料目录和 `read_materials`。节点只编排消息，节点 ID 不触发资料激活。常驻和关键词资料在上下文组装时匹配，按需读取依赖实际工具调用。舞台显示工具进度与结果，没有独立激活事件或激活清单。

工具调用与结果配对保存。历史回放不会再次执行工具。中断时补齐未完成工具的终止记录，保留已产生的可见内容。重启收尾只处理尚未结算的 Run，不重发推理。

## 计量与扩展数据

`runs.usage` 聚合正文、摘要、工具续调和重试的输入、输出、缓存及总量。缺少报告时保留已知部分并标记 `complete: false`。从活动状态转为终态时，Run 结算和所属 `threads.usage` 增量在同一事务完成。重复收尾不会再次累计。临时推理只返回用量，独立 Run 只结算自身。

扩展数据使用 POST `/runs/:id/data/get`、`set` 和 `delete`。平台按来源填入命名空间，如 `plugin:sr/relationship`、`world:restaurant` 或 `platform:sr`。调用方选择 key 和 JSON 值，可传 version 检查单键冲突。删除 Run 时级联清理。命名空间用于区分数据来源，不提供身份认证。新建会话、开局和执行均不会自动写入业务键。仅保留 global 和 session 状态，已移除 Run 状态读写和自动状态更新。

## 工作区

本版使用 SQLite v49。启动时请将 `SERVER_DATA_ROOT` 指向新的空目录。旧库会被拒绝打开，不自动清空或迁移。回退时停止新版，用原程序打开原目录。两版工作区分别保留，新写入的数据不会回迁。
