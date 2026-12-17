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

Agent Definition 的节点顺序决定消息顺序。同类节点可重复，禁用节点跳过。input 只记录一次。messages 作为示例或补充指令。history 读取当前成功祖先，节点和策略的最近轮数取最小值，0 不读取。summary 在指定位置展开当前分支的有效摘要或节选，可以单独使用。目录编辑按 revision 比较更新，已受理的运行保留当时的定义、模型配置和工具别名。

## 模板、工具与预算

Provider 在每次运行前解析一次，按顶层变量合并。原生变量为 input、messages、agent 和 model。冲突明确报错。模板支持 EJS、yaml 和 json，只有显式模板执行。渲染在独立工作线程的 QuickJS 实例中运行，限制内存、时间和输出，禁用 include。模板读取冻结 JSON，输出不再求值。未启用模板时不创建工作线程。模型和工具返回值不作为新模板执行。

Pi 在第一次模型请求前会回放所有输入消息。只采集后续实际生成的完整助手和工具结果消息。流式文本单独写入事件。只在适配器明确允许时发布非删节思考。工具按声明绑定，串行执行，相同参数可重复调用。按助手 Entry 和调用 ID 配对，重复 ID 阻止整批执行。工具详情、原始异常和签名不进入公开结果。外部副作用不会随取消或分支回退而撤销。

默认每次执行最多发起 8 次模型请求、32 次工具调用。单个工具超时 15 秒，整轮超时 180 秒。工具需要遵守取消信号。结果不确定时停止自动续调。默认计数使用序列化消息的 UTF-8 字节数并按消息追加余量，另留 256 的协议余量。可以由受信任的模型绑定提供计数函数。这是发送前的保守估算，不能替代供应商分词和账单。对实际组装后的消息重新计数。保留本轮输入、系统约束和最近一次工具调用及其整批结果。优先移除最老的历史轮，必要时再压缩当前轮内已闭合的较早工具交互。固定部分无法容纳时终止本轮。原始历史不被删改。

## 窗口与滚动摘要

| compression | 行为 | 模型消耗 |
| --- | --- | --- |
| trim | 超过输入上限时移除最早的完整组，保存下一轮可复用的起点 | 无额外请求 |
| extract | 在 Summary 节点展开有限首尾节选，须设置 excerptTokens | 无额外请求 |
| rolling_summary | 输入达到上限的 90% 时尝试合并旧摘要与本次移出的记录，目标给历史和摘要保留可用余量的 60% | 每批摘要计入当前 Run |

示例定义按摘要、历史、当前输入的顺序组装。模型仍由 Model Config 选择。已有 Agent 不会自动开启收费摘要。

```json
{
  "id": "notes",
  "name": "工作记录",
  "nodes": [
    {"id":"s","type":"summary"},
    {"id":"h","type":"history"},
    {"id":"i","type":"input"}
  ],
  "tools": [],
  "contextStrategy": {
    "compression": "rolling_summary",
    "summaryPrompt": "合并旧摘要与新增记录，保留已确认事实、未决事项和关键数字。只输出更新后的摘要。"
  }
}
```

- 两种摘要策略都要求启用 Summary 节点。History 节点和策略配置的轮数上限先于 Token 预算生效。未显式读取的历史不会进入摘要。希望按 Token 连续滚动时，留空历史轮数上限。只读取 Summary 时不查询历史消息。
- 摘要是当前 Run 内的模型请求，沿用已绑定的模型、凭据、温度、思考设置、超时、取消、总 Token 和请求次数限制。输出上限同时受配置和剩余空间约束。摘要请求只收到摘要指令、旧摘要、移出的可见问答及工具交互，不绑定工具，不传入私有详情、思考或签名。摘要正文不进入主回复增量。
- 多条记录放不下时按时间顺序分批折叠。单条记录超限报 `summary_input_overflow`。模型截断、返回工具调用或无正文报 `summary_failed`。重组后仍超限或未缩短报 `summary_capacity_exceeded`。失败与取消均保留已知消耗，不能推进分支或发布新窗口。
- `Run.window` 随成功终态和 head 原子提交。保存策略指纹、首条保留消息 ID、可选 compaction ID 和跨过旧工具交互时单独保留的用户输入 ID。未发生新裁切时继承上次窗口。trim 校验完整定义，摘要校验定义 ID 和上下文策略，两者都校验模型配置和窗口预算条件。回退和重新生成使用选定前序的窗口。
- 上下文读取先取前序的窗口和对应摘要，按 `firstKeptEntryId` 解析所属 Run 与 seq，然后限定分支和 Entry 查询范围。没有窗口时按节点重新选取，未指定上限时首次构建可能读取整个可达分支。已有 V2 数据不会被回填或改写。历史快照保存节点范围、历史起点、前序、数量与摘要引用，不为每个 Run 再保存一份历史正文。


## 持久化与故障

SQLite 使用 node:sqlite，独占写入。首次在空库创建版本 1。agent_definitions、model_configs、threads、runs、entries 保存核心事实。data 与 usage 直接保存在 runs，工具调用与结果在原生消息内。events 记录目录变更、执行进度、工具、取消、分支和结算。每个 Thread 至多有一条 running。受理和终态各自在短事务内提交，网络调用不占事务。服务端按 Run 翻页，分支沿 previousRunId 遍历。打开版本 1 数据库会补建分支、计量与活动事件索引，表结构和原始记录保持不变。旧快照不会自动缩小。

历史页在 SQL 内限制成功的祖先数量，仅对本页 ID 批量查询展示字段、Entry 和展示所需的事件，跳过正文增量。Thread 总计从索引投影用量与终态完整性，逐条累加，不装载历史正文。总计仍随已结算轮数线性增长。运行记录和会话列表按插入顺序倒序使用游标和 LIMIT，跨页新增记录不挤占旧页。

completed、failed、cancelled 各自只有一个终态。成功且所有结果配对才更新 head。中断在下次打开数据库时结算为失败或已确认的取消，不重发工具或模型请求。已发生的消耗随原 Run 保留。只合计本轮新助手、工具自身和压缩自身的原生 Usage，思考与长缓存子集不另加。complete 表示来源可核对，partial 表示已知小计，unknown 表示没有可信用量。终态事件记录完整性。Thread 总计包含已回退、已取消、失败的执行，独立任务单独计算。
