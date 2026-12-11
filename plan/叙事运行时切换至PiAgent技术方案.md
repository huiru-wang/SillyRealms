# 叙事 Agent 接入设计

本次实施范围是无工具的 Pi Agent 和一个真实会话的试用入口。第一版的成功标准是：开发者从现有 Web 舞台发送或重新生成一条消息，能在 Server 日志中确认这次尝试进入了 Pi Agent，随后从既有 Run 查询读到正确的回复和计量。

## 为什么要改接入点

改造前，`domains/agent/index.ts` 用 `collectModel` 收集模型流，`infrastructure/model/adapters/pi/agent.ts` 却负责创建 Agent、提供工具集和决定是否继续。类型上，整个 Agent 被表示成 `ModelClient['stream']`。该类型表示一次模型调用，现有收集器会拒绝第二个 request_started。将来一次工具检索发生两次模型请求时，这个边界会把合法续调判成错误。另一个问题是 `app/server.ts` 的正常装配没有选择实验实现，当时只有函数测试能走进 Pi 循环。[现有正文执行](../apps/server/src/domains/narrative/execute.ts) · [单次请求收集](../apps/server/src/infrastructure/model/collect.ts) · [启动装配](../apps/server/src/app/server.ts)

## 职责与调用位置

| 模块 | 拥有的决定 |
| --- | --- |
| `domains/narrative` | 受理玩家输入、加锁、准备 context、发布 SSE、持久化与重生成。消费一次正文执行结果。迁移期间，原单次模型路径仍归此域。 |
| `domains/agent` | 执行一个叙事 Agent 回合。拥有本次工具集、步骤结束条件、玩家可见输出和整次尝试的请求计量。公开入口在 index.ts，真实的 runAgentLoop 调用在本域私有的 pi/run.ts。 |
| `infrastructure/model` | 解析一次模型请求、应用有效参数、打开供应商原生流、转换单次输出和用量。模型目录与实际请求使用应用装配的同一份 Pi 模型服务；模型层不能启动 Agent。 |
| `domains/context` | 从 SR 捕获有序消息、状态、材料和摘要，维护预算与 checkpoint。Pi 接收已编译的消息。 |
| `app` | 装配执行器并按 sessionId 选路，在每次受理时选定一次。前端沿用现有发送、停止、再生和事件接口。 |

```mermaid
flowchart TD
    W[Web 舞台] --> N[narrative 受理或重生成]
    N --> C[context 准备有序消息]
    C --> S{本次受理选定的执行器}
    S -->|试用会话| A[domains/agent 执行一个回合]
    A --> P[domains/agent/pi/run.ts 调用 runAgentLoop]
    P -->|streamFn| M[infrastructure/model 发起一次模型请求]
    S -->|其他会话| D[narrative 单次生成]
    D --> M
    A --> R[narrative 结算与 SSE]
    D --> R
```

**SDK 边界。** 将现有“所有 Pi 包只能由 model 目录导入”的 lint 约束按包拆开。pi-agent-core 的生产导入只允许出现在 `domains/agent/pi/`；pi-ai 原生请求的准备和发送继续属于 `infrastructure/model/adapters/pi/`。两个 Pi 适配部分在装配处连接。给 Agent 私有适配器绑定本次原生 model、已转换 messages 和 streamFn；复用现有 PiRequest 与参数、用量归一化逻辑。SDK 专属装配类型只在这些适配边界间使用，narrative、context、路由和会话读模型只见 SR 类型。架构测试分别约束这两个包的导入，对普通业务模块、反向依赖和跨域内部文件继续设限。

## 一次执行的契约

正文执行器接受**本次已编译请求、取消信号、输出观察者**，返回**本次尝试的最终或部分助手快照、结束原因、已发出请求的计量和已接收输出的标记**。公共执行类型显式命名，摆脱对某个收集函数 ReturnType 的依赖。执行器由组合根绑定；业务调用方只调用 executeBody。Agent 实现以函数或已有对象方法提供这一契约，首版无需注册中心。

- **启动。** 发送与重生成共享一个接入点。每次尝试新建 Pi 循环，把编译好的消息完整放入初始 context，初始 prompts 为空，保留消息角色及次序，避免再次注入玩家输入。首版工具集为空，在第一步结束；遇到意外工具请求按现有 tool_execution_unsupported 结算。
- **计量。** requestId 和开始时间在真正打开供应商请求时产生。复用单次请求的收集逻辑；Agent 按尝试汇总独立回执。准备阶段失败产生零笔主请求，已发出但供应商未报告 usage 的请求产生一笔未知用量。现有 main.context 关联实际被该组成快照描述的首个请求。成功摘要仍由 context 单列。禁止把整个循环伪装成一个模型请求。
- **输出与取消。** 无工具回合可立即流出本次助手正文，历史回放和内部生命周期事件不发给舞台。收到 Pi 结束只是取得候选结果。由 narrative 复核执行身份、提交事务并发布唯一终态。停止时向运行中的 Pi 和模型传同一个 signal；本地结束等待、保留已观察到的部分输出，并忽略收尾后到达的增量。
- **配置、材料和再生。** 模型继续按会话覆盖、预设绑定解析，沿用本次捕获的采样和推理选项。模型凭据在宿主请求边界使用。世界书与角色照现有规则激活并随有序消息进入 Pi。已有 sessions、runs、entries 和材料结算事务足够。再生时保留逻辑 runId 和原 userEntryId，重新分配 assistantEntryId，从修复后的 tip 创建新循环，清除上次尝试的影响。

## 如何用前端试用

建议先支持源码 Server 的一个启动参数 `SERVER_NARRATIVE_AGENT_SESSION_ID`，值为一个**已有**会话的精确 ID；缺省关闭试用。CLI 解析环境变量，通过 ServerOptions 交给组合根。程序化启动可显式传同一选项。这样既有舞台就能试用，无需先往数据库、会话设置或 Web 中加入永久模式开关。

在调试启动时指定 ID，进入该会话正常发送，再点重新生成。已有的 run 创建日志增加 `bodyExecutor`，值为 `pi-agent` 或 `model`，按 runId 和 assistantEntryId 对照真实模型请求及终态。其他会话仍走默认执行器。移除试用参数并正常重启即可恢复默认。一次尝试只执行所选路径，失败直接按该尝试结算；跨执行器自动重发会导致重复计费和输出。试用通过后，切换默认值属于独立发布决定。

## 后续工具检索

第一个有实际用途的扩展可以是只读资料检索。工具的定义和可发现范围由 Agent 域管理，调用方注入绑定本世界的只读能力。常驻和关键词资料继续由 context 自动装载。工具返回的正文通过原生 toolResult 进入**本次**续调；在同一步再追加一条 user 材料消息会重复占用预算。若希望跨轮记住已读资料，收集实际返回正文的条目，按 materialId 与已有快照去重，交给 narrative 在有正文的结算事务中提交。搜索候选和实际读取需区分。

开放首个工具时再增加逐步预算、工具调用次数上限、模型步骤输出的可见性判定。含工具调用的中间正文先暂存，避免把工作草稿当成剧情。验收以“两次模型请求、一条配对回执、一个正式助手回复、一次 Run 终态”为准。该阶段按实际工具定义增量设计，不在本次创建工具目录、插件协议或第二套会话历史。

## 计划变更文件树

以下相对当前工作区，包括未提交的实验代码。路径变更均为计划。

```text
apps/server/
├── eslint.config.mjs                         修改，按 SDK 包与适配职责限制依赖方向
└── src/
    ├── app/
    │   ├── server.ts                         修改，CLI 解析试用 ID，传入组合根
    │   └── usecases.ts                       修改，组装两个执行器、绑定模型能力和选路
    ├── domains/
    │   ├── agent/
    │   │   ├── index.ts                      修改，公开 SR 叙事 Agent 执行入口与类型
    │   │   ├── execute.ts                    新增，回合策略、输出及请求回执汇总
    │   │   ├── pi/run.ts                     迁入并改写，私有 Pi Agent Core 驱动
    │   │   └── execute.test.ts               迁入集成用例，覆盖发送、停止、再生和选路
    │   └── narrative/
    │       ├── index.ts、start.ts、types.ts   修改，受理时选定并传递正文执行器
    │       ├── model-call.ts                 修改，保留单次模型正文执行实现
    │       └── execute.ts                    修改，只调用本次已选执行器并负责结算
    ├── infrastructure/model/
    │   ├── collect.ts                        按需提取单次计量逻辑，保持一次请求的约束
    │   └── adapters/pi/
    │       ├── client.ts、request.ts          修改，向装配方提供单次原生请求绑定
    │       ├── agent.ts                      移除，循环迁到 domains/agent/pi/run.ts
    │       └── agent.test.ts                 移除，业务链路测试迁到 domains/agent/
    └── testing/architecture.test.ts          修改，验证 agent-core 和 pi-ai 各自的边界
docs/runtime/server-narrative.md              修改，记录实际接入位置和试用方法
```

任务和验收见[实施任务](./叙事运行时切换至PiAgent实施任务.md)。业务行为只更新 runtime 文档。
