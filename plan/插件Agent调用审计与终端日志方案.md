# 插件 Agent 调用审计与终端日志

## 表结构

`plugin_run_data` 是插件运行时数据读写区。它的 `data_version` 描述插件业务数据格式，`plugin.runData.getRecord(runId)` 依赖该版本返回轮次记录。

新增服务端专用表 `plugin_audit_log`，一次已结算的调用一行。本期只接入通过绑定校验的插件 `capabilities.runAgent`。审计的写入和字段取值由服务端控制，首版通过本地 SQLite 只读查询。插件 SDK 的运行时数据接口只访问原业务表。

| 列 | 设计 |
| --- | --- |
| `invocation_id` | TEXT PRIMARY KEY NOT NULL，复用 SSE 和调用结果里的 invocationId |
| `record_type` | TEXT NOT NULL，当前为 capabilities.runAgent |
| `session_id` | 非空会话 ID，建议引用 sessions(id) 并随会话删除 |
| `run_id` | 可空普通 TEXT，有明确的父轮次时填写。当前独立 Agent 调用写 NULL |
| `plugin_id` | 非空普通 TEXT，保存服务端核验的插件 ID |
| `data_json` | 合法 JSON 对象，保存调用信息、可见模型输出和用量 |
| `created_at` | 发起调用时的毫秒时间戳，耗时在 JSON 的 durationMs 中记录 |

审计表以 invocation_id 唯一标识调用；plugin_id 和 run_id 均可重复，也不引用插件安装记录或叙事 Run。按 (session_id, plugin_id, record_type, created_at DESC) 建普通索引。模型调用流水没有 data_version 列。

## Agent 流水内容

下面是一次成功调用的 `data_json` 示例，ID、模型名和数量为示例值。

```json
{
  "pluginVersion": "1.0.0",
  "componentId": "Suggestions",
  "contextKind": "session",
  "model": {"modelConfigId": "chat", "providerId": "example", "modelId": "example-chat"},
  "effective": {"maxOutputTokens": 160, "thinkingLevel": "off"},
  "status": "completed",
  "text": "问掌柜谁最后离店。",
  "finishReason": "stop",
  "durationMs": 842,
  "usage": {
    "knownUsage": {"inputTokens": 236, "outputTokens": 29, "totalTokens": 265, "cacheReadTokens": 160, "cacheWriteTokens": 0},
    "recordedRequestCount": 1,
    "unknownUsageRequestCount": 0
  }
}
```

- 插件版本、组件取自首次匹配的绑定和服务端清单。斜杠命令存在 trace 时携带 commandId 和 commandExecutionId。同一次命令每调用一次 Agent 都产生单独一行。
- `completed` 保存原样返回插件的完整可见文本，含换行，保留 stop 或 length。length 保存实际收到的截断结果。有可见输出后失败时用 `partialText` 保存已发出的 delta 文本；其余失败只保存已知字段。输入 messages 供 Debug 终端排查，API Key、请求头及原始供应商报文排除在流水之外。
- `rejected` 表示身份已校验、在 created 前失败，例如会话忙或缺少凭据。`stopped` 表示 created 后失败、取消、超时或关服。记录标准 errorCode 及已知的 stopReason。
- `usage` 直接使用现有 RunUsage。cacheReadTokens 大于零表示本次明确读到了缓存，cacheWriteTokens 表示写入缓存的 token 数。inputTokens 已含缓存读写。unknownUsageRequestCount 大于零表示计量不完整，已知计数为零不能据此判为未命中。无需另存 cacheHit、命中率或复制 token 列。

例如在本地以只读方式查询某个插件最近调用的输出和缓存用量：

```sql
SELECT invocation_id, created_at,
       json_extract(data_json, '$.status') AS status,
       json_extract(data_json, '$.text') AS output,
       json_extract(data_json, '$.usage.knownUsage.cacheReadTokens') AS cache_read_tokens,
       json_extract(data_json, '$.usage.unknownUsageRequestCount') AS unknown_requests
FROM plugin_audit_log
WHERE session_id = :session AND plugin_id = :plugin AND record_type = 'capabilities.runAgent'
ORDER BY created_at DESC, invocation_id DESC LIMIT 20;
```

## 写入与终端日志

1. 通过会话访问检查与首次插件绑定校验后分配 invocationId，取身份及开始时间快照。将准备阶段和模型调用纳入同一个结算出口；等待凭据后的绑定复核继续生效。系统与世界卡调用只走原调用流程及 Debug 日志。
2. 准备拒绝、成功或停止时，由服务端调用插件仓储的审计专用方法，向 plugin_audit_log 执行一次 INSERT 写最终快照；无 SSE 订阅、未开 Debug 也写入。每次调用的可见分片只在内存中收集供异常退出使用。用主键保障重复结算不会追加第二行。数据库故障记录带 ID 的服务端诊断，保留原模型结果或原错误，避免重新调用模型。执行中会话被删时跳过该会话的结算。此设计记录已结算流水，进程强退前尚未结算的调用可能缺行。
3. 终端沿用 pnpm debug、SERVER_DEBUG=true 和 --debug。从主叙事 TurnLog 提取共同的开关、卡片队列和消息打印；保留叙事摘要及事件格式。capability 卡显示调用方、同一个 invocationId、会话、插件和组件、实际模型与生效选项。在现有 stream 包装器打印传给 Pi 的 transcript.messages，结尾显示结果状态、耗时、用量及缓存读写。跳过逐 token 输出，所有出口关卡，和主叙事并发时整卡连续输出。

## 数据库升级与运行时数据验证

当前基线是 SQLite v41。在升级事务中仅新增审计表及其索引，空库使用相同的 DDL。针对旧版逐版校验 schema 对象，原支持的 v36–v40 继续走原有升级链。如果其他功能先发布 v42，实施时顺延版本。审计从本功能部署后开始积累。

迁移测试准备含真实轮次数据的旧库，核对升级前后 plugin_run_data 的 DDL、索引、复合主键、外键及记录一致。通过原 getRecord 接口验证 dataVersion 和 data；再触发插件 Agent 调用，验证只有审计表新增一行，插件运行时接口只返回已有业务记录。

## 计划文件树

```text
apps/server/src/
  infrastructure/database/
    schema.ts, connection.ts, workspace.ts      修改 · 表、索引、逐版升级与库头校验
    migrate-v41.ts                             新增 · 按当前基线命名，新增审计表和索引
    connection.test.ts, migrate-v36.test.ts    修改 · 新旧库结构、运行时数据及重开验证
  domains/plugins/
    repository.ts, service.ts                  修改 · 提供服务端专用的审计追加方法
    routes.test.ts                             修改 · 验证运行时接口只读插件业务记录
  domains/capabilities/
    agent.ts, agent.test.ts                    修改 · 统一结算、输出与用量、边界测试
    action-suggestions.test.ts                 修改 · 使用真实数据库核对插件调用
    agent-log.ts                               新增 · capability 终端卡片格式
  infrastructure/logging/debug-card.ts         新增 · 共用开关、消息打印与排队
  domains/narrative/turn-log.ts, turn-log.test.ts
                                               修改 · 复用卡片并验证并发输出
apps/server/eslint.config.mjs                   修改 · 将审计表登记到插件域仓储的表清单
docs/runtime/
  server-plugins.md, server-events.md, server-narrative.md
                                               修改 · 流水内容、SSE 关联及 Debug
  server-http.md, local-development.md, desktop.md, android.md
                                               修改 · 同步数据库版本与升级范围
```

本次设计仅调整插件流水存储及调试输出，现有领域划分和仓储原则适用。
