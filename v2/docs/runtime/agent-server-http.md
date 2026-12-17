# HTTP 与浏览器

基础地址为 http://127.0.0.1:5321。仅接受本机访问。写操作发送 application/json，空操作传空对象。协议定义在 packages/protocol。路径前缀 /v1 表示本独立服务的第一版接口。

| 操作 | 路径和约定 |
| --- | --- |
| 就绪 | GET /health/ready，返回 ready 和 pid |
| 模型、凭据、工具 | GET /v1/models、/v1/credentials、/v1/tools。仅提供公开描述 |
| Agent 与模型配置 | GET、POST /v1/agents 或 /v1/model-configs。POST 传 value，PUT 到 /{id} 传 value、revision 和可选 archived。归档保留历史 |
| Thread | GET、POST /v1/threads。GET /v1/threads/{id}/view 返回 headRunId、history、activeRun、lastRun、全部分支 totals 和 cursor |
| 翻页与回退 | GET /v1/threads/{id}/history?limit=20&cursor=…。POST /v1/threads/{id}/head 传 expectedHead、headRunId。null 表示空链 |
| 提交 | POST /v1/runs。首次受理及同键同参重投返回 202、requestId、runId、status。传 regenerateFrom 时复用原始输入 |
| 查证与停止 | GET /v1/runs?requestId=…、GET /v1/runs/{id}?include=diagnostics、POST /v1/runs/{id}/cancel |
| 审计 | GET /v1/audit 支持 runId、threadId、after、limit。GET /v1/runs 可分页查询跨分支执行 |
| SSE | GET /v1/events?threadId=…&after=…，独立运行使用 runId 过滤。两个过滤条件互斥 |

显式启用演示目录后可直接提交以下无 Thread 请求。

```json
{"requestId":"example-1","modelConfigId":"local","agentId":"menu","input":"看看菜单"}
```

连续对话先创建 Thread，再添加 threadId 和 expectedHead，第一轮为 null。请求键应按用户动作生成，重试沿用原键和原文。服务端先检查请求键，再核对动态 head。无效字段 400，引用缺失 404，修订、并发、请求键或分支冲突 409。提交响应只说明受理结果。调用中的错误由执行记录与事件报告。

Web Host 先取快照，再从其 cursor 续读。SSE 的 id 为全局 offset，事件名 agent，具体种类在 data.type。回放结束时发 stream.ready，through 表示本次握手最高位点。浏览器重连支持 Last-Event-ID。不同流的 offset 可以跳号。手动恢复网络、失效游标或漏读时重取快照。分页游标另行签名，重启后需重新取首屏。历史页只包含成功的完整 Run。在途助手正文、工具和思考来自活动视图。终态使用最终消息替换增量。

当前 Host 保持所选 Thread 的连接，独立测试详情按 runId 观察。草稿只在当前页面内按 Thread 保存。切换页面不会将旧请求改发给新目标。回执未知时先查证，明确重试复用原请求。主动停止与网络中断分别处理。浏览器只保存偏好与选择的 ID，密钥由 Server 进程持有。
