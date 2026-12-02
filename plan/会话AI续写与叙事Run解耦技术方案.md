# 会话 AI 续写与叙事 Run 解耦

本提案以当前工作树的数据库 v23、schemaVersion 4 叙事预设和平台 Composer 为基线。玩家可以在只有开场白时点「更多 → 续写」，得到一条单独显示的 AI 消息。每次续写创建新 Run，每次重新生成替换同一 Run 的回答。发送、续写和重新生成共享一次模型执行的受理、上下文准备、流式输出与结算。实施顺序和验收用例见[实施任务](会话AI续写与叙事Run解耦实施任务.md)。

## 玩家操作与资格

| 玩家所见的会话末尾 | 续写 | 重新生成 |
| --- | --- | --- |
| 作者开场白，含可见正文 | 从开场生成下一条 AI 消息 | 开场由作者提供，无再生目标 |
| 玩家问答或续写产生的 assistant，有完整或部分可见正文 | 从该条接着写 | 可重做最新、可重放的终态 Run |
| 末条普通消息是未获回复的 user | 等待该轮给出正文 | 可重试最新玩家轮，复用原输入 |
| 最新 assistant 只有推理、工具数据或空白正文 | 当前条目无续写目标 | 按该 Run 的重放资格判定 |
| 最新续写零输出停止，物理末端仍是来源段或摘要 | 玩家再次点续写可从同一来源创建新 Run | 点重新生成则重试刚停止的 Run |
| 空历史或会话尚未校准 | 无可提交的续写目标 | 校准后按服务端快照展示 |

“末条普通消息”指整条会话按 seq 倒序的第一条 message，可见正文按 `content.trim()` 判定。尾部摘要只参与物理父链；遇到无正文的普通消息即结束查找。运行中、正在受理、断线、正在帮答时，平台根据已知状态禁用冲突操作。其他窗口发起的操作由服务端锁裁决。续写全程允许原有草稿留在编辑器，草稿及期间的编辑均不提交或清空。空白发送仍走发送校验。

会话设置在叙事预设下方提供「续写提示词」。`runtimeConfig.continuationPrompt` 映射至 `sessions.runtime_config.continuation_prompt`。读旧 JSON 缺键和新会话默认值均为空串。输入按原字符串校验最多 2000 个 UTF-16 代码单元，纯空白归一为空串。PATCH 缺键保留已存值，显式空串清除。沿用差量保存、取消、会话写锁和提交后的 configuration.updated。创建会话使用默认值即可。默认提示词为「从上一段结束处接着写，只写新增内容，把玩家角色的下一步选择留给玩家。」自定义文本整体替代默认值。

## 从受理到落库

```mermaid
sequenceDiagram
    participant C as 平台 Composer 与 SDK
    participant N as 叙事用例
    participant S as 会话服务与 SQLite
    participant X as 上下文准备
    participant M as 模型
    C->>N: 续写，携带所见来源、末端和最新执行身份
    N->>S: 持锁复核目标，预约新 Run 和 assistant ID
    N-->>C: 202 回执与 run.created，关联玩家消息为空
    N->>X: sessionId、写许可及执行控制
    X->>S: 读取配置、活动执行和真实历史快照
    opt 需创建滚动摘要
        X->>M: 历史摘要请求
        X->>S: 核对 tip 和来源，摘要与用量写入当前 Run
    end
    X-->>N: 模型请求、实际父节点及已提交摘要回执
    N->>M: 叙事预设与本轮续写指令
    M-->>N: 本轮流式输出
    N->>S: 原子结算回复、状态、能力、计量与终态
    N-->>C: 解锁后发布能力、用量与终态事件
```

### 运行与消息的身份

| 事实 | 所有者及用途 |
| --- | --- |
| `runId`、预约的 `assistantEntryId` | Run 和本次执行的身份。重生成复用 runId，分配新 assistantEntryId。受理、停止、迟到结果和恢复均可在零条消息时识别执行。 |
| `tipEntryId` | 会话真实物理末端，可能是 assistant、user、摘要或 null。追加 entry、并发检查和继承状态均按它进行。 |
| `continuationOfEntryId` | 新 Run 的直接来源 assistant。持久保存，支持连续续写、查询和重放零输出轮。 |
| 本次关联的 user | 普通发送关联刚保存的玩家消息，普通再生关联原消息，续写及其再生关联零条。由同一个可空事实生成回执、日志和事件。 |

当前 `beginRun` 会先落一条 user，仓储把以 assistant 创建 Run 解释为开场；`executeNarrative` 用 user ID 兜底父节点。实施时将预约 running Run 与可选 user 追加放进同一同步事务。普通发送继续原子保存真实输入；无输入受理只插入 Run，返回实际 tip；开场继续原子创建完成态 Run 和初始化 assistant，只发 session.created。事务复核同会话、物理 tip、活动执行、预约 ID 唯一性、必要的产品目标及 permit 身份。异常回滚并释放锁，受理提交成功后才公布执行。有效模型取会话覆盖或当前叙事预设绑定，每次执行单独捕获。[叙事受理](../apps/server/src/usecases/narrative/index.ts) · [会话仓储](../apps/server/src/modules/sessions/repository.ts)

### HTTP、SSE 与读取契约

- 平台 Host 新增绑定当前会话的 `composer.continue`，转发至 `POST /api/v1/sessions/:id/narrative/runs/continue`。请求体严格接受 `expectedTipEntryId`、`expectedAssistantEntryId`（来源）、`expectedLatestRunId` 和 `expectedLatestAssistantEntryId`（最新 Run 预约的执行 ID）。四者取自同一快照。最后两者分别识别零输出的新 Run，以及同一空 Run 再生后再次零输出、runId 和 tip 都没变化的情形。沿用 session access、shutdown、会话/世界互斥与既有冲突错误。版本过期返回 409 TIP_CONFLICT，当前来源不合格返回 409 INVALID_CONTINUATION_TARGET。客户端冲突后刷新目标，由玩家再次触发。
- Run 页在与 items 相同的读取事务内返回会话级可空目标。`continuationTarget` 直接包含上述四个请求字段；`regenerationTarget` 包含 `runId, expectedAssistantEntryId, expectedTipEntryId`。最新 Run 取全会话最大 page_key，来源按全会话物理历史求值。翻页游标只影响 items。活动叙事期间目标均为空。单 Run 和列表项均公开 `continuationOfEntryId: string | null`。读端和受理/再生事务共用目标计算与验证规则。
- 202 共用 `runId, assistantEntryId, tipEntryId, deletedMessageIds`。类型联合约束 `userEntryId/userMessage` 同时有值或同时为 null。发送和普通再生保留现有非空回执。Server 与 SDK 的 `run.created.messages` 同步改为 `[] | [SavedUserMessage]`。日志记录同一关联事实，`run.delta.messages` 继续表示模型输出。终态 `savedMessageIds` 只列本轮真实普通消息，允许空数组。停止仍精确绑定 Run 和预约 assistant ID。[启动事件](../apps/server/src/usecases/narrative/events.ts) · [SDK 契约](../packages/sr-sdk/src/stage-contract.ts)

### 数据与升级

提议 v24 在 `runs` 追加可空 TEXT 列 `continuation_of_entry_id`。旧行和开场、普通发送都取 NULL。创建续写时事务校验来源所属会话、角色、正文及其在物理链的位置。普通玩家轮以真实 user 作为重放依据，续写轮以该列作为重放依据，两者都缺失时不给出重放目标。运行查询不需要推测历史 Run 的类型。会话提示词随既有 JSON 编解码。

建议使用共享 Server 的**启动事务升级**，覆盖源码、Linux、Desktop 和 Android。新库建 v24；精确 v23 校验 application_id 和全量旧结构后加列；精确 v22 先执行现有 VN 状态转换，再依次走到 v24。并发打开时在 BEGIN IMMEDIATE 内重读版本。迁移后比对 v24 完整结构和数据版本，失败回滚；再次打开 v24 只校验。新建与 ALTER 路径复用同一条加列 SQL 构造基准结构。v21→v22 离线升级函数目前依赖全局 expectedSchema，实施时显式绑定 v22 参照表定义与最终校验，防止新版本的 runs 列破坏历史命令。v19→20、v20→21、v21→22 的命令各自停在原目标版本。部署文档说明停服备份和回退时配套恢复数据根。[当前精确结构校验和升级入口](../apps/server/src/infrastructure/database/connection.ts)

## 上下文、摘要与状态

1. **同步捕获。** `prepareContext` 的业务输入只有 sessionId。通过已有运行许可及 SessionService 读取对应活动 Run 的来源、叙事预设、有效模型、会话指令、真实历史和物理 tip 状态，在首次 await 前冻结。无许可的独立准备沿用现有行为。真实待答 user 才投影入 `user.input`；assistant 尾或空历史跳过 userInput 节点。保留现有 EJS 语义，同一变量可出现零至多次。玩家角色身份始终可用。[上下文捕获](../apps/server/src/usecases/context/capture.ts) · [提示词参与规则](../apps/server/src/usecases/context/lib/preset-prompts.ts)
2. **模型请求。** 仅有已持久续写来源的执行，在每个候选开头加入一条 system 指令，默认或自定义纯文本只出现一次。按实际文本和消息开销计入 systemBytes、token 估算和无正文诊断。字符串中的 EJS、宏和世界书关键词按字面处理。材料激活扫描、历史旁注、摘要请求、帮答、普通发送及其再生均使用各自既有数据。保留预设节点相对顺序和输出协议，主调用走既有 Pi 顺序检查与错误处理。[候选组装](../apps/server/src/usecases/context/stages/assemble/index.ts) · [Pi 适配器](../apps/server/src/infrastructure/model/adapters/pi/client.ts)
3. **保留续写来源。** 在未裁剪历史上找到来源 assistant 所属完整 Run，所有滑窗候选、旧摘要复用边界和滚动摘要覆盖使用同一保护起点。已有待答 user 仍额外保护其整轮；续写来源轮计入最近五个历史 Run，一轮仅计一次。滑窗和滚动摘要到达容量上限时分别使用现有 CONTEXT_BUDGET_EXCEEDED 和 SUMMARY_CAPACITY_EXCEEDED，避免送出遗漏来源正文的请求。[裁剪与保护边界](../apps/server/src/usecases/context/stages/compact/plan.ts)
4. **摘要的物理父节点与计量。** 提交时复核捕获 tip 和整段历史 sourceHash，摘要的 parentId 是该 tip。有许可时摘要及 `metrics.summaries[entryId]` 归当前执行 Run。首次跨 Run 写入要求同会话、当前许可对象、活动执行身份、目标 Run 尚无 entry、前驱正是捕获 tip，续写来源仍是最后普通消息；已有本轮摘要则按同轮规则追加。无许可的已有路径只允许同轮追加并走外部写锁检查。例如 R1 的 A1 后有 S1，R2 从 A1 续写并产生 S2，则 S2.parent=S1，S2.runId=R2，A2.parent=S2。持久化与计量同事务，摘要失败或取消无计量；提交后再取消或模型失败，保留 S2 及其用量。[准备与回执](../apps/server/src/usecases/context/prepare.ts) · [写许可](../apps/server/src/modules/sessions/service.ts)
5. **输出结算。** 初始 parent 取受理事务的可空物理 tip，准备成功或已提交摘要后使用实际回执，早期准备失败沿用已知前驱。空历史的内部无输入执行允许 parent=null，状态处理读取空继承视图并按已捕获根授权。公开续写仍须有来源正文。状态、行动建议、角色立绘、VN、激活结果和主用量按现有规则归本次 Run；成功事务和释放许可后发布。部分公开输出按既有停止原因保存 partial，纯推理/工具沿用现有策略，零公开输出只收尾 Run。重启恢复和旧执行迟到的 stop/delta 继续按执行身份处理。[结算](../apps/server/src/usecases/narrative/execute.ts) · [状态继承](../apps/server/src/modules/state/service.ts)

## 再生、重连与阅读

再生仅重做会话最新终态 Run。事务核对三项期望标识；玩家轮验证原 user，续写轮验证持久来源。已有输出时，校验删去预约 assistant 后的链上最后普通消息与原来源一致，再删除旧段、重连后继摘要、清空本轮旧能力与主用量并预约新 assistant。无输出时允许物理 tip 在来源 Run 或当前 Run 的成功摘要。保留成功摘要、原 runId、分页位置、来源段及原段状态；重新捕获最新会话配置生成。删除与继承状态差异按现有次序发布。开场、历史 Run、失效来源、已被换掉的预约 ID 均拒绝。较新空 Run 同样遮住旧 Run 的再生入口。[再生事务](../apps/server/src/usecases/narrative/regenerate.ts)

SDK 用 runId 与 assistantEntryId 建立生成态，用可空的真实关联消息 ID 清空建议和立绘。HTTP 回执与 SSE 走同一幂等逻辑，终态先到时迟到的启动或回执不能复活该执行。重连、终态与 409 后重新读取运行页，校准时以请求修订号拒绝迟到结果，点击提交所见快照；跨窗口仍由服务端最终裁决。WorldStory 依预约 assistant ID 显示流式位置、按消息 ID 呈现独立段，复用当前 Markdown 正文渲染。VN 继续扫描已结算的实际 assistant；空运行无新正文或能力气泡。菜单、错误提示和设置同步中英日文案。向作者公开更新后的只读目标、Run 字段和可为空的事件示例，平台操作复用绑定 Host 的权限。[Stage 运行态](../packages/sr-sdk/src/stage/runtime.ts) · [官方正文视图](../data/components/sillyrealms/stage-components/WorldStory.tsx)

## 计划变更目录

以下是未来实施范围。末尾 plan 分支列出本次合并的文档交付。

```text
.
├── AGENTS.md、apps/{server,web}/AGENTS.md                    修改 · 运行、上下文、数据版本和客户端约束
├── apps/server/src/
│   ├── infrastructure/database/schema-v24.ts                  新增 · 来源列及 v24 基准结构
│   ├── infrastructure/database/{connection,connection.test}.ts 修改 · 精确版本升级、回滚与旧命令兼容
│   ├── modules/sessions/{schema,types,repository,run,service}.ts 修改 · 配置、预约、来源、目标、摘要与再生
│   ├── modules/{sessions,state}/service.test.ts                修改 · 事务与状态前驱验收
│   ├── modules/state/service.ts、errors.ts                     修改 · 可空前驱与通用错误文本
│   ├── routes/narrative.ts、routes/{narrative,sessions-state}.test.ts 修改 · continue、查询及配置契约
│   ├── usecases/narrative/{index,types,start,execute,events,regenerate}.ts 修改 · 共享执行与重放
│   ├── usecases/narrative/postprocess/{processor,state-update}.ts 修改 · 可空前驱
│   ├── usecases/narrative/continue.test.ts                    新增 · 真正无玩家输入的执行与竞争
│   ├── usecases/narrative/{index,compaction,regenerate}.test.ts 修改 · 兼容、跨轮计量和重试
│   ├── usecases/context/{capture,types,prepare,prepare.test}.ts 修改 · 同步快照、来源回执与测试
│   ├── usecases/context/stages/{compact/plan,assemble/index}.ts 修改 · 来源保护与提示词预算
│   └── testing/run-fixtures.ts                                修改 · 明确创建玩家轮或无输入轮
├── packages/sr-sdk/src/{stage-contract.ts,stage/runtime.ts,stage/context.tsx} 修改 · 类型、校准与能力订阅
├── apps/web/
│   ├── src/features/sessions/{types.ts,SessionConfiguration.tsx,SessionSettingsDialog.tsx} 修改 · 会话续写提示词
│   ├── src/features/sessions/{ComposerMoreMenu.tsx,session-error-notices.ts} 修改 · 续写操作与失败反馈
│   ├── src/{frame/PlatformComposer.tsx,stage-host/commands.ts,i18n/locales/{sessions,errors}.ts} 修改 · Host、草稿与三语文案
│   └── tests/{stage-host,stage-frame}.test.mjs                 修改 · 菜单、草稿和执行竞态
├── scripts/session-stage.test.mts                             修改 · 正文、VN、能力与独立消息回放
├── docs/runtime/{server-http,server-events,server-narrative,web-runtime,local-development}.md 修改 · 实现时同步正式契约
├── docs/sdk/{02-session,03-events}.md、deploy/README.md        修改 · 作者示例和 v24 升级
└── plan/
    ├── 会话AI续写与叙事Run解耦技术方案.md、会话AI续写与叙事Run解耦实施任务.md  新增 · 合并交付
    ├── 会话续写设计方案.md、会话续写实施任务.md                  删除 · 旧续写提案
    └── 叙事Run的user消息依赖整改方案.md、叙事Run的user消息依赖整改任务.md 删除 · 旧基础整改提案
```
