# 消息链路按 Run 重构

状态为提案。依据 main 的 d175c61，覆盖普通发送、重新生成、停止、读取和会话事件。移动端、桌面端和 Web 共用这一套行为。[实施任务](消息链路按Run重构实施任务.md)

## 产品规则

| 操作 | 服务端行为 | 玩家结果 |
| --- | --- | --- |
| 发送 | 以受理时的真实历史末端为父节点，新建一轮并保存原始输入 | 输入先出现，再流式显示回复。忙碌时提示正在执行，保留草稿 |
| 重新生成 | 从当前会话取最新 Run。已结束的生成轮复用原 runId 和原输入，重做整轮 | 有旧回复就替换。上次零输出也能重试。作者开场和空会话没有可重做的轮 |
| 停止 | 停止指定 runId 当前正在进行的生成 | 已有部分输出就保留，零输出就只保留输入和停止原因 |
| 刷新或移动端回到前台 | 连接会话事件流，读取最新 Run 页 | 显示当前持久结果和忙闲状态。需要更新旧画面时，玩家可以自行刷新 |

一场会话同时只有一个生成任务。按钮在本机请求进行中禁用，服务端以现有会话写锁裁决。已结束之后再收到一次发送或重做，就是一次新的操作。未来 Agent 的一轮可包含多条助手消息和工具步骤；玩家发起新的动作创建新 Run，包含 Agent 模式下的续写。工具调度和续写的功能实现另行安排。

## 现状与取舍

- **已经按 Run 工作。** 普通发送原子创建 running Run 和 user entry。重新生成按会话最大 page_key 找最新轮，持锁重置本轮，两条入口都进入 startNarrative、prepareContext、executeNarrative 和同一结算流程。这些已有模块足以承载重构。[受理](../apps/server/src/usecases/narrative/index.ts) · [上下文](../apps/server/src/usecases/context/prepare.ts) · [结算](../apps/server/src/usecases/narrative/execute.ts)
- **可以直接删除的耦合。** 发送时客户端把上次读到的 tip 传回服务端；停止时同时传 runId 和预约的助手 ID；受理回执同时携带 userEntryId 和 userMessage.id；执行器还以 userEntryId 兜底猜助手父节点。四处各有更直接的数据来源。上一版提到的 executionId、执行历史表和目标快照均撤回。[受理类型](../apps/server/src/usecases/narrative/types.ts) · [平台代理](../apps/web/src/stage-host/commands.ts) · [执行器](../apps/server/src/usecases/narrative/execute.ts)
- **保留有实际用途的数据。** runId 用于按轮读取和操作。messageId 用于展示、删除、立绘、建议和 VN 回放。现有 assistantEntryId 在单回复运行时还用于把 SSE 增量显示到同一条气泡，回复未保存时该 ID 仍只是预约值。可以继续从服务端向客户端返回它。tipEntryId 是会话的物理末端，有时指向摘要，SDK 也用它读取消息状态。这两者都是输出数据，发送和停止均无需回传。[SDK 运行态](../packages/sr-sdk/src/stage/runtime.ts) · [官方正文组件](../data/components/sillyrealms/stage-components/WorldStory.tsx)

## Run 与 Entry

Run 负责轮次用途、运行状态、停止原因、当前用量和重跑。Entry 负责正文、顺序、归属 Run 和消息状态。用户正文只有一份，由真实 user entry 保存。运行中的 AbortController 和写许可继续放在内存，Run 状态继续落库。

建议只增加一个只读字段 `Run.kind: 'opening' | 'generation'`。目前有两类真实轮次，作者开场和模型生成都可能是 completed，仅靠 status 无法区分。v23 已有确定的写入规则：开场 Run 的首条消息是无父节点的 assistant，普通生成轮以真实 user 开始。会话模块在一次读取中从既有条目投影用途，最新轮选择与 Run 列表、详情复用同一判定；分页沿用批量读取。发送、重跑和 Composer 据此使用 Run 语义，读取 user entry 只为了取得原输入。这样旧库可直接使用，SQLite 维持 v23，新增持久字段为零。[开场和生成的实际写入](../apps/server/src/modules/sessions/repository.ts) · [Run 查询](../apps/server/src/modules/sessions/service.ts)

## 目标接口

以下路径以 `/api/v1/sessions/:sessionId` 为前缀。沿用统一的 HTTP 成功与错误包络。表内为 data。

| 操作 | 方法与路径 | 请求 | 成功 |
| --- | --- | --- | --- |
| 发送 | POST /narrative/runs | `{"input":{"text":"推开门"}}` | 202，返回 Accepted |
| 重新生成 | POST /narrative/runs/regenerate | 空请求体，也接受空 JSON 对象 | 202，返回 Accepted |
| 停止 | POST /narrative/runs/:runId/stop | 空请求体，也接受空 JSON 对象 | 200，返回 `{runId, stopping:true}` |
| Run 列表 | GET /narrative/runs | 可选 limit 1–5 和 cursor | 200，返回 `{items,hasMore,nextCursor,activeRunId,tipEntryId}` |
| Run 详情 | GET /narrative/runs/:runId | 路径参数 | 200，返回 Run |
| 用量 | GET /narrative/usage | 无 | 200，返回已保留请求的用量及 latestContext |
| 会话事件 | GET /events | 无 | 200，现有命名 SSE |

```ts
type Accepted = {
  runId: string
  assistantEntryId: string
  userMessage: SavedUserMessage
  tipEntryId: string | null
  deletedMessageIds: string[]
}
```

普通发送返回新保存的 userMessage；重新生成返回原消息，两者都可用 userMessage.id 去重。Run 查询返回 id、kind、status、stopReason、createdAt、finishedAt、assistantEntryId、messages、capabilities 和 usage。messages 只包含真实普通消息。客户端发送正文和停止命令都以新接口为准。沿用严格请求体约定，有旧字段的请求按参数错误处理。Server、内置 Web、SDK 及其桌面和移动端打包资源同版本发布，已有用户数据库直接打开。独立 HTTP 调用方需同步删去旧请求字段。

普通业务错误沿用现有错误码：空白正文 INVALID_REQUEST；会话不可访问 SESSION_NOT_FOUND；正在生成 RUN_ALREADY_ACTIVE；帮答占用 REPLY_ASSIST_ALREADY_ACTIVE；只有开场或没有轮次 INVALID_REGENERATION_TARGET；指定轮没有活动生成为 RUN_NOT_FOUND。停止已经进入 stopping 的同一轮时返回同样的受理结果。[当前路由](../apps/server/src/routes/narrative.ts)

## 服务端执行

1. **受理。** 校验访问、正文和服务可用性，沿用现有同会话互斥和 SQLite 活动 Run 唯一约束。普通发送在持锁的写事务内读取当前 tip，原子创建 Run、user entry 并推进 tip。重做沿用现有同步目标读取以取得绑定 runId 的写许可，在持锁事务内复核最新 Run 的用途和终态。模型绑定仍在修改历史之前解析。受理失败整体回滚并释放许可。
2. **启动。** 两个入口各自生成回执，然后调用同一个启动函数。由启动层发布现有 run.created，数据取受理结果，含义为该轮本次生成已受理。先发已提交的删除、状态差异，再发启动通知。把用户消息留给回执、启动通知和上下文历史；模型执行函数从启动参数中移除 userEntryId 与 userMessage，并保留原有同步捕获历史、先启动通知再报告摘要进度的顺序。
3. **准备与生成。** prepareContext 继续从当前会话捕获配置、历史、状态和有效模型，按现有预算执行裁剪或滚动摘要。受理事务返回的真实 tip 是执行起点；摘要已提交时，使用准备结果返回的新父节点。当前两个命令都有已保存的输入，服务端可在受理结果中明确这个内部起点。仓储在写事务校验真实父链；由客户端证明历史版本的步骤删除。流式正文、后处理和日志复用现有实现。
4. **结算与停止。** 停止请求以 sessionId 和 runId 查当前 active 对象，标记 stopping 并调用它的 AbortController。服务端现有写许可、内部预约 ID 和结算事务可继续保证结果写回本轮。结算成功后解锁，再发能力、用量和终态通知。进程重启沿用已有 running/stopping 收尾。一个旧停止操作到达时，若同一 Run 正在重新生成，会停止当下这次生成，这是该按钮的语义。
5. **重跑边界。** 保留历史轮、当前轮原 user、首条旧助手输出之前的本轮摘要及费用。清理本轮旧输出、其后的本轮摘要及费用，修复 tip，重置能力和 main 计量，以原 runId 启动。已受理后再次失败，保留本次部分输出或零输出终态。状态和消息内容按既有规则恢复。模型费用查的是当前保留的计量。[重置事务](../apps/server/src/modules/sessions/repository.ts) · [消息删除通知](../apps/server/src/usecases/narrative/regenerate.ts)

## 客户端与事件

SDK、Web Host 和 Composer 各删掉发送时的 expectedTipEntryId 和停止时的 assistantEntryId。最新 Run 的 kind 和 status 控制「重新生成」按钮，会话忙碌或本机请求待受理时禁用。沿用会话 SSE、请求后的草稿处理及进入会话时的一次最新轮读取。移动端恢复连接时使用同一读取流程。

沿用 run.created、run.summarizing、run.summarized、run.delta、run.usage、run.completed、run.stopped 和 message.deleted。runId 标明所属轮次；流式消息使用已有消息 ID，删除事件使用实际被删除的 messageId。单端也可能先收到 SSE、后收到 HTTP 202，保留 SDK 已有的本地处理即可。官方正文、VN 和消息状态的读取契约继续可用。

## 变更文件目录

以下标注的是实施时的代码与正式文档范围。本次方案交付另在 plan 下新增本文和实施任务，并为前序计划注明适用范围。

```text
.
├── apps/server/src/
│   ├── routes/narrative.ts                              修改 · 三个写接口
│   ├── modules/sessions/{repository,service,run}.ts      修改 · 真实父节点、Run 用途投影和重跑资格
│   ├── usecases/narrative/{index,types,start,execute,regenerate}.ts
│   │                                                     修改 · 受理、停止、启动事件及执行入参
│   ├── routes/{narrative,sessions-state}.test.ts          修改 · 请求、响应和轮次投影
│   ├── modules/sessions/{service,run}.test.ts             修改 · 旧数据、开场与零输出轮
│   ├── usecases/{narrative,reply-assist}/                 修改 · 已有调用、互斥和运行回归测试
│   └── testing/run-fixtures.ts                           按签名调整既有测试夹具
├── packages/sr-sdk/src/{stage-contract.ts,stage/runtime.ts} 修改 · 读模型、收据、发送及按钮资格
├── apps/web/
│   ├── src/{stage-host/commands.ts,frame/PlatformComposer.tsx} 修改 · 命令转发与停止
│   └── tests/{stage-host,stage-frame}.test.mjs            修改 · 客户端命令与回显
├── scripts/session-stage.test.mts                        修改 · 实际 Host/SDK 函数联验
├── docs/runtime/{server-http,server-narrative,server-events,web-runtime}.md
│                                                         修改 · 已落地契约
├── docs/sdk/{02-session,03-events}.md                    修改 · Run 用途和事件说明
├── AGENTS.md、apps/{server,web}/AGENTS.md                 修改 · 模块约定
└── plan/消息链路按Run重构{方案,实施任务}.md                 新增 · 本次设计交付
```

计划新增和删除的生产源文件均为零。删除的是命令字段、重复回执字段和执行器中的用户消息依赖。

## 投入与验收价值

这一改动直接减少发送和停止所需的客户端状态，也让失败重跑的产品语义落在 Run 上。主要成本是 HTTP 调用方和 SDK 同步发布，以及更新依赖旧字段的测试。为本次单回复链路引入数据库迁移、持久执行历史或通用 Agent 调度器，成本高于收益。验收以普通发送、停止、重跑和刷新四个真实操作为准。[任务与验证](消息链路按Run重构实施任务.md)
