# Agent 执行

```mermaid
flowchart LR
  App[应用装配] --> Run[agentRuntime.run]
  Run --> Admission[请求去重与受理]
  Admission --> Context[Provider 与 Prompt Nodes]
  Context --> Loop[Pi Agent Loop]
  Loop --> Model[绑定模型]
  Model --> Tools[绑定工具]
  Tools --> Loop
  Model --> Settle[结算与终态]
  Admission --> Store[(内存或 SQLite)]
  Loop --> Store
  Settle --> Store
  Store --> Events[提交后通知]
```

## 接口边界

进程内入口在 `apps/agent-server/src/agent/index.ts`。组合根提供模型解析、工具实现、变量来源、渲染器和存储。一次调用选择 agentId 或临时 definition，附 modelConfigId、可选 threadId、input 和 messages。消息只支持文本的 system、user、assistant。外部提交由应用生成 submission。运行参数、回调、凭据、费用计算与历史开关都不能由请求指定。

Agent Definition 的节点顺序决定消息顺序。同类节点可重复，禁用节点跳过。input 只记录一次。messages 作为示例或补充指令。history 读取当前成功祖先，节点和策略的最近轮数取最小值，0 不读取。summary 仅展开有效节选。目录编辑按 revision 比较更新，已受理的运行保留当时的定义、模型配置和工具别名。

## 模板、工具与预算

Provider 在每次运行前解析一次，按顶层变量合并。原生变量为 input、messages、agent 和 model。冲突明确报错。模板支持 EJS、yaml 和 json，只有显式模板执行。渲染在独立工作线程的 QuickJS 实例中运行，限制内存、时间和输出，禁用 include。模板读取冻结 JSON，输出不再求值。未启用模板时不创建工作线程。模型和工具返回值不作为新模板执行。

Pi 在第一次模型请求前会回放所有输入消息。只采集后续实际生成的完整助手和工具结果消息。流式文本单独写入事件。只在适配器明确允许时发布非删节思考。工具按声明绑定，串行执行，相同参数可重复调用。按助手 Entry 和调用 ID 配对，重复 ID 阻止整批执行。工具详情、原始异常和签名不进入公开结果。外部副作用不会随取消或分支回退而撤销。

默认每次执行最多发起 8 次模型请求、32 次工具调用。单个工具超时 15 秒，整轮超时 180 秒。工具需要遵守取消信号。结果不确定时停止自动续调。默认计数使用序列化消息的 UTF-8 字节数并按消息追加余量，另留 256 的协议余量。可以由受信任的模型绑定提供计数函数。这是发送前的保守估算，不能替代供应商分词和账单。trim 依次移除最早完整历史组。extract 要求摘要节点和节选预算，只保留公开问答片段。原始历史不被删改。

## 持久化与故障

SQLite 使用 node:sqlite，独占写入。首次在空库创建版本 1。agent_definitions、model_configs、threads、runs、entries 保存核心事实。data 与 usage 直接保存在 runs，工具调用与结果在原生消息内。events 记录目录变更、执行进度、工具、取消、分支和结算。每个 Thread 至多有一条 running。受理和终态各自在短事务内提交，网络调用不占事务。服务端按 Run 翻页，分支沿 previousRunId 遍历。

completed、failed、cancelled 各自只有一个终态。成功且所有结果配对才更新 head。中断在下次打开数据库时结算为失败或已确认的取消，不重发工具或模型请求。已发生的消耗随原 Run 保留。只合计本轮新助手、工具自身和压缩自身的原生 Usage，思考与长缓存子集不另加。complete 表示来源可核对，partial 表示已知小计，unknown 表示没有可信用量。终态事件记录完整性。Thread 总计包含已回退、已取消、失败的执行，独立任务单独计算。
