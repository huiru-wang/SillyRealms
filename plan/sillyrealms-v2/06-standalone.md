# 06　Agent Server、Protocol 与独立验收

[总览](README.md) · [任务清单](06-tasks.md) · [下一阶段](07-web-host.md)

**前置**　05 的恢复矩阵通过。**交付**　仅复制通用目录就能安装、启动、运行带工具的普通 Agent。尚未编写 World 或插件代码，所有验证通过真实 Server 完成。

## 一、启动与提交

首次建立 `v2/packages/protocol`，只包含 HTTP 请求、公开数据视图、错误与 SSE 载荷。Server 将内部对象投影为公开类型，禁止在协议包中反向导入 Server、Pi、Web 或 SDK。后续 World 与插件协议按模块增加，独立入口只引用 Agent 部分。URL 的 `/v1` 表示这套新协议的首个版本，与仓库中的旧产品 V1 无兼容关系。

从 v2 执行 `pnpm dev:server` 启动独立服务，`pnpm dev` 暂时转发到该命令。`pnpm debug` 调试同一入口，`pnpm build && pnpm start` 验证正式产物。保留 `pnpm dev:agent`。07 起 Web 与 Server 联动，独立模式仍可单独运行。

`src/app/standalone.ts` 装配 SQLite、目录、凭据、Pi、Runtime 与 HTTP，不引用产品装配入口。启动先取得独占写入权、校验库版本、恢复中断执行，最后开始受理。默认本地回环地址。首版不纳入身份和角色系统，不以此版本直接提供公网服务。

| 操作 | v1 接口，无旧接口适配 |
| --- | --- |
| 目录 | GET /v1/models、/v1/tools。GET/POST /v1/agents、/v1/model-configs。GET/PUT 对应 /{id}，修订冲突 409，归档保留历史 |
| 创建和查询 Thread | POST /v1/threads，GET /v1/threads/{id}/view，GET /v1/threads/{id}/history?cursor=…&limit=20 |
| 推理 | POST /v1/runs，只有一个入口。通用请求见 01，外部提交键见 02，应用在 09 和 12 增加 Session 来源和辅助任务来源的解析 |
| 查执行和停止 | GET /v1/runs/{id}、GET /v1/runs?requestId=…、POST /v1/runs/{id}/cancel |
| 分支 | POST /v1/threads/{id}/head 移动历史指针。重新生成在 POST /v1/runs 携带 regenerateFrom 和 expectedHead，服务端解析前序与输入 |
| 运行明细 | GET /v1/runs/{id} 返回 data、原生 usage、终态事件派生的 usageStatus 和按序的公开 Entry。工具从消息配对，审计按范围查询 GET /v1/audit。业务通过命令更新目标 Run 的 data，不开放独立数据服务 |
| 持续事件 | GET /v1/events?threadId=…&after=…，无 Thread 时可按 runId 订阅。09 可改用 sessionId 作为同一端点的过滤条件 |

运行明细中的 `usageStatus` 来自 [05 的终态事件](05-lifecycle.md)，运行中尚无该字段。已完成结算的 Run 可返回 complete、partial 或 unknown。仅 complete 的零用量可视为已确认零消耗。响应保留 Pi 的 cost.totalFromProvider，明确区分目录估价和服务商报告。

HTTP 仅负责校验、解析、追踪回执和查询。Server 按 requestId 登记内部等待项，托管唯一一次 `agentRuntime.run()` 的 Promise。受理事务已提交或同键同参命中时返回 202 和 requestId、runId、当前状态。若运行先于响应完成，仍返回同一执行记录。HTTP 断开只释放等待项。超时可按 requestId 查证，禁止直接启动第二次。无效请求 400，缺失资源 404，幂等、分支或并发冲突 409，恢复中 503。受理后失败通过 Run 查询和事件报告。

## 二、完整历史、活动快照与 SSE 续读

```json
{
  "threadId": "T1",
  "headRunId": "R4",
  "history": {
    "runs": [{
      "id": "R4", "status": "completed", "data": {},
      "entries": [
        {"id":"E1","seq":1,"type":"message","message":{"role":"user","content":"你好"}},
        {"id":"E2","seq":2,"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"你好"}]}}
      ]
    }],
    "nextCursor": "opaque"
  },
  "activeRun": {
    "id": "R5",
    "status": "running",
    "partialText": "",
    "toolCalls": [{"assistantEntryId":"E4","callId":"C1","status":"running"}]
  },
  "cursor": 118
}
```

1. 同一数据库读事务读取已提交 head、历史首屏、活动 Run、可见消息与在途工具、Run.data 和最大已提交 offset。上例为公开视图，省略 usage、usageStatus、时间、runId 和活动输入等字段。快照须覆盖返回游标前的所有公开增量，可从已落库的块还原。
2. `history.runs` 使用 02 的固定分支游标、按完整 Run 分页。正在等待工具的 Run 只出现在 activeRun。失败或取消记录在执行查询中，不能塞进成功历史。分页游标和事件游标不可混用。
3. 事件流以全局 offset 作 SSE id，event 为类型，data 含对象 ID、版本、runSeq 与载荷。连接从大于 cursor 的事件开始，按相同过滤条件追到实时。每次持久化后通知唤醒读者，以持久化查询补漏，慢读者重连。过滤后 offset 允许跳号。每次建连先在一致视图记下当前最高 offset H，补发 (cursor, H] 之后发送不入账的 stream.ready 控制帧，包含 through=H，再从持久表继续读大于 H 的增量。控制帧不产生新的运行事件。这样 Host 可区分回放和实时，握手期间的新事件也不会遗漏。Host 按相同订阅条件复用连接，分别保存每个订阅的游标、去重记录和补发进度。全局 offset 可比较，不能用另一条流看到的最大值跳过本流尚未消费的事件。
4. Host 根据已保存的最终 Entry 替换部分文本，不能把两个版本拼接。收到终态后更新历史与活动视图。Session 连接不因某个 Run 完成而关闭，仍可收到其他 Thread、辅助 Run 和迟到的数据事件。超出可回放范围时重新拉取快照，不从零重做业务。
5. UI 请求断开不产生 cancel。取消由独立命令表达。06 的独立 Server 不持有 Stage 对象或心跳。10 约定显式退出行为。

## 三、提交、查询与恢复示例

### 3.1 一次受理的两种结果

`POST /v1/runs` 的 HTTP 外层携带 requestId，已选 Thread 的客户端提交 expectedHead。首次空链取 null。通用定义请求如下。应用按 02 生成 submission，连同 AgentRequest 一起交给同一次 run。HTTP 只等待受理结果，Runtime 返回的 Promise 仍代表最终结算。

```json
{"requestId":"q1","threadId":"T1","expectedHead":null,"agentId":"menu","modelConfigId":"local","input":"看看菜单"}
```

```json
{"requestId":"q1","runId":"R1","status":"running"}
```

应用在调用前登记该提交的内部受理等待项。受理事务提交后按 requestId 解析所有等待方。重复同键同参先查已有记录，等待只关联同一条执行。HTTP 请求结束只释放自身等待者，不能让 Runtime 悬空或重新启动。若终态先到浏览器，晚到的 running 回执只关联 ID，不能倒退视图。临时定义用 definition 替换 agentId，不能同时传入。

| 情况 | 返回与恢复 |
| --- | --- |
| 结构非法，包含临时生成参数 | 400，指明字段路径。无新 Run |
| 未知目录 ID 或 Thread | 404。查 requestId 未命中仅说明此时无可见记录 |
| 请求键冲突、版本冲突、已有运行或 head 改变 | 409，返回可区分的错误码和可公开的当前引用。刷新再明确选择，不默默切换目标 |
| 受理后不可恢复的工具或模型异常 | POST 回执仍对应原 Run。详情显示 failed、已知用量和可公开原因 |
| 超出可续读范围 | 服务端给出需要重新取快照的明确结果，客户端丢弃失效游标，不重新提交用户输入 |

### 3.2 浏览器所需的最小查询契约

- `GET /v1/credentials` 只列出服务端登记的凭据引用、显示名、适用供应商和配置状态。登记来源由服务端配置指定，不枚举宿主环境、回传密钥或发起推理。独立验收只使用本地协议服务对应的测试引用。
- 目录和 Thread 列表使用 limit 与不透明 cursor，稳定排序，明确 nextCursor 结束值。`GET /v1/threads` 只列出当前用途的公开摘要，World 关联在 09 的 Session 视图读取。新增或编辑目录使用 revision，归档阻止新引用，历史按执行快照查看。
- `GET /v1/runs/{id}` 为无 Thread 调试提供同一读视图下的公开详情、活动进度和 cursor。订阅 runId，先取快照再续读。诊断片段按需查询，默认不返回完整 Prompt。工具结果按 assistantEntryId 与 callId 展示。
- `GET /v1/events` 一次只允许一种过滤条件。06 仅 threadId 或 runId，09 增加 sessionId。事件类型、runSeq、目标 ID 与公开 data 由 protocol 共享。全局 offset 允许有间隙，同一 Run 出现无法解释的乱序时重新核对快照。
- 新增只读就绪检查 `GET /health/ready` 供 07 的开发脚本等待。库升级、恢复未完成时不报告可受理，不包含目录路径或模型配置，不通过调用模型探活。

### 3.3 协议回归记录

设置 T1 已提交 head=R4、活动 R5。快照 cursor=118 后，119 是其他 Thread 的事件，120 是结果，121 是正文，122 是 R5 完成。客户端从 118 续读，只接收 120–122。重复收到 121 不重复拼接。在回放期间提交 123，确认 stream.ready 的 through 对应该次握手的最高已提交位点，123 在合适一侧出现且只应用一次。重复提交 q1 后用量与模型调用次数都不变。

协议包只输出可序列化类型与校验规则。定义请求、回执、运行详情、历史页、事件和错误的最小正反例。Server 生产的每种载荷应能由浏览器契约读取。不能将 Server 内部 RunRecord 直接作为网络 DTO。

## 四、独立验收门槛

| 用例 | 证据 |
| --- | --- |
| 隔离构建 | 从 00 白名单扩展，临时目录仅放包清单、独立编译配置、必要依赖的锁定信息、protocol 的通用部分、agent、infrastructure、必要 app 文件和本阶段测试。移走其余仓库代码后可安装、建库并启动 |
| 普通行程助手 | 绑定两个测试 Provider 与一个本地查询 Tool，EJS 生成确切消息。两次查询相同车次再回答，本地服务观察到 3 次调用，消息中 2 个工具调用与 2 个结果，Run.usage 只有一份合计 |
| 输入与临时配置 | 移除 History 后历史仓储零读。临时无 Thread 任务有自己的 Run 与合计，模型参数覆盖被拒绝 |
| 历史与分支 | 工具等待中刷新，首屏不含半轮，游标之后先补结果再收正文。分页期间重生成，旧游标仍读原分支 |
| 用量与恢复 | 按 05 的固定用量夹具对照 Run 明细与终态 SSE。回退、重启与事件重放后总消耗不变，窗口变化不冲销费用，未知用量不显示为零 |
| 数据与中断 | 取消不推进 head。成功后的 Run.data 变更可单独收到。重启不重发模型或工具，重复 requestId 不重复计费 |
| 复验 | 完成 09、12 及 13 的切换演练后，用相同复制清单与原测试再次通过，不准靠假 World、空插件壳或替换 Runtime 通过 |

测试传输用本地协议服务，经过真实 Pi Agent、HTTP、SQLite、SSE。额外列明真实供应商是否联调、费用来源、失败复现命令与未验证行为。独立验收通过前不进入 07。

## 五、计划文件树与恢复

```text
新增  /packages/protocol/{package.json,tsconfig.json,src/}       通用公开协议及构建
新增  src/app/{standalone,http,receipts,sse,shutdown}.ts     启动、单一受理、事件流、停机
新增  src/agent/threads/view.ts、src/infrastructure/files.ts  一致性快照、独立数据目录
新增  scripts/verify-core.mjs、test/fixtures/itinerary.ts     隔离构建与本地行程助手
新增  test/{http,sse,standalone}.test.ts、README.md            协议验收与启动命令
新增  /docs/runtime/agent-server-http.md                       请求、查询与事件契约
修改  /package.json、/pnpm-lock.yaml、src/main.ts               工作区命令、依赖和启动入口
修改  package.json、tsconfig.json、src/app/core.ts            独立入口和构建配置
修改  /docs/{README,runtime/agent-server}.md                  索引、复验说明
删除  无
```

失败时保留独立库和复现报告，停止异常入口，按 05 恢复。此阶段不修改原应用启动、打包或部署方式。

| 数据库 | 架构 | 接口 | 依赖 | 安全 | 兼容策略 |
| --- | --- | --- | --- | --- | --- |
| 涉及，读事务 | 涉及 | 涉及，HTTP 和 SSE | 不涉及新增必需库 | 涉及，本地运行范围 | 不涉及旧协议 |
