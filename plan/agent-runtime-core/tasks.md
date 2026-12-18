# SR Agent Runtime 实施与验收清单

配套 [技术方案](design.md) · 2026-12-18 · 待确认，所有实施项均未开始。当前交付仅含这两份文档。

## 基线与验收方法

基线为 `e449381c` 工作树中的 Server。使用现有 Vitest 测试、Pi fauxProvider、临时目录和 SQLite，未接入真实模型，未写用户工作区数据库。

| 本轮实测 | 结果 |
| --- | --- |
| Server 下 agent、context、threads、World 上下文与工具、cache、database | 19 个测试文件，233/233 通过。包含实际 Pi 续调、SQLite 历史、千轮存储与万轮分页恢复 |
| Server 全量 | 沙箱内本地 listen 报 EPERM。允许本地监听后重跑，68 个文件中 67 个通过，821/822 项通过，含 HTTP、SSE、停止与重启恢复 |
| 单跑 initialize/index.test.ts | 16/17 通过。第 186–187 行期望《教妹妹开车》1.1.0，实际 1.1.1，与 [分发清单](../../data/initial/manifest.json) 一致。属现有差异，本轮未改动断言或资源 |

本次仅确认现有行为。新接口、采用时序、迁移与新性能指标均未运行。实施前在当时的提交重新记录基线。已有失败需单独处理，不能跳过、削弱断言或据此宣称全绿。

### 复验命令

从仓库根运行。包含本地 HTTP、代理和 SSE 的全量测试需要允许本地监听。

```sh
(cd apps/server && node_modules/.bin/vitest run src/domains/agent src/domains/context src/domains/threads src/domains/worlds/operations/context src/domains/worlds/operations/tools src/infrastructure/cache src/infrastructure/database --no-cache)
pnpm --filter @sillyrealms/server test --no-cache
pnpm --filter @sillyrealms/server typecheck
pnpm --filter @sillyrealms/server lint
pnpm test:web
git diff --check
```

实施中新增 runtime 目录后也纳入专项测试。迁移工具使用独立入口和临时副本测试，不将实库路径写入脚本或常规测试。对每个异常用例同时检查模型请求、数据库内容、事件、计量和能否再次受理。

## 顺序与执行门槛

```mermaid
flowchart TD
    T1["01 基线和契约确认"] --> T2["02 目标、Scope 和调用适配"]
    T2 --> T3["03 Entry 与只读历史"]
    T2 --> T4["04 变量与上下文"]
    T2 --> T5["05 工具供给与绑定"]
    T3 --> T6["06 预算、续调与摘要"]
    T4 --> T6
    T5 --> T6
    T6 --> T7["07 记录、采用与生命周期"]
    T7 --> T8["08 World 与现行入口验收"]
    T3 --> T9["09 离线转换与副本演练"]
    T8 --> T10["10 端到端及文档交付"]
    T9 --> T10
```

在隔离开发分支和临时测试库中完成整套变更，存储与读写方一致后再交付。任务边界用于分工和验证，不代表每步都可独立部署。禁止为中间状态新增生产双读或双写。

### 01 · 固定需求、契约和回归样本

- [ ] 确认方案第 1 节四项决策及活动 Thread 只读边界。记录可改动的文件范围、版本、失败行为和公开输出。若有分歧，先修订相应设计。
- [ ] 从现有路径生成 v50 临时库样本和请求序列。包括空对话、开局、跨会话同名 Thread、混合工具、错误批次、保留输入、旧摘要、未受理、已受理未推理、取消、重启和 RunData。保存消息角色、顺序、可见内容、批次 ID、引用、诊断字段与基线查询统计。
- [ ] 核对 Agent、模板、History 与 Pi 的依赖约束。用负例固定禁止的跨域导入、业务字面值分支和写访问。记录哪些差异是目标明确要求的行为变化。

完成条件为旧实现可独立复现样本，对照包含一次固定成本超限后资料被保存的实测，以及一次成功工具读取抑制后续自动加载。若前者与静态调查不符，先复核采用设计。

### 02 · 提取执行入口和目标绑定

- [ ] 建立独立执行用例、目标键、HistoryReader 与 Lease/RunWriter 接口。将 Stage、插件、预设目录、默认模型与思考等级、Session 权限和 RunData 调用方解析限制在宿主。独立执行不初始化 Session、World、插件服务或工作区。
- [ ] 受理前获取正式凭证，冻结目标、历史和配置，异步后复核来源。按完整目标停止和释放。保留正在准备、已受理、stopping 与 shutdown 跟踪。绑定 execute 不申请凭证、不阻止删除和更新。
- [ ] 用同一份定义分别跑无绑定 execute、带内存 Thread 的连续两次 start 和生产 Session 适配。通过公开入口准备消息、执行工具、续调和恢复第二轮，测试不得手动拼 messages、prepareNext 或伪造 Session。

完成条件为并行调用互不污染，临时任务取消不释放正式写凭证，完成事件内可以立即启动下一轮。跨 Session 相同 threadId、错误 runId 和过期绑定均无法越界。

### 03 · 统一历史、引用与存储约束

- [ ] 仅在新测试库建立拟 v51 DDL、严格解码、通用 context 和 refs、调用标签及索引。去除通用层材料类型、业务 SQL 和 Session 的 LoadedMaterial 转出。保持父链、外键、单 user、活动唯一性、批次幂等和严格工作区拒绝策略。
- [ ] 实现按不可变上界绑定的五个读取方法，分离原始记录、有效历史、最近 N 轮、消息投影和诊断。捕获活动尾部，处理删除重建、同名 Thread、空历史、跨页和指定 Run。测试消费一次 reader 不改变另一个读取者。
- [ ] 对照有效历史逐项提取 refs，覆盖旧摘要前后、保留输入区间、失效助手批次、重复身份、部分成功和中断。检查查询计划、实际命中行、页数及加载字节，禁止走 getHistory 全量加载。

完成条件为数据库拒绝不合法组合和跨目标锚点，模型恢复与引用范围一致。原始历史可分页读取已压缩内容，最近两轮不会因摘要缺失。

### 04 · 拆开变量、贡献与消息结构

- [ ] 将原变量注册表改为 VariableProvider，保留变量目录、选择、冻结、冲突检查、惰性正文、隔离 EJS 和释放。实现只追加 ContextProvider 与确定性顺序。
- [ ] 测试混合 temporary、history、无引用、多引用、空文本、空指令和有意篡改参数。拒绝 role、位置和替换，验证输入与历史原文不求值、无法更改只读历史。冲突、挂起、抛错和取消均在受理前清理。
- [ ] 用非 World 的小型测试来源同时贡献一个模板变量和两条补充内容。交换注册顺序、并发完成顺序，解绑后恢复已保存正文。当前调用保持原快照，新的调用反映解绑。

完成条件为补充内容只在输入前出现一次，变量没有被消费时不生成消息，临时补充不会进入 Entry、持久引用、摘要或重启后的请求。

### 05 · 分离工具定义、适用范围与执行

- [ ] 独立工具目录与 ToolProvider。按需准备候选、冻结声明、执行前绑定。预设管理只看元数据。验证未知工具、缺少来源、空目录、重复名称、越权标签、显式任务子集和未绑定调用。
- [ ] 接入已有 Pi bindTool。核对本地安装版本的执行结束与消息结束事件，验证模型内容、结构化结果、业务详情、引用、展示信息的转换与校验。保持异常脱敏、工具级取消和独立调用上下文。
- [ ] 同一预设分别绑定只读与交互任务，抓取每次实际声明。测试乱序结束、两个批次重用 ID、单批重复、参数错误、伪造结果、失败、空目录、写入冲突与重复提交。

完成条件为预览不调用 bind，声明与执行集合一致，未绑定工具零次执行，缺失和失败项目零有效引用。公开工具展示不需要再根据工具名分支。

### 06 · 合并推理预算、续调与摘要

- [ ] 将现有预算与摘要 I/O 从 Context 移至推理侧。保留同一套分组、估算缓存、软阈值、受保护批次和摘要请求容量控制。预览与实际首次请求逐组对照。
- [ ] 验证恰好装满、差一个 token、工具声明超限、转义膨胀、摘要无缩减、空摘要、取消、旧窗口缩放、同轮多批和保留输入。逐次核验 firstKept、coveredThrough、retainedInput 与实际入模内容。
- [ ] 强制工具后发生一次可恢复溢出。抓取三次正文请求，核对工具结果和声明均存在、工具只执行一次、所有准备函数一次、摘要单独计量。第二次溢出或本请求已有公开输出时禁止重试。

完成条件为所有真实请求均在定义、模型与选项预算规则内构造，预算失败可查询。已提交摘要即使后续失败仍复用，异常摘要不推进边界。

### 07 · 统一 Recorder、采用与生命周期

- [ ] 替换重复的临时事件记录逻辑，正式和临时复用 Pi 事件解释。正式路径按方案第 5 节实现预留、首次证据原子采用、未用位置收尾。对每个事务做故障注入，核对回滚和再次受理结果。
- [ ] 对比纯错误、仅摘要、拒绝后重试、首个文本或思考增量、直接返回完整回复、工具调用、length 和流中取消。验证 pending 与 unused 永不含正文及 refs，已采用后不会被迟到回调撤销。
- [ ] 提供只读过程 Hook 和提交后通知，覆盖调用身份、原目标与位置、事件顺序、订阅异常和解除。测试断连、超时、停止、存储失败、进程中断、重复恢复及部分恢复失败。

完成条件为无虚假提交事件，正式终态通知在事务和释放后发生。流式未完成消息保留已公开内容，补齐剩余工具，结算最多一次。无副作用重放，无未释放的监听、缓存和任务。

### 08 · 以 World 接通并验收三个入口

- [ ] 将触发、加载、去重、格式化、标签和引用映射移入 World。运行方案第 9 节 station、ledger、missing 的完整例子。加入角色、世界书同词、相同 ID 跨世界、禁用、排除词、all 分布在不同消息及对话边界反例。
- [ ] 对同一上界执行 run、execute 和预览，核对声明与消息。对 complete 传含 EJS 的字面量，验证零 Provider、零工具、零历史查询。验证无 Thread、无 Session、插件停用、动态变更预设和并发修改世界。
- [ ] 通过实际路由和 SDK 契约核对回执、JSON、SSE、事件隔离、部分展示、usage、预算节点、预览、开局、RunData 和删除。保持 session 内 main 与附加对话选择独立。

完成条件为 World 绑定可整体移除，带旧世界信息的历史仍可恢复。独立测试提供者可用相同三类接口完成全流程。长期记忆、状态更新、VN 和私聊仅评审推演，不提交业务实现。

### 09 · 离线转换工具与副本验证

- [ ] 仅在批准编写工具后实施。冻结 v50 读取规则与 DDL 样本，校验工作区，提供只读检查、空目标生成、统计和差异报告。旧工具与标签解释隔离到转换模块。
- [ ] 临时目录中验证版本不符、损坏引用、活动 Run、中途失败、空间不足、目标已存在、重复执行、原目录校验不变及外键完整性。新库不能因版本号相同而接受结构偏差。
- [ ] 对照迁移前后每条目标历史的正文、标签转义、引用、批次、摘要边界、游标、用量与资源可读性。用副本续写、重启并验证恢复。演练只读切回及写入后必须保留两份数据的流程。

完成条件为有可复核的逐目标差异与失败报告，未授权时绝不在目标环境执行。转换失败不阻断原版打开原目录。

### 10 · 综合交付

- [ ] 执行完整基线与新增的异常、性能、迁移、架构检查。报告用例数量、失败原因、测量环境、SQL 读取量、峰值、调用次数和存储增长，与第 01 项对照。
- [ ] 工程检查限制依赖方向，更新 Server AGENTS 中长期职责、现行 Runtime 和定义文档、世界书和 SDK 行为说明。根 AGENTS 仅在全仓原则确有变化时调整。核对链接及公开例子。
- [ ] 清除失效业务分支、重复临时 Recorder、无引用导出和旧路径。复查实际变更范围、未完成项、上线前提与恢复步骤，按确认结果交付代码。发布和目标数据迁移另行决定。

## 计划文件树

相对仓库根。以下是实施阶段计划，不代表本轮已改动。括号内列举同一目录下的多个文件。移动文件以删除原路径和新增目标标注。保留已有 SQL 归属，禁止从 runtime 反向导入 thread、业务模块和路由。

```text
apps/server/
  AGENTS.md                                      修改 记录 Context、推理、历史及宿主边界
  eslint.config.mjs                              修改 随职责迁移收紧依赖规则，移除过期跨域许可
  scripts/
    migrate-runtime-v50.ts                       新增 离线副本命令，禁止原地升级
    runtime-v50/{source,convert,verify}.ts        新增 旧库校验、字段转换及差异报告
    runtime-v50/migration.test.ts                新增 临时目录与回退验证
  src/
    app/
      {services,usecases,turn}.ts                修改 目录、调用装配、延迟快照、预览投影
      server.test.ts                             修改 真实 HTTP、SSE、关停和恢复
    shared/
      execution-history.ts                       新增 通用只读位置、Entry 值、引用和读取契约
      {transcript,composition}.ts                修改 移除业务身份、名称判断及来源枚举
    domains/
      runtime/
        index.ts                                 新增 仅导出执行入口与内部扩展类型
        {execution,scope}.ts                     新增 独立用例、凭证生命周期、取消与能力选择
        {lifecycle,recorder}.ts                   新增 过程与事实分发、迁入统一事件记录
        {execution,lifecycle,recorder}.test.ts    新增 内存目标、隔离、故障、事件测试
      threads/
        operations/runs.ts                       修改 保留会话宿主规则、资格和公开事件映射
        operations/record-run.ts                 删除 通用逻辑迁入 runtime/recorder.ts
        operations/target.ts                     新增 目标、写凭证和结算适配器
        {index,service,repository}.ts             修改 公开历史读取、受理、采用、范围 SQL 和收尾
        {types,entry,run,transcript}.ts           修改 严格解码、有效分组、工具投影、检查点
        routes.ts                                修改 调用宿主，保留 V1 请求与响应
        {history,adoption}.test.ts               新增 引用对照、可变尾部与崩溃恢复
        run.test.ts                              修改 新版本存储和索引断言
        operations/{runs,runtime,thread-routes}.test.ts
                                                 修改 真实执行、对话并发与 V1 契约
      agent/
        {index,definitions,service}.ts            修改 定义目录与工具范围分离
        {tools,tool-provider}.ts                 修改 tools，新增 tool-provider 负责声明与绑定
        {execute,usage,turn-log}.ts               修改 复用 Pi、采用证据、计量与只读诊断
        {inference,input-budget}.ts              新增 迁入预算、摘要和续调准备
        {input-budget,inference}.test.ts         新增 迁入并扩展预算测试
        {execute,definitions,tools,turn-log}.test.ts
                                                 修改 独立执行、工具和日志回归
      context/
        {index,providers,prepare}.ts              修改 变量、贡献、渲染与冻结
        build-messages.ts                        修改 仅保留纯分组、消息构造和预览分组
        stages/{history,render}/index.ts         修改 恢复可用单元与不可拆组
        materials.ts                             删除 匹配、去重与格式化移回 World
        {input-budget,input-budget.test}.ts      删除 迁入 agent，原断言逐项保留
        {context,providers,history-recovery}.test.ts
                                                 修改 变量、上下文、恢复与成本证据
      worlds/
        index.ts                                 修改 导出单次绑定工厂
        operations/context/{world-provider,materials}.ts
                                                 修改 共享快照、注入、格式与业务引用
        operations/context/selection/index.ts    修改 接收 World 自选的最近窗口，复用匹配算法
        operations/tools/{context,read-materials}.ts
                                                 修改 候选、白名单、标签与成功引用
        operations/context/selection/index.test.ts
        operations/tools/read-materials.test.ts  修改 关键词与工具行为回归
        operations/context/world-provider.test.ts
                                                 新增 自动命中及成功读取跨轮去重
      sessions/
        {types,index}.ts                         修改 移除资料类型转出
        operations/{opening-context,create}.test.ts
                                                 修改 开局与新历史接口测试
    infrastructure/
      database/{schema,workspace}.ts             修改 Entry、索引与版本
      database/connection.test.ts                修改 严格 DDL 与拒绝旧库回归
      template-runtime/{index.ts,worker.mjs}      修改 将惰性字段与渲染模式命名通用化
      template-runtime/runtime.test.ts           修改 保持 QuickJS 隔离与转义语义
    testing/
      {architecture.test,reader-contracts}.ts    修改 导入边界、只读负例与 SQL 归属断言
docs/
  runtime/{server-narrative,agent-definitions}.md 修改 执行、扩展、计量和恢复契约
  runtime/workspace-upgrade.md                   新增 版本、转换、核验及切回手册
  reference/world-card.md                        修改 World 匹配、引用与重放
  sdk/02-session.md                              修改 澄清三个入口和并发读取的既有契约
```

不计划修改 SDK 包、Web 产品行为、内置世界卡或插件包。沿用现有 complete、prompt、summarize、models、RuntimeCache、工作区结构比对及 EventHub。若发现需要修改外部契约、部署方式或工作区归属，暂停对应实施并提交偏差。迁移工具若放在 src 外，必须显式执行其测试与类型检查，不能把常规 lint 和 typecheck 当作已覆盖脚本的证据。

## 必交验收证据

| 用例 | 必须直接观测 |
| --- | --- |
| 历史与引用 | 保存 v50 与新库的 Entry 序列、有效窗口、实际请求和公开投影。使用相同快照验证最近两轮含已摘要原文、引用不含已覆盖项，并覆盖 retainedInput 与跨页顺序 |
| 采用时序 | 在受理后、首摘要后、首次正文证据事务前后、工具中途和结算前分别模拟退出。重启后核对空位置、引用、正文、断点和计量，下一轮重新匹配的次数与预期相符 |
| 续调与取消 | 同一次执行包含多个摘要、工具和安全重试。记录每个准备函数调用一次，每个工具调用键至多分派一次，重复收尾无二次费用。每个异步阶段停止后均能释放资源 |
| 并发 | 两个会话同名 main、同会话两个 Thread、正式与临时同时执行、过期停用和删除重建。分别检查模型目标、上界、状态版本、事件归属、写凭证和停止对象 |
| 长历史 | 保留原千轮检查点增长和 1,000/10,000 轮有无早期摘要的恢复断言。记录实际页数、行数、字节、持有单元峰值和重启后访问区间。查询最近两轮不解码其他轮，引用不加载正文，检查点无文本副本 |
| 空间与速度 | 对照同一夹具的数据库页数、索引大小、每轮增量、失败空位置开销、模型请求前耗时和首次恢复耗时。保留原测试阈值，若成本增长须给出来源和复测数据 |
| 边界 | 无业务模块的独立用例跑完。检查依赖图和实际运行分支，通用 Entry、历史 SQL、执行核心与工具展示均无业务关键字判断。规范化工具声明与真实请求一致 |
| 公开契约 | HTTP 202、accepted、单次流与会话流、stopped/completed、草稿预览五组、usage、RunData 及无会话输入校验保持一致。观察者失败不能改变执行结果 |
| 数据安全 | 同一临时副本两次冷启动不重复恢复。原目录校验不变，新库结构、关联、资产与用量核对一致。恢复路径经过实际副本演练 |

交付判定以证据为准。新库转换或公开契约验证未完成时，不可切换用户工作区。
