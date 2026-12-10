# 叙事运行时切换至 Pi Agent

**建议将发送和重生成统一交给 `domains/agent`。** 一个 SR Session 代表一段持续的故事，一个 Run 代表一个玩家回合，一次发送或重生成创建一个短生命周期的 Pi 执行。Pi 在这次执行中驱动模型和工具，SR 决定本轮看见哪些剧情、哪些内容对玩家可见、什么时候提交。工具集为空自然退化为单次正文请求。作者开场继续由创建会话的事务生成。

## Pi 的适配结论

当前 Server 使用 `@earendil-works/pi-ai@1.5.0`。`@earendil-works/pi-agent-core@1.5.0` 精确依赖同版本的 pi-ai。建议采用低层 `runAgentLoop(prompts, context, config, emit, signal, streamFn)`。每次使用局部消息数组和显式的 streamFn，避免常驻 Agent 的历史与数据库的重生成或裁剪发生分叉。

在仓库外的临时目录，以实际 1.5.0 循环和进程内模型流替身验证了下列行为。测试材料包含位于 user 之后的 system 节点。

| 输入 | 实际模型请求 | 实际工具执行 | 观察结果 |
| --- | ---: | ---: | --- |
| 空工具，返回正文 | 1 | 0 | 首请求保留 system、user、system 原序 |
| 声明只读工具，模型先调用，再回答 | 2 | 1 | 第二次请求携带前一条 assistant 与同一 call ID 的 toolResult |
| 空工具，模型仍返回工具调用，finishTurn 要求结束 | 1 | 0 | 循环结束；SR 可以把该尝试结算为 tool_execution_unsupported |

实验验证了 SDK 边界。供应商实际接受哪些消息位置、工具声明和推理参数，仍由具体路由决定。参考 [Pi Agent Core 1.5.0 发布包](https://www.npmjs.com/package/@earendil-works/pi-agent-core/v/1.5.0)。

## 七项接入决定

### 1. 存储与数据库

**对接现有 SQLite，由 SessionService 统一写入。** 当前 sessions、runs、entries 已共同表达 tip、page key、状态快照、材料、摘要和一次终态。把同一段剧情再写入 Agent 文件或独立数据库会引入两个写入顺序，重生成和崩溃恢复都将需要跨库协调。Pi 执行只持有本次尝试的临时 transcript。当前恢复策略在独占启动时收尾中断 Run；此语义与按尝试创建循环一致。

零工具及限于本轮的只读工具，无须为了接入 Pi 新建表。每次真正发出的正文或工具续调请求各有 requestId，计入现有 main.requests，成功的滚动摘要仍按摘要条目单独入账。请求是否发出由 streamFn 记录，无法确认的用量保存 null。现有 main.context 只能描述一个请求，必须引用与其组成实际对应的 requestId；首版只掌握首请求组成时就关联首请求。若产品要求跨重启续跑、有副作用的工具或逐步审计，需要另行建立同库、按 executionId 和 callId 记录的操作与回执，再定义恢复和撤销语义。[存储实现](../apps/server/src/domains/sessions/repository.ts) · [请求计量约束](../apps/server/src/domains/sessions/schema.ts)

### 2. Context 接入

**沿用 SR 的上下文编译，在 Pi 边界转换有序消息。** 每次受理后只调用一次 prepareContext(sessionId, 执行控制)，同步捕获世界、玩家、前驱窗口、三层状态、预设、模型及语言。使用原有激活、隔离 EJS、滑窗或滚动摘要、预算校验和 checkpoint 提交。上下文失败沿用其 parentEntryId 和已提交摘要回执，结束本轮。

首请求将编译完成的消息整体作为 Pi 的初始 prompts，AgentContext.messages 为空。不要再追加 input.text，也不要合并或移动 system 节点。低层 runAgentLoop 对初始消息也发送 message_start/end，适配器须忽略历史回放事件。convertToLlm 只负责类型投影。工具续调保留 SDK 原生内容块、签名及配对结果，不能从面向舞台的 ModelSnapshot 反推。每次发请求前对实际上下文做预算检查，含工具声明、参数和回执。首步支持工具时，应先将声明开销计入首轮裁剪，再用最终请求复核；续调若超限，按现有 context_budget_exceeded 停止。避免再次触发 EJS、关键词扫描或提交第二个剧情 checkpoint。[上下文入口](../apps/server/src/domains/context/prepare.ts) · [有序组装](../apps/server/src/domains/context/stages/assemble/index.ts)

### 3. Session 配置

**Session 提供这段故事的配置，入口统一使用 Agent。** 保留 narrativePresetId、可空 apiModelConfigId、worldId 和 userCharacterId 的既有含义。fontSize 属于舞台，replyAssistGoal 属于会话设置，均不自动加入正文提示。不引入 model/agent 模式开关。受理时解析绑定，首次 await 前完成本次有效参数快照。明确区分用于本次执行的内存快照与现有 runs.context_config_json 持久字段，后者目前只含 ID、策略及模型限额。

首期产品未声明具体工具，默认工具集为空。有明确用途的生产工具再由宿主注册并按世界授权装配；模型不能提交 sessionId 或 worldId 自选绑定。本次闭环验收使用测试注入的只读工具。若产品以后允许玩家调整工具集，持久化的是选择和引用，由本轮受理解析为可执行能力。[会话配置](../apps/server/src/domains/sessions/schema.ts) · [快照捕获](../apps/server/src/domains/context/stages/capture/index.ts)

### 4. 事件与可见输出

| 发生时刻 | SR 的处理 |
| --- | --- |
| 用户和 Run 受理并提交 | 发布一次 run.created。Pi 的 agent_start 仅代表开始驱动 |
| 摘要开始、摘要提交 | 由 context 进度映射至 run.summarizing、run.summarized |
| 空工具模型输出 | 保留 run.delta 增量与最终替换快照。仅映射本次生成的数据 |
| 启用工具、某一步可能先输出文字再调用工具 | 先缓冲该步。工具步骤留在执行 transcript，最终正文发给舞台。代价是工具模式下首次可见正文可能延迟。每个真实模型请求仍分别计量 |
| 收到 Pi agent_end | 归一化结果，检查取消和当前执行身份，进入 SR 事务 |
| 终态事务完成 | 释放 permit，再发布激活通知、一次 run.usage 和唯一终态。SSE 断连只移除订阅 |

停止须同时匹配 runId 和 assistantEntryId。向模型及工具传递同一 AbortSignal，保留已确认的部分正文，丢弃上次尝试的迟到结果。适配器和工具边界要能在不合作的 provider 或工具上本地结束等待，终态后禁止再发布。工具步骤中的草稿不能因中途取消而变成已完成剧情；若启用工具且最终步骤尚未定性，只保留已确认为玩家正文的部分。真实存储失败走原补偿及关闭准入流程。[现有结算](../apps/server/src/domains/narrative/execute.ts) · [事件协议](../docs/runtime/server-events.md)

### 5. 模型配置与调用

**复用现有模型目录、凭据服务和 Pi 请求选项。** 选择顺序为会话显式模型、当前叙事预设绑定；按 text-generation 和精确 provider/model 校验。把 thinking、采样、输出上限和凭据引用捕获在本次执行内。实际凭据按需读取、取消和释放。摘要仍是一次独立的模型请求，与主循环共享冻结配置及凭据。保留显式零值、路由特例、provider 原始 usage 探针和诊断脱敏。

Pi 适配器应在归一化业务事件之前分出原生 SDK 流，供 Agent 直接消费。共享 SDK 模型解析、消息转换、request-options、错误分类和 PiContent，避免“公开 ModelEvent → 伪造 SDK 消息 → 再解码”的往返。流开启处标记每个真实请求，即使首个 token 前失败也能准确计量。设置硬性请求次数和工具调用数上限；空工具首轮收到意外 tool call 时要求结束并保留错误原因，防止默认的未知工具回执触发额外计费。工具步骤接近上限时在下一次请求前停止；多调用批次应逐项检查工具限额。生产启用工具前验证该路由确实能使用工具；仅列入文本模型目录不足以证明这一点。[Pi 模型适配器](../apps/server/src/infrastructure/model/adapters/pi/client.ts) · [参数决策](../apps/server/src/infrastructure/model/adapters/pi/request-options.ts)

### 6. 重生成

**保留逻辑 Run，原子替换执行尝试，创建新的 Pi 循环。** 按 sessionId 选最新可再生 Run，作者开场无玩家输入，不能再生。拿到写许可后，事务内复核 page key 和执行身份，保留原 userEntryId、runId 及首条输出前的成功摘要；删除旧材料、旧输出、后续摘要和相应计量，重置 main、插件 Run 记录以及 checkpoint，从前驱复制状态并分配新的 assistantEntryId。按当前会话与预设重新捕获配置，再走与发送相同的准备和执行入口。

Pi 的 continue 适用于已有执行 transcript 的续调。重生成要从数据库修复后的 tip 构造新 transcript，不能把旧工具回执、上次输出或旧的取消信号带回来。旧 stop 和迟到完成都必须通过新执行身份检查。只读工具可以重新查询本次冻结数据；带外部副作用的工具需要单独决定幂等与补偿。[重生成编排](../apps/server/src/domains/narrative/regenerate.ts) · [Run 替换事务](../apps/server/src/domains/sessions/repository.ts)

### 7. 世界书与角色加载

**首期保留确定性激活，避免把必需资料改为让模型猜测何时检索。** 常驻条目仍交由预设 EJS。on_mention 按最近两条真实对白（通常是上一条对白和当前玩家输入）计算，保留启用状态、never、any/all、排除词、顺序及大小写语义。动态角色和世界书条目按共享顺序排列，在最终保留窗口以 materialId 去重；窗口裁掉旧快照后，本轮命中的资料会重新补入并纳入预算。

应保留两个结果的区别。activation 表示本轮规则命中的 ID，loadedMaterials 表示实际新增进窗口的资料快照；命中已在窗口中的条目时，前者包含它，后者不重复写入。有可见正文的结算才提交新增材料。Pi 的推理、工具结果、摘要或同轮中间对白均不触发二次激活。

可选的按需资料查询只适合作者明确允许模型主动发现的额外内容。先用真实世界测量漏召回、每轮资料 token 和正文连贯性，再决定是否扩展卡协议与工具。若引入，区分“规则命中”和“模型主动读取”，并为可发现范围、never 条目、模板作用域和快照生命周期定义契约。[激活选择](../apps/server/src/domains/context/stages/activation/index.ts) · [窗口去重与回补](../apps/server/src/domains/context/stages/compact/index.ts)

## 计划变更文件目录

以下为计划范围。迁移时按职责移动已有实现，保留同一套准入、锁与终态维护。

```text
.
├── AGENTS.md                                      修改，记录唯一叙事运行时
├── pnpm-lock.yaml                                 修改，锁定 Pi Agent 及配套 SDK
├── apps/server/
│   ├── AGENTS.md、eslint.config.mjs、package.json  修改，声明依赖与域/SDK 边界
│   └── src/
│       ├── app/usecases.ts                        修改，装配唯一 Agent 执行入口
│       ├── domains/
│       │   ├── agent/
│       │   │   ├── index.ts、types.ts              新增，由现有受理、停止和生命周期接口迁入
│       │   │   ├── start.ts、regenerate.ts         迁入，准备上下文及重建尝试
│       │   │   ├── execute.ts、events.ts           迁入并修改，消费 Agent 输出并结算
│       │   │   └── execution.test.ts              新增，验证生产装配、双步执行与失败
│       │   ├── narrative/
│       │   │   ├── routes.ts、narrative-query.ts   保留传输和查询投影，调整引用
│       │   │   ├── index.ts、types.ts、start.ts、execute.ts、events.ts、regenerate.ts
│       │   │   │                                  删除已迁出的执行职责，调整公开查询入口
│       │   │   └── model-call.ts                   删除旧主生成驱动，共享映射归入适配器
│       │   └── context/
│       │       ├── types.ts、prepare.ts             按工具声明开销扩展预算契约
│       │       └── stages/compact/                 修改首步预留和最终上下文复核
│       ├── infrastructure/model/
│       │   ├── agent.ts                            新增，SDK 无关的执行输入、事件和结果
│       │   └── adapters/pi/
│       │       ├── agent.ts、agent.test.ts          新增，Pi 循环、逐请求计量和适配测试
│       │       └── client.ts                       修改，复用原生模型流及参数映射
│       └── testing/                                修改受影响的夹具与架构约束测试
└── docs/runtime/
    ├── server-narrative.md                         修改，记录执行、上下文与重生成契约
    └── server-events.md                            修改，记录步骤输出与已提交终态
```

现有叙事函数测试随迁移调整引用。首期沿用 sessions 的表和公开写入方法。生产工具、Web 工具面板、插件工具协议、独立 Agent 会话 API 均可以在有具体需求时单独设计。实施顺序及验收见[实施任务](./叙事运行时切换至PiAgent实施任务.md)。
