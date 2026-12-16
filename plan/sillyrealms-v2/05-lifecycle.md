# 阶段 05　生命周期、事件与整轮用量

[总览](README.md) · [任务清单](05-tasks.md) · [下一阶段](06-standalone.md)

**前置**　04 多次工具续调通过。**交付**　把 01 已有的终态判定、进程内通知、取消与已知用量接入持久事件和恢复流程。在 02 已有的终态事务中增加结束事件写入，支持重启后查询完整性和审计。保留原始 Pi 事件收集器，不在 SSE 或事件回放里执行第二次结算。

## 一、四个执行状态

```mermaid
stateDiagram-v2
  [*] --> running
  running --> completed: 成功且工具链完整
  running --> failed: 异常或中断
  running --> cancelled: 取消确认
```

解析、准备上下文、推理、执行工具、等待取消和结算都是运行中的步骤。它们可通过事件观察，不再逐个增加 Run.status。所有终态使用同一事务，仅当状态仍为 running 时允许提交。取消命令若先被确认，停止新外部调用并通知当前 Provider、模板、工具与 Pi，按已知结果收尾为 cancelled。成功先提交时取消返回已有终态。重复命令不得再次计费。

Pi 的 `agent_end` 仅表示循环不再产生新事件。Runtime 等待循环和已注册的异步处理完成，再检查最后的 stopReason、异常、取消意图、工具配对和存储结果。失败、中止、结果未决或不完整的工具链不能推进 head。即使事件回调抛错而没有收到 agent_end，也走同一终态处理。

## 二、整轮 Usage 从哪里来

### Pi 的统计口径

[Pi AI](https://github.com/earendil-works/pi/blob/v1.5.0/packages/ai/src/types.ts) 将供应商响应归一化为 Usage，按模型价格估算费用，服务商提供实际总费用时优先采用报告值。[Pi Coding Agent 的 getSessionStats](https://github.com/earendil-works/pi/blob/v1.5.0/packages/coding-agent/src/core/agent-session.ts#L3999) 扫描整个会话的 getEntries()，包括其他分支、已压缩的原始消息、工具、压缩、分支摘要和独立 usage 记录。当前上下文占用另算。

Server 在每个 Run 上使用原生 `Usage | null`。合并语义参照 [Pi 的 combineUsage](https://github.com/earendil-works/pi/blob/v1.5.0/packages/coding-agent/src/core/usage-totals.ts)，不引入 Coding Agent 依赖。

| 原生字段 | 语义和合并方法 |
| --- | --- |
| input、output | 普通输入、输出各自相加 |
| cacheRead、cacheWrite | 缓存读取和写入单独相加 |
| reasoning、cacheWrite1h | 分别属于 output、cacheWrite。只合计有报告的部分，全部缺失时省略。不得再加到总量 |
| totalTokens | 逐条加原生 totalTokens。Pi 会话统计的 tokens.total 则按 input + output + cacheRead + cacheWrite 计算。保留原始差异，不用窗口估算覆盖响应 |
| cost.input、cost.output、cost.cacheRead、cost.cacheWrite | 累加 Pi 在调用时给出的对应分项，按相同计价单位合并，不按新价格重算历史 |
| cost.total | 累加各条总价。供应商账单可能与目录估价分项之和不同 |
| cost.totalFromProvider | 有计量且所有参与合并的费用均由供应商报告时才为 true。缺省按 false 处理。估价不能当作实际扣费 |

### Server 的计量边界

仅检查 **当前 runId 新产生的记录**。使用稳定 Entry ID 防止事件重复投递。相同参数的两次真实工具调用有各自的记录，分别处理。

| 计量来源 | 本 Run 如何处理 |
| --- | --- |
| 本次模型生成的 AssistantMessage.usage | 每条最终响应计一次，包括有真实用量的错误或取消响应 |
| ToolResultMessage.usage | 仅计工具自身独立消耗。未填即无该项，不能按结果文本估算 |
| 新增 CompactionEntry.usage | 仅计直接归属本 Run 的压缩消耗。04 本地节选无此项 |
| 独立执行的建议、状态、记忆、摘要或其他子 Agent | 各自 Run 结算。父级的工具结果、压缩记录及 data 均不得重复带入子 Run 用量 |
| 历史、模板示例、提示词、旧摘要、流增量、重复结束事件、回放 | 不参与合并。历史重新送模产生的输入消耗已计入新响应 |

Pi 的 branch_summary 与独立 usage Entry 不属于首版存储类型。引入新的付费操作前必须明确归属，不能凭事件或无来源的小计补账。

### 缺失、失败与最终提交

1. 每次实际发起模型调用前持久记录 model.started 及轮序号，完成时把对应助手 Entry 与 model.ended 关联，标明是否有可信计量。工具边界同理。恢复时用这些事实识别未闭合调用。不能只看消息里的零值，Pi 为异常合成的空用量不证明免费。
2. 终态事件的 `data.usageStatus` 表示统计完整性，查询时随 Run 返回。它与 `Run.data` 无关，也不在 Pi Usage 内增加 partial 字段。终态事件与 Run 同期保留，清理流增量不能删除这份判定。运行中的 usage 尚未结算，临时小计只能从已完成记录派生。
3. 在同一事务中以完整集合的计算结果覆盖写入 usage、status、completedAt、error，成功时推进 head，追加唯一终态事件。重复处理不累加旧值。查询累计费用只读取各 Run 合计，不能再加原始 Entry。首版不提供每次出网的原始报文与账单对账。

| usageStatus | Run.usage | 判定 |
| --- | --- | --- |
| complete | 完整 Usage | 所有应计来源都有可信用量。确认未发生消耗时写全零。目录估价有明确依据时可完整统计，仍须标明费用来源 |
| partial | 已知小计 | 部分调用有计量，另有未闭合调用、缺失的用量或缺少计价依据。保留已知 Token，不将未知费用解释为免费 |
| unknown | null | 已尝试产生消耗，但没有任何可信计量 |

### 数值验收

| 用例 | 预期 |
| --- | --- |
| 助手输入 120 + 180，输出 10 + 20，reasoning 5 已包含在输出，缓存为零 | 330 Token。重复通知、翻页、回放和修改 data 后不变 |
| 第二次请求已发出却缺少计量 | 只保存 130，状态 partial。若第一次也无计量则为 null、unknown |
| input 60、output 15、reasoning 5、cacheRead 80、cacheWrite 5、cacheWrite1h 2、totalTokens 160 | 总量 160，两个子集只做明细。再加一条四项相同、原生 totalTokens 为 161 的夹具，预期合计 321，reasoning 10、cacheWrite1h 4 |
| 费用分项合计 0.12，供应商报告 0.10，再加一次目录估价 0.05 | cost.total 为 0.15，totalFromProvider 为 false，核对小数时允许浮点误差 |
| 两条助手 150、160，工具自带 10，旧历史带 90，04 本地节选，独立摘要 Run 30 | 主 Run 为 320，摘要 Run 为 30，本次两者合计 350。复用节选不新增费用 |
| 在上述主线回退后新分支生成 50 | 新分支只显示新历史。原主 Run 的 320 仍在 Thread 统计中，Thread 累计 370。另计无 Thread 的摘要后，三次执行合计 400。旧历史的 90 是传入的上下文夹具，不属于这个 Thread 的运行记录 |

**参考实验**　Pi 1.5.0 内存会话中，两条助手与工具合计 320，追加带 30 用量的 compaction 后为 350，从原用户消息另开分支生成 50 后为 400。此时 getBranch() 有 2 条，getEntries() 有 6 条。该实验验证 Pi 会话统计。上表的 Server 用例把 30 归给独立摘要 Run，仍需实施后验证。

## 三、事件、审计与可见性

本阶段为可恢复的 SSE 增加 `events`。offset 是全局事件游标，runId 可空，runSeq 是单次执行内的事件顺序，另存 type、time、公开 data 和目标引用。运行事实与对应事件同事务发布。审计复用事件里的配置变更、工具状态、分支操作、取消和恢复记录。首版不另建常驻消费者和审计账本。

| 事件 | 含义 |
| --- | --- |
| run.created、context.built、tools.bound | 受理、上下文及能力摘要 |
| model.started、text.delta、thinking.delta、model.ended | 当前 Pi 轮序号、可见增量、停止原因，模型开始结束只作为进度信号 |
| tool.started、tool.ended | 助手 Entry 引用、callId、结果和耗时，实际内容以消息为准 |
| context.compacted | 压缩边界和预算摘要 |
| run.cancelling、run.completed、run.failed、run.cancelled | 取消意图和唯一终态。终态引用 runId 与用量完整性 |
| data.changed、thread.head.changed | 独立的数据变更通知，终态后仍可发生，不改写原有 Run 终态 |

公开内容先保存再通知。流增量可合并，不重复当 Entry。供应商明确可见的思考块才对外显示，不能判定时等块结束再发布。隐藏、删节内容、协议签名、凭据和异常原文不进入公开流、日志、模板或可搜索历史。Pi 续调需要的协议字段由适配器在内部保留，公开视图按需裁剪。

## 四、异常与恢复

- 启动独占写入后先检查 running 记录。已有取消意图则归入取消，其他中断标失败。根据已落库的计量来源、未闭合的 Pi 轮和工具事件重算已知量，未确认费用按上文处理。禁止仅凭最后一条消息自动重发。恢复失败停止受理。
- 主动停机先停止受理、取消活动 Run、限时等待清理，再释放持久层。写入故障时停止新的外部调用，无法完成事务时不能承诺成功。工具副作用未知时只记录并核对。
- SSE 断开不会被解释为取消。Stage 退出由 Host 执行 10 的关闭流程，Server 不自行派生后台任务。

## 五、写入顺序与进程中断矩阵

活动 Run 只由当前运行进程处理。内部事件接收器先按业务事实与对应事件一同提交，再唤醒观察者。offset 由持久层分配，单 Run 内 runSeq 唯一。终态条件更新失败时重新读取原终态，不再次发布。订阅者错误不能撤销已提交记录。

```mermaid
sequenceDiagram
  participant P as Pi 循环
  participant R as Runtime
  participant D as SQLite
  participant H as 订阅者
  P->>R: 完整助手响应
  R->>D: 一次提交 Entry 与对应完成事件
  D-->>R: 已提交
  R-->>H: 按 offset 通知
  P->>R: 循环结束
  R->>D: 终态、usage、成功 head 与终态事件
  D-->>R: 已提交
  R-->>H: 通知可重新查询
```

| 断点 | 重启后可证明的事实 | 必须避免 |
| --- | --- | --- |
| 受理事务尚未提交 | 没有可见 Run，原键可重新核查 | 客户端因一次查询未命中立即另起键 |
| 已受理，外部操作都未开始 | 失败或已确认取消，确认未消耗时写零 | 推进 head |
| 已记模型开始，尚无最终消息 | 无法证明是否实际计费，unknown 或 partial | 重新出网、将暂态正文作为成功回答 |
| 助手已保存，工具没有完成证据 | 保留意图和已知模型用量。可证明未执行与结果不明分别标注 | 自动重做文件写入或其他副作用 |
| 工具结果已落库，下一次模型未结束 | 结果保留，统计可确认部分 | 再次记入工具结果或重跑续调 |
| 最后回答已存但终态事务未提交 | 使用统一的中断失败规则，回答可审计，head 保持原值 | 推测一次未提交成功 |
| 终态提交后通知丢失 | 查询得到原终态、原 offset 和原合计，回放恢复 | 重建第二个终态事件 |

同一请求完成前后分别注入取消。先持久确认的取消意图优先，成功事务先提交时返回已有成功。中断演练通过进程边界与受控测试夹具完成，不在真实付费或外部写操作上制造失败。审计记录可公开错误码、来源 ID、时间和耗时。密钥、私有工具详情及未授权公开的思考块不得混入事件。

## 六、计划文件树与验收

```text
新增  src/agent/runtime/recover.ts                         重启时恢复活动执行
新增  src/agent/events/{protocol,dispatch,visibility}.ts   运行及数据事件、公开视图
新增  src/infrastructure/sqlite/events.ts                   顺序写入和回放
新增  test/{recovery,events}.test.ts                       事件与故障注入
修改  test/{cancel,usage}.test.ts                         增加跨进程取消与核账对照
修改  examples/interactive.ts                             查看进度、取消和结算
修改  src/agent/usage/aggregate.ts                          扩展 01 的聚合函数，判定统计完整性
修改  src/agent/runtime/{run,collect,cancel,finalize}.ts、src/app/core.ts  持久化通知、取消与最终事务
修改  src/infrastructure/sqlite/{schema,ledger}.ts          增加事件存储，原子更新 Run
修改  src/infrastructure/pi/translate.ts、/docs/runtime/agent-server.md  可见性与统计口径
删除  无
```

在受理、第一次响应、工具意图、工具返回、第二次推理中途及最终提交后分别中断进程。核对终态唯一、无重复费用、无工具重放、Thread 可继续。保留故障现场与事件游标，不删除未知记录来补平金额。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，事件及 Run 终态 | 涉及 | 涉及 | 不涉及新增库 | 涉及，私有块与脱敏 | 不涉及 |
