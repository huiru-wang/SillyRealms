# 01　Agent Native 核心架构与完整内存运行时 · 任务清单

[阶段方案](01-foundation.md) · [验收矩阵](01-foundation.md#11-验收矩阵) · [总览](README.md) · [下一阶段](02-tasks.md)

当前为计划，所有任务待实施。完成每项附可重复执行的命令、断言和失败诊断。A01–A12 对应阶段方案中的验收矩阵。

## 一、启动与定义

- [ ] **01.1　独立包与测试入口**　复用 00 的 v2/apps/agent-server，锁定 Pi AI、Agent Core。扩展 typecheck、test 与启动测试，增加 demo:memory，验证无旧 Server、Coding Agent、SQLite 和业务依赖。对应 A01。
- [ ] **01.2　原生类型与请求契约**　定义 AgentDefinition、ModelConfig、四类 PromptNode、ContextStrategy、InputMessage、ToolDefinition、RunScope、AgentRequest、AgentResult、RuntimeNotice。复用 Pi 原生消息与 Usage。对非法字段、消息伪造和执行选项覆盖做反例。对应 A02、A12。
- [ ] **01.3　启动目录与解析**　实现 createAgentRuntime、目录索引和临时定义校验。验证同名冲突、未知引用、节点 ID、模型参数、目录与临时定义隔离。对应 A02、A12。
- [ ] **01.4　模型绑定和离线流**　映射 providerId、modelId、credentialRef、temperature、thinkingLevel、maxOutputTokens。用固定流记录每次送模的角色和选项，另测凭据失败、off 和温度 0。对应 A03。

## 二、受理与执行

- [ ] **01.5　内存记录**　实现 Thread、Run、Entry、RunRecord，提供创建、占用与受理、追加、只读查询、成功历史和终态提交。验证没有 await 间隙导致双受理，调用方改动副本不写穿。对应 A09、A12。
- [ ] **01.6　上下文**　实现静态模板、Input、History、Messages 的按序展开与来源记录。覆盖重复节点、零读取、整组裁剪、无 Thread、示例消息和空输出错误。对应 A04、A05。
- [ ] **01.7　工具绑定**　实现本次工具查找、参数声明、AgentTool 适配、按助手 Entry 配对、串行执行和信号检查。用可暂停的菜单工具对照事件数和实际执行数。让两个 Thread 交错调用同一工具和参数，核对各自的数据来源及续调结果。对应 A07、A09。
- [ ] **01.8　唯一执行链路**　从 run 一次进入 runAgentLoop，绑定 StreamFn、prepareRequest、convertToLlm 和收尾规则。验证首次调用与续调共享配置，执行上限生效且无第二套循环。对应 A03、A05、A11。
- [ ] **01.9　消息采集与流式观察**　明确首个 prepareRequest 之前属于输入回放。按完整新增消息保存，按调用身份配对。覆盖历史重放、合成 system、重复结束、Thinking、文本增量和监听器异常。对应 A05、A06、A07。

## 三、计量与终态

- [ ] **01.10　原生用量**　实现纯函数合并与计量来源判断。校验工具自身消耗、可选子集、费用来源、缓存、已知零值、partial 和 unknown。不得给 Pi Usage 增加字段。对应 A10。
- [ ] **01.11　取消与错误**　贯通 AbortSignal。对准备、模型流、工具、提交前后分别停顿并取消。验证重复请求、异常 agent_end、循环抛错、截断与未配对工具不误判成功。对应 A08、A11。
- [ ] **01.12　统一提交与释放**　成功仅推进对应 Thread 一次，失败或取消保留记录与消耗，释放活动资源。验证下一次从原成功前序接续，终态通知可查到已提交结果。对应 A08、A09。

## 四、交付

- [ ] **01.13　三次连续运行**　按方案第 10 节运行 R1、R2、R3。对 R1 做 JSON 往返，R2 带回历史，R3 不指定 Thread。核对 4 次模型调用、1 次真实工具执行、3 个 Run、8 条 Entry、T1 的 6 条历史、330 + 45 + 10 = 385。对应 A05、A06、A10。
- [ ] **01.14　独立复验和交接**　运行类型检查、离线测试和示例。逐项附 A01–A12 的通过或失败证据，记录真实供应商未验证项。整理可复用夹具与执行断言供 02 接入 SQLite。实施后更新新系统运行文档。

**阶段门槛**　测试必须通过真实 Pi 循环。允许替换模型流，禁止直接返回预制 AgentResult。进程退出后无恢复保证。不得用数据库、HTTP 或业务模块掩盖内存运行时缺失的行为。
