# 叙事 Run 的 user 消息依赖整改方案

## 整改目标

一次模型执行可以在本次 Run 已受理、尚无任何消息 entry 的状态下开始。现有「发送」仍要求非空文本，在同一事务创建 running Run 并保存真实玩家消息。玩家输入属于这次操作的产品数据，**这项校验和写入不列为依赖缺陷**。

本方案单独交付运行基础整改。实施边界是已有发送、再生、Run 查询、事件与内部执行入口。续写菜单、续写 HTTP 命令、会话提示词和续写预设属于另一项产品工作。按本方案可以在 v18 上完成验收，无需数据库升级或回填。

### 各环节真正需要的数据

| 用途 | 依据 | 可以为空的情况 |
| --- | --- | --- |
| 标识正在进行的执行、停止、拒绝迟到结果 | 本会话、本次 runId、本次预约的 assistantEntryId；内部写入另校验同一对象身份的 permit | 已受理的执行始终有这两个 ID，即使历史和消息列表为空 |
| 追加消息、继承状态、检测并发 | 当前物理 tipEntryId。准备阶段若提交了摘要，取回执里的新 tip | 空历史的物理前驱为 null |
| 组装模型输入 | 捕获的历史、配置、状态和末条普通消息。只有尾部普通 user 会被投影为 input.text | assistant 尾或空历史没有本轮输入节点 |
| 启动时通知客户端有关联的玩家输入 | 新发送关联刚落库的 user；普通再生关联原有 user；无关联输入时列表为 [] | 允许零条。列表不作为“刚插入了几条消息”的依据 |
| 重做某个产品操作 | 该操作的目标和重放规则；现有公开再生仅重做最新玩家输入对应的回复 | 开场、没有可重放操作的 Run 均可以合法存在 |

例：历史为「R1 的玩家 U1 → R1 的助手 A1 → R1 的摘要 S1」。R2 无新玩家输入启动时，屏幕上的上一条正文是 A1，写入前驱是 S1，运行锁和用量归 R2。若 R2 成功写了摘要 S2，则新 AI 消息的父节点是 S2。若 R2 零输出停止且没有摘要，最新 Run 是 R2，物理末端仍为 S1。任何一个环节都不需要回找 U1 充作本轮输入。

## 场景逐项评估

### 创建和启动

| 场景 | 产品逻辑 | 当前依赖细节 | 整改或验收 |
| --- | --- | --- | --- |
| 1．创建会话，显示开场 | 作者开场和初始状态一次提交，首条消息可以直接是 assistant。这里没有模型执行 | createOpening 走 createRun 的 assistant 分支，强制根父节点、完成态，并共用后者的首条 entry 逻辑 | **保留开场语义。** 仓储内部区分“写入已完成开场”与“预约运行中执行”；首条是 assistant 不能成为“所有此类 Run 都是开场”的判断。只发既有 session.created |
| 2．玩家发送非空文本 | 在调用模型前保存真实玩家输入。准备失败、取消或模型报错后仍能看到原发言 | submit 校验文本并调用 beginRun 保存 user；共享 begin 的回执额外强制读取 ready.userMessage.id | **保留 submit 校验、用户优先落库和现有成功回执。** 发送路径继续原子完成 Run 与 user 的两项写入。调整共享受理返回值；空白提交仍然拒绝，并且不留 Run |
| 3．已有历史，本次只启动模型 | 允许先看到一个 running Run，消息列表为空。只有这次真的写出消息时才推进普通消息历史 | beginRun 要求 user，createRun 必须追加 entry；startNarrative 直接取 userMessage.id；AcceptedNarrative、ReadyNarrative、NarrativeExecution 把它设为必填 | **改共享受理。** 事务内登记 Run、预约 assistant ID，核验期望 tip；可选地保存这次操作提供的真实 user。无输入时只写 Run，保留原 tip。模型配置、锁、错误释放和后续执行两条路径共用 |
| 4．整个会话没有历史 | 正常产品创建会话已有开场；通用执行与上下文的空历史边界仍需定义 | prepareContext 已支持空历史。execute 用 userEntryId 兜底，使后处理、StateService.prepareMessageUpdates 的字符串 parentId 前提被隐藏 | **支持真实 null 前驱。** 结算事务复核当前 tip 也为 null；状态继承从空消息域开始。字符串前驱仍验证存在和会话归属。空域不给模型额外授权，首条模型回复不初始化世界开场状态。公开建会话流程照旧 |
| 5．双击、另一页面生成、帮答占用、世界更新 | 一个会话同时只受理一个冲突操作，拒绝时不留半个 Run | RuntimeCache、数据库活动 Run 唯一索引和 expectedTip 校验均与 user 无关。但无 user 时，追加 entry 曾经顺便做的物理 tip 校验不会执行 | **保留锁，补受理事务的 tip 比对。** 预约检查覆盖已有 entry ID 和预约 ID 冲突；首次写 user 失败整个事务回滚。无 entry 的 Run 也占用同一锁。未来新产品命令的跨终态重放须由该命令定义；此期不把物理 tip 当幂等键 |

### 上下文、历史和摘要

| 场景 | 产品逻辑 | 当前依赖细节 | 整改或验收 |
| --- | --- | --- | --- |
| 6．历史末条普通消息是 user | 待回答的真实输入只送给模型一次；普通再生复用原发言 | projectContextMessages 跳过摘要找最后一条普通消息，末尾 user 移出 history 进入 input.text。materials 会用输入文本及历史做素材激活 | **保留。** 这是历史投影，合法性来自历史中确有待答输入。即使本次执行没有插入新 user，也不能据此删除真实历史输入。覆盖 user 后紧跟摘要的情况 |
| 7．历史末条为 assistant，或从未有过 user | 模型可读已有 AI 正文；已经回答过的玩家行动留在其历史位置 | 编译器在 inputEntryId 为空时跳过 userInput；预设的输入节点和变量计数是模板结构校验。只含推理的 assistant 仍是最后普通消息，其正文不进入历史 | **无需改预设或投影。** 测试连续两条 assistant、只有开场、assistant 正文为空及空历史。断言没有回填历史 user、没有重复上轮行动、没有生成输入包装文字 |
| 8．滑窗逼近预算，或复用旧摘要 | 当前操作仍需要的最近一轮原文须可用，裁剪保持完整 Run | planContext 只在末条是 user 时给该 Run 设置明确保护边界；滑窗或旧摘要在其他情况下可能完全覆盖最后普通消息 | **扩展有执行上下文的保护。** 保留既有待答 user 的完整轮。对已受理且本轮尚无普通消息的执行，保护捕获时末条普通消息所在完整轮；以裁剪前历史确定一次，再用于每个候选和旧摘要覆盖检查。滚动摘要仍保留五个历史 Run，作为前文的上一轮在这五个中只计一次；待答 user 仍额外保护。无历史就没有保护对象，容量不足返回原策略错误 |
| 9．受理后、主模型前写滚动摘要 | 摘要接在当前物理末端，本次成功摘要及其用量记入实际执行 Run | prepare.ts 用 tip.runId 作为持久化归属，SessionService 按 permit.runId 校验，repository 再要求 parent.run_id 等于摘要 runId。无输入新 Run 会撞上这两道校验 | **拆开父节点和所有者。** 有运行许可时，摘要归 permit.runId，parentId 取已复核的物理 tip。允许首次跨轮连接的条件为同一会话、正确许可及活动执行、当前 tip 与捕获值相同、本执行还没有 entry、完整来源指纹仍匹配。之后沿用同轮追加规则。无 permit 的已有调用继续取物理 tip 的 Run 并保留原同轮校验 |
| 10．摘要成功后取消，或最终候选仍超限 | 成功摘要保留；失败摘要不落库不计量；可见正文按既有结果决定 | prepare 已返回 parentEntryId 和 summary 回执；execute 初始 parent 却使用 acceptedTipEntryId ?? userEntryId | **初始 parent 直接取受理时物理 tip。** 成功持久化摘要后以回执更新；准备早期失败不能把已知前驱误清成 null。即使没有新正文，查询仍能看见本轮成功摘要的用量及真实末端 |

### 输出、再生和读取

| 场景 | 产品逻辑 | 当前依赖细节 | 整改或验收 |
| --- | --- | --- | --- |
| 11．模型正常生成 AI 消息 | 保存本次预约的助手消息及它自己的能力、状态和用量。历史允许相邻两条 assistant | finishRun、状态继承和能力解析主要依赖 Run、assistant ID 和 parent；末端检查通过后才写。多余的 user 来源在执行器上游 | **沿用同一结算事务。** 输出有新 assistant 就只加这一条，可从 assistant 或 compaction 继承消息域。验证历史状态不重放、源 Run 用量不变、成功提交及解锁后才发对应通知 |
| 12．停止、供应商错误、零输出、重启恢复 | 部分公开输出照常保存；没有任何公开输出时只收尾 Run。收到过推理或工具快照也依既有策略处理 | 停止和恢复已按 Run 身份工作。终态 savedMessageIds 来自该 Run 的真实消息查询；文案“用户消息已保留”却假设每次都有玩家发言 | **保留执行和恢复逻辑，改通用错误文案。** 无输入且零输出可返回 []；普通发送后零输出仍含已保存 user；部分输出按 partial 保存，不执行成功后处理。关机恢复、旧 assistant ID 停止请求和迟到输出都按执行身份验证 |
| 13．重新生成玩家上一轮的回答 | 已有操作针对最新可重做的玩家输入。保留原 user 和有效摘要，替换目标 AI；上次无 AI 输出也可重试 | restartRun 在目标 Run 内查 user；SessionService 把它作为共享执行的必需返回项；SDK 各自查 user 决定按钮。这里有“产品资格”和“启动执行”两件事 | **保留普通再生的输入规则，移出通用 Run 资格。** 服务端用同一套只读资格判定服务查询和事务内再生校验。再生仍校验目标 runId、预约 assistant ID、物理 tip、终态、真实原输入及最新 Run，后继摘要照常重连；既有回执和 run.created 仍携带原 user。共享执行接受零或一条关联消息 |
| 14．开场、历史 Run、无输入 Run 的再生资格 | 开场是作者内容；用户不能指定旧轮越过最新执行去重做。无输入 Run 可以完整执行，单凭 Run 的存在并不能决定如何重放某个产品动作 | 当前用“tip 属于请求 Run 且有 user”做代理。若最近一次无输入执行零输出，tip 仍可能属于更早的用户轮，直接调用 API 有机会越过最新 Run | **本期公开再生范围沿用现有产品定义。** 在数据库按该会话 Run 顺序检查最新项，再复核实际 tip；开场和无输入执行不给出“重做玩家回复”的目标。没有目标时也不能回查上一个 user 轮。若未来某种无输入操作需要重放，再由该操作定义并保存所需依据；此期无需引入 Run.kind、续写来源列或新迁移 |
| 15．HTTP 受理与 run.created 先后到达 | 发起端或旁观端都能立即展示生成及停止按钮，产生零条玩家消息也成立 | 服务端启动日志与 SSE 固定 [user]；SDK 定义单元素元组；runtime.accept 直接读 messages[0].id；回执消费经另一条路径读 userEntryId | **用执行 ID 激活，消息按实际数量消费。** 两条路径使用同一受理逻辑，允许 [] 或 [user]。同一执行重复到达幂等；终态已确认后，迟到的回执不得重开同一执行。普通回执原字段保持非空，现有订阅者可据契约更新数组读取 |
| 16．刷新、重连、查看历史和立绘 | 活跃 Run 即使还没有 entry 也能查询、停止。消息为空时不产生用户气泡；再生按钮与服务端资格一致 | readRuns 已能返回没有消息的 Run 和 activeRunId。SDK calibrate 从最新 Run 找 user，accepted 无条件 canRegenerate=true；useOutput 以 latestUserId 清空展示。官方 WorldStory 以执行 ID 消费 run.created，run.delta.messages[0] 指模型输出 | **SDK 校准改用 activeRunId、预约 ID、物理 tip 及服务端再生目标。** 能力 hook 有关联消息就使用真实 ID，零关联时传 null。终态和重连重新校准；过期请求不覆盖新执行。历史分页、正文组件、平台发送按钮、Host 的非空文本校验均复用现有行为 |
| 17．构造自动化回归历史 | 用例应能真实生成「A1 → A2」和无 entry 的失败轮 | seedMessage 给非开场独立 assistant 自动补一条正文为“继续”的 user；现有回执和事件断言多用普通发送样例 | **显式建模测试数据。** 玩家问答用例明确创建 user；无输入用例通过真实预约、共享执行与结算路径创建 Run，检查实际 entry 数量及角色序列。盘点遗留 fixture 调用，保留原用例想验证的历史；禁止通过批量放宽断言或只手工构造 SSE 证明服务端支持 |

## 实施接口和约束

1. **受理事务。** 复用既有 Run 表。在 modules/sessions 内复用登记 running Run 的单一实现，参数包括 sessionId、runId、预约 assistantEntryId、expectedTipEntryId、时间和经校验的许可。调用方可以同时提供一个带明确身份的玩家 entry；有 entry 时登记与追加在同一事务，返回追加后的 tip；无 entry 时返回事务实际读出的 tip。已存在的 beginRun 调用可薄封装到新实现，进入共享执行后不再重复传 userEntryId。内部受理只允许当前应用的持锁调用，现有公开 submit 输入结构不变。
2. **事件和回执。** 内部 ReadyNarrative 用一个可选关联消息事实表示零或一条，以此同时组装日志和 SSE。SDK/Server 的 run.created.messages 定义为 [] | [SavedUserMessage]；run.delta 的单模型消息元组不动。HTTP 的普通发送和普通再生继续返回成对的非空 userEntryId/userMessage。若共享受理回执需要表达空关联，使用两个分支让二者同时为 null 或同时有值；已有操作的响应保持精确原形。终态 savedMessageIds 继续列出本 Run 仍存在的真实消息。兼容时先更新 SDK 和作者订阅示例，再让任何未来操作对外发空数组。
3. **上下文与授权。** prepareContext 仍只接收 sessionId 作为业务参数，使用已有 permit 作执行控制。以 permit 对应的活动 Run 和首次 await 前捕获的原始历史判断本次是否已有普通消息，无需给调用方增加 mode、inputText 或上一轮 ID。current-tip + sourceHash 与许可身份检查继续防止摘要跨会话、跨执行误写。未绑定执行的 prepareContext 保持既有裁剪和摘要语义。nullable parent 的处理只涉及执行和模型后处理内部通路，状态查询 HTTP 仍要求合法目标 ID。
4. **再生资格。** 建议 Run 页增加可空的 regenerationTarget，值为 {runId, expectedAssistantEntryId, expectedTipEntryId}，由 SessionService 在与页面相同的读取事务内按当前会话全局最新 Run 求值，分页游标不会改变目标。空历史、活动 Run、开场、无可重放输入或物理链不符返回 null。普通已停止且只有 user 的 Run 仍可获得目标。具体再生请求复用同一判定，并按原有错误语义复查传入的期望值、角色和会话；读到目标不等于已获写许可。Web 菜单继续使用 runtime 暴露的 canRegenerate；SDK 取目标、提交和重连都共用服务端规则。
5. **验证入口。** 将现有闭包中实际由 submit、regenerate 共用的受理/启动逻辑整理为模块内可复用的有类型函数。函数级集成测试以同一入口和 SessionService、临时 SQLite、既有模型桩执行零关联分支。外部不增加测试路由，不通过发空用户文本触发。只有本次执行与目标无关的条件（单执行锁、实际 tip、预约 ID、状态、计量合法性）能放在共享层。

## 计划变更目录

标记均表示未来实施范围。下面“新增”指预计增加的实现或回归文件，本次调研实际交付的是文末两份 plan 文件。

```text
.
├── AGENTS.md、apps/{server,web}/AGENTS.md                 修改 · Run、摘要和事件契约
├── apps/server/src/
│   ├── modules/sessions/{repository,service}.ts           修改 · 预约及可选首条消息、摘要归属、再生资格投影
│   ├── modules/state/service.ts                           修改 · 用实际可空前驱准备模型状态更新
│   ├── usecases/narrative/
│   │   ├── admission.ts                                   新增 · 抽出 send/再生已共用的受理和启动控制
│   │   ├── {index,types,start,execute,events,regenerate}.ts 修改 · 零关联输入、实际 tip、兼容回执
│   │   ├── postprocess/{processor,state-update}.ts         修改 · 显式传递可空物理前驱
│   │   └── {admission.test,index.test,compaction.test,regenerate.test}.ts 新增首项、修改其余 · 生命周期和权限回归
│   ├── usecases/context/{prepare,stages/compact/plan}.ts   修改 · 活动执行的摘要所有者及历史边界
│   ├── usecases/context/prepare.test.ts                   修改 · 空历史、跨轮候选与既有捕获语义
│   ├── testing/run-fixtures.ts                            修改 · 如实创建历史消息
│   ├── modules/{sessions,state}/service.test.ts           修改 · 事务、查询和空前驱状态回归
│   ├── routes/{narrative,sessions-state}.test.ts          修改 · 公开发送、再生、运行页兼容
│   └── errors.ts                                          修改 · 通用持久化失败文案
├── packages/sr-sdk/src/{stage-contract.ts,stage/runtime.ts,stage/context.tsx}
│                                                          修改 · 事件、运行页、校准、能力 hook
├── apps/web/src/i18n/locales/errors.ts                    修改 · 通用文案的中英日翻译
├── apps/web/tests/stage-host.test.mjs、scripts/session-stage.test.mts
│                                                          修改 · 双路径受理、重连与再生资格
├── docs/runtime/{server-narrative,server-http,server-events,web-runtime}.md
│                                                          修改 · 正式运行行为及契约
├── docs/sdk/{02-session,03-events}.md                     修改 · 运行页及零条关联消息示例
└── plan/{叙事Run的user消息依赖整改方案,叙事Run的user消息依赖整改任务}.md
                                                           新增 · 本方案与实施清单
```

没有计划删除的文件。预设、会话设置、世界卡、数据库 DDL 和部署脚本均无本期变更。测试 fixture 的其他调用点按实际受影响的原场景逐个调整，具体断言以配套清单为准。

## 源码依据

- 受理、启动和结算可对照[普通提交和共享 begin](../apps/server/src/usecases/narrative/index.ts)、[执行类型](../apps/server/src/usecases/narrative/types.ts)、[启动](../apps/server/src/usecases/narrative/start.ts)及[执行器](../apps/server/src/usecases/narrative/execute.ts)。
- 跨轮摘要同时受三处约束，见[摘要准备](../apps/server/src/usecases/context/prepare.ts)、[服务层许可](../apps/server/src/modules/sessions/service.ts)及[仓储事务](../apps/server/src/modules/sessions/repository.ts)。历史角色判定和保护边界分别见[历史投影](../apps/server/src/usecases/context/stages/history/index.ts)及[裁剪计划](../apps/server/src/usecases/context/stages/compact/plan.ts)。
- SDK 对 messages[0] 和 canRegenerate 的依赖见[运行时](../packages/sr-sdk/src/stage/runtime.ts)，HTTP 回执和事件类型见[舞台契约](../packages/sr-sdk/src/stage-contract.ts)。测试中自动补玩家发言的位置见[历史 fixture](../apps/server/src/testing/run-fixtures.ts)。
