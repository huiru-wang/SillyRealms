# 02　SQLite 持久化、完整历史与 Run 字段

[总览](README.md) · [任务清单](02-tasks.md) · [下一阶段](03-context.md)

**前置**　[01 内存 Runtime 的 A01–A12](01-foundation.md#11-验收矩阵) 全部通过。02 保留内存实现作为对照，沿用同一 run、Pi 适配器、消息采集器和用量合并函数。新增 SQLite 读写、目录编辑、事务、分页和分支。具体 SQL 与索引由实际查询决定。

## 从内存切换到 SQLite

| 01 已有行为 | 02 的增量 |
| --- | --- |
| 目录与工具按本次调用固定 | 定义、模型配置改为版本化读取，受理事务内复核修订。工具函数仍在进程内 |
| Thread 占用和 Run 创建 | 短事务先按 requestId 查重，再检查 head 与活动 Run，最后受理。网络和工具调用在事务外 |
| 按来源追加 Entry | 保留原始消息与 seq，保存完成事实后再允许有副作用的工具继续。回放恢复不能重新记账 |
| 终态提交和成功历史 | 写入已知合计并在成功时推进 head，查询增加完整分组分页、回退、重生成 |
| 进程内进度与完整性 | 02–04 只承诺已落库消息、终态和用量值可重开。未接入 05 前不承诺跨进程重建取消意图或完整性，重开后不凭零值猜测 usageStatus |

**运行入口**　从 v2 执行 `pnpm demo:storage`，以 V2 独立目录下的示例库创建对话，退出并重开读取历史。测试使用临时数据库，不扫描仓库根的数据目录。

## 一、五张核心表

```mermaid
erDiagram
  AGENT_DEFINITIONS o|--o{ RUNS : selects
  MODEL_CONFIGS ||--o{ RUNS : binds
  THREADS o|--o{ RUNS : contains
  RUNS o|--o{ RUNS : previous
  RUNS ||--o{ ENTRIES : records
```

| 表 | 存什么 | 为什么要独立 |
| --- | --- | --- |
| agent_definitions | id、name、description、nodes、tools、contextStrategy | 独立编辑和复用的行为定义，节点等直接存 JSON |
| model_configs | id、name、providerId、modelId、credentialRef、config | 用户管理的连接和生成参数。config 为一个 JSON 字段 |
| threads | id、headRunId、initialMessages、initialData | 连续对话、开局和初始值。开局不是模型生成，不产生虚构用量 |
| runs | 01 的 Run 字段，包括 data、usage 两个 JSON 列。另保留有效定义与脱敏模型配置快照，支持临时定义与复盘 | 一次执行和整轮统计的唯一查询单位 |
| entries | id、runId、seq、timestamp、type、payload | 按 Run 顺序读取整条 Pi 消息或压缩记录。payload 保存变体字段，如 `{message}`，读回时还原 01 的 Entry |

只对需要查询的字段独立建列。`(runId, seq)` 唯一。01 的 TS 对象与数据库行允许不同表现。模型配置不拆三个参数列。没有额外的模型请求、工具调用、用量明细、费用结算、跟随数据或检查点表。后续持久事件和业务库按 05、09 的独立需求增加，不改变五个核心对象。

## 二、怎样记录 Pi 的一次执行

Pi Coding Agent 用 Entry 的 id、parentId 和当前叶子组织树。这里将分支点收紧到完整 Run，`headRunId → previousRunId` 决定采用哪条历史，`seq` 决定 Run 内顺序。Entry 无需再存 parentId。Thread 的 head 和 Run 的前序必须指向同一 Thread 上已完成的 Run，不能成环。首轮、回到开局及独立任务的前序为 null。

| Pi 给出的事实 | 唯一落点 |
| --- | --- |
| 本轮用户输入 | 一条 message Entry，保留输入原文。无输入任务不填充假用户消息 |
| 系统指令与工具声明 | 动态装配内容留在本次输入快照。需要跨轮延续的原生指令按 [03 的来源规则](03-context.md) 保留，不能按 role 一律丢弃 |
| 助手在流中持续输出 | 先作为流事件处理，收到该条最终消息时保存一条完整 AssistantMessage |
| 工具调用 | 首条或后续 AssistantMessage.content 中的 toolCall，不额外拆 Entry |
| 工具返回 | 标准 ToolResultMessage，按 toolCallId 配对。执行结束事件仅供观察，不重复写消息 |
| 多次推理 | 自然形成多条助手消息。按 [05](05-lifecycle.md) 汇总本轮新增记录的直接用量，最终写 runs.usage |
| 摘要检查点 | 04 在产生节选时追加 type=compaction 的 Entry，按有效祖先和保留边界复用 |

统一按实际消息产生顺序写入。Pi 回调可能同时提供开始、更新、结束、整轮结束等信息，持久层只对同一条新消息的完成事实写一次。不能遍历整条上下文重新落库，不能根据文本相同或工具参数相同去重。原生消息与公开显示视图分开，协议字段保留规则见 05。

### 同一批记录的三种读取方式

| 问题 | 读取路径 | 回退或压缩的影响 |
| --- | --- | --- |
| 正常历史显示什么 | 从指定 head 沿 previousRunId 选成功 Run，再取有序公开消息 | 回退切换可见分支，压缩不删正文 |
| 下次推理看到什么 | 按 03 的节点读取选定前序，经过 04 的窗口裁剪和节选 | 受节点与预算限制，不必等于屏幕历史 |
| 总共消耗多少 | 按查询范围对所有终态 Run 的已知用量各计一次，标明缺失项 | 包括旧分支、失败及取消的已发生用量，不随 head 回退。无 Thread 的任务只进入覆盖它的统计范围 |

例如 R1 完成后生成 R2，再从 R1 重新生成 R3。当前历史是 R1、R3，Thread 累计用量来自 R1、R2、R3。重复翻页、读取原始消息或切换 head 不会新增消耗。

## 三、Run.data 只是一个 JSON 列

平台默认写 `{}`，不定义 local / inherited 协议，不设通用键版本、继承链、独立 CRUD 服务或自动模板注入。下面是一个已完成的主线 Run 的可选业务内容。

```json
{
  "world": { "state": { "money": 80, "location": "饭馆" } },
  "plugins": { "suggestions": { "items": ["看看菜单", "找座位"] } }
}
```

- 谁产生结果，谁负责解释和写入对应部分。状态和建议可以在主 Run 完成之后写入。只修改目标 Run 的 data，不能覆盖 usage、消息或状态字段。用一条 SQLite JSON 路径更新或短事务读取最新值后合并，禁止以旧的完整 Run 覆盖并发写入。
- 下一轮需要的状态由 World 在装配时取 `previousRun.data.world.state`，首轮用 Thread 初始数据。若业务需要延续状态，由 World 显式复制所需值或写入计算结果。建议、展示和其他插件数据不会自动复制。平台只提供前序 Run 与数据读取。
- 例如 R1 初始余额 100，完成后 World 写 80，建议插件补写两个选项。R2 从 R1 取 80，运行开始即固定输入快照，R2 的 data 默认空。R1 后续修改不会改变 R2 已使用的快照。回退再开分支时，以所选前序当时的值为准。
- data 只保留最新内容。首版无法查询同一 Run 上任意一次旧的 data 写入。若要复盘生成时看见的值，查 03 的输入快照。按业务需要校验来源和冲突，见 12。

## 四、历史与运行边界

- 普通提交读取当前 head 作为 previousRunId，同一 Thread 只容许一个进行中的 Run。用短事务受理并冻结前序和有效配置，不持有数据库事务等待模型。不同 Thread 相互独立。无 Thread 的 Run 不加入任何历史。
- 终态事务一次写入 usage、status、completedAt 和 error。仅成功时推进 head。失败或取消保留已产生的消息与用量。接入 05 后终态事件随该事务一起提交。对终态重复处理不会重复计量。
- 历史沿 head 的 previousRunId 链回溯。分页先选完整 Run，再按 seq 加载所有 Entry。游标固定原分支 head 和下一个祖先，翻页不混入新分支。data 取各次查询时的当前值。开局只在到达链首时返回一次。运行中的半轮只进入活动视图。
- 回退仅改变 head。重生成从原目标的前序出发，使用原输入和当前选定配置，新建 Run，成功才切换分支。写入时检查预期 head。不删除旧消息和用量。业务来源关联在 09 和 12 由应用维护，不能拿 previousRunId 代表触发者。
- 引入受理幂等时用 requestId 标识同一次提交，存于 runs 上，重试返回已有 Run。同键不同命令报冲突。这里的 requestId 只代表外部提交，即使 Pi 续调多次仍只有一个。

## 五、运行时装配和存储无关

沿用 [01 的 RunScope](01-foundation.md#32-工具与本次执行环境)。只传入已冻结的数据与取消信号，不将事务、数据库句柄或连接凭据交给工具。

Provider 与工具共享本次输入快照和信号。业务通过本次装配的闭包提供额外变量和工具，不把当前 Session 或插件写入进程全局。data 表示当前 Run 的初始只读视图，前序世界状态由 World 另行提供。运行中只使用已经固定的 config，配置编辑影响后续 Run。Server 只在本地 Pi 适配器调用模型，凭据按引用提取。

## 六、受理、游标与重开演练

### 6.1 数据约束与分工

| 数据 | 必要约束 | 服务的查询 |
| --- | --- | --- |
| 目录 | 主键稳定，revision 单调递增。归档后历史快照仍存在。更新携带预期修订 | 编辑冲突、复盘临时或旧定义 |
| Thread | head 可空，指向本 Thread 的 completed Run | 正常对话、分支切换 |
| Run | 外部 requestId 非空时唯一。保存该提交的规范化输入摘要、实际输入副本和受理时预期 head。每个非空 threadId 最多一条 running | 回执重试、重生成、故障定位 |
| Entry | Run 内 seq 唯一。payload 按 type 校验，查明细先按 runId 再按 seq | 顺序回放、配对、计量 |

引用存在性由数据库约束与事务内检查共同保证。前序和 head 必须属于同一 Thread，禁止来自未来、跨 Thread 或形成环。单写入进程是首版假设，多个浏览器并发不改变这一点。连接或模型等待必须在事务外完成。

### 6.2 同一提交的重试

02 起为 01 的进程内请求增加一个可选的提交信息字段 `submission`，只保存 requestId、提交摘要、expectedHead 和可选的 regenerateFrom。06 的应用层从 HTTP 业务字段计算摘要，调用方不能提供摘要。外部有 Thread 的提交必须显式传 expectedHead，空链为 null。无 Thread 时不接受分支字段。01 的直接进程内用例不传 submission 时由 Runtime 在受理时取当前 head，不承诺外部重试幂等。提交信息仅用于受理，不进入 Prompt、Tool 或模型配置。

先按 requestId 查已受理事实，再核对动态 head 和目录修订。规范化摘要只包含调用方提交的稳定字段，包含目标、输入、定义选择、显式版本和分支意图。按对象键排序，数组顺序与输入原文不变。恢复时不拿已变化的默认配置重新算出另一个请求。相同键同内容返回原 runId 和状态，不能重新执行或对已经完成的请求报 head 过期。同键异内容返回冲突。未通过受理的请求没有 Run，可修正后重新提交。

受理事务先验证期望 head，选择父 Run，插入 running 和输入记录。终态事务按 runId 与 running 条件提交。进行中拒绝移动同一 Thread 的 head。重生成要求目标是当前成功链上的 Run，复用目标的原始用户输入，不允许同时提交替换输入。以被选 Run 的 previousRunId 为父，受理时的 head 仍用于比较切换是否安全。重生成失败不切换。

### 6.3 可复验的分支操作

```mermaid
flowchart LR
  A[开局] --> R1 --> R2 --> R3
  R1 --> R4[重新生成 R2 得到 R4]
  R4 -.失败或取消.-> R5
```

1. 令 head=R3，第一次 limit=1 返回 R3，游标内部固定 T、原 head=R3 和下一条 R2。head、分支边界不可由客户端改写，跨 Thread 游标直接拒绝。
2. 选择 R2 重新生成，成功产生 R4。新查询读 R1、R4，旧游标继续读 R2、R1。只在链首返回开局，不把跨页的工具配对拆开。同一页内按时间正序展示，读取方向从新到旧。
3. 从 R4 发起 R5，在第一次工具回执前取消。运行详情保留 R5 的已知事实，正常历史仍停在 R4。结算按 R1 至 R5 每个已发生的数值计一次。
4. 重开文件，按 requestId 重投 R4 的提交，模型调用计数不增。对 R4.data 的两个不同路径并发写入，再读历史验证互不覆盖。只改变 data，不改变 R4 的输入快照或 usage。

**升级与中断**　首次建库记录版本。后续 03、05、09、11、12 的新增字段或表以独立变更集登记。测试空库创建和上一版本副本升级，未知版本拒写。02–04 重启若发现 running，报告中断并阻止占用冲突，人工核查测试库，不假装自动恢复已可用。05 开始以事件恢复。

## 七、计划文件树与验收

```text
新增  examples/storage.ts、修改 package.json、/package.json   持久化示例和根命令
新增  src/agent/storage/ports.ts                         定义、对话、运行与消息的读写边界
新增  src/agent/{definitions,models}/catalog.ts            保存、选择、校验与编辑
新增  src/agent/threads/history.ts                        分支、回退、完整分页
新增  src/agent/runtime/admission.ts                       requestId 与持久化受理
新增  src/infrastructure/sqlite/{database,schema,ledger}.ts 五表初始化、Pi 消息往返与 Run 写入
新增  src/infrastructure/{credentials,network}.ts          连接和凭据解析
新增  test/{storage,branches,run-fields}.test.ts           重启、分支与 JSON 更新
修改  src/agent/runtime/{run,finalize}.ts、src/app/core.ts  复用 01 的执行与提交语义，接入事务
修改  src/agent/storage/memory.ts                          与 SQLite 共用受理、追加和提交契约
修改  /docs/runtime/agent-server.md                        列归属及历史语义
删除  无
```

在全新 SQLite 文件执行 01 同组用例。保留内存独立构建测试，存储相关断言在两种实现上分别运行。重开后核对 R1、R2、R3 的 8 条 Entry、T1 的 6 条历史与 385 Token，再执行下一轮。工具续调例检查 1 个 Run、4 条 message Entry、1 个 usage 字段。重启后原 Pi 消息可继续使用。并发回写状态和建议不相互覆盖，单独修改 data 后 usage 不变。测试受理重试、失败不进历史和分支分页。首次建库失败回滚，未知版本不写入。独立新库不导入旧库。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，五张核心表 | 涉及 | 涉及，存储与查询 | 涉及，SQLite | 涉及，密钥不落库 | 不涉及 |
