# 02 · Agent Runtime 的 RunData 与 run.completed 验收记录

2026-12-23 在 `391330517fce8a99e1149a10c8b3239f5cf5d059` 上进行本地验收。开始前工作区干净，依赖已安装。Node v22.23.2，pnpm 10.12.1。范围止于 02，未实施 World 轮次状态、数据库迁移、部署或对外发布。

## 任务与检查结果

- [x] R1.1–R1.4　扩展 v8 清单及脚本类型，按预设与本次请求筛选实例，校验导出签名和默认开关。
- [x] R2.1–R2.4　按阶段暂存 RunData，在原受理事务合并写入，限制历史读取及后台原轮读写。
- [x] R3.1–R3.5　成功结算后独立分派，绑定通知目标，限制并行数，验证撤销、替换和关闭。
- [x] R4.1–R4.5　复用最后一次叙事输入，限制模型调用，关联观测节点，核对两轮交错执行。
- [x] R5.1–R5.2　更新作者指南、运行时文档、服务端边界和插件开发参考，复跑公共检查、专项用例和插件构建工具。

| 检查 | 分节执行 | R5 复验 |
| --- | --- | --- |
| 公共检查 | 全部通过，架构 22/22 | 全部通过，架构 22/22 |
| R1 注册和选择 | 14/14 | 14/14 |
| R2 事务和原轮存储 | 23/23 | 23/23 |
| R3 分派及回归 | 39/39 | 57/57 |
| R4 模型与观测 | 60/60 | 62/62 |
| R4 浏览器 | 7/7 | 7/7 |
| R5 插件构建工具 | — | 3/3 |

各组用例有重叠，数量按命令单列。R3 和 R4 都包含 `tests/run-completed-hook.test.ts`，复验时已增加模型分析、重复分派、结算回滚与恢复、写入及通知失败的用例。公共检查和各节命令均通过，构建沿用基线已有的前端分块大小警告。

补充执行 `pnpm test`，共通过 321 项。其中架构和冒烟测试 24 项、服务端 128 项、桌面端 4 项、网页端 14 项、根目录跨包测试 151 项。浏览器专项单独运行。

## 复现命令

在仓库根目录执行。变更前先跑公共检查，分节执行 R1 至 R4。R5 从公共检查开始按以下顺序复跑。

```sh
# 公共检查
git status --short
node --version
pnpm --version
pnpm build
pnpm typecheck
pnpm lint
node --test tools/architecture/check.test.mjs
git diff --check

# R1
pnpm build
pnpm typecheck
pnpm exec vitest run apps/server/src/platform/plugins/manifest.test.ts apps/server/src/platform/presets/store.test.ts tests/plugin-runtime.test.ts

# R2
pnpm build
pnpm exec vitest run apps/server/src/platform/threads/run-data.test.ts tests/provider-run-data.test.ts tests/run-deletion.test.ts tests/session-lifecycle.test.ts

# R3
pnpm build
pnpm exec vitest run apps/server/src/infra/script/index.test.ts apps/server/src/platform/session-runtime/hooks.test.ts tests/run-completed-hook.test.ts tests/plugin-runtime.test.ts tests/session-events.test.ts tests/server-faults.test.ts

# R4
pnpm build
pnpm exec vitest run apps/server/src/platform/agent/execute.test.ts apps/server/src/platform/trace/recorder.test.ts tests/run-completed-hook.test.ts tests/trace.test.ts
pnpm exec vitest run --no-file-parallelism tests/stage/plugins.spec.ts tests/product/observation.spec.ts

# R5
pnpm exec vitest run tests/plugin-builder.test.ts

# 补充回归
pnpm test
```

## 行为证据

- **真实 QuickJS 与本地 HTTP 模型**　`demo/quest` 和 `demo/peer` 同时选中，单轮收到 3 次模型请求。主叙事只计 12 Token，两个独立的 `complete` 各计 12 Token。两个订阅页面分别收到两个插件的通知。主历史只增加玩家与助手各一条消息。每个插件并发提交两次有效指令，第二次收到拒绝，宿主记录 `AGENT_CALL_LIMIT_EXCEEDED`。无效参数不占用次数。
- **请求内容与失败**　对比回环模型收到的载荷，临时资料、合并后的系统消息、工具交互与声明沿用最后一次叙事输入，末尾恰好追加最终回复和各自的 user 指令。脚本模型另测摘要与压缩、`phase: 'direct'`、零重试、预算不足时零次分析请求、截断和工具调用失败。模型绑定变化在读取凭据前拒绝。
- **原轮与下一轮**　第一轮分析等待超过 10 秒，断开并重连后主叙事已完成，`activeRunId` 为空。第二轮先完成并发布自己的版本 1，放行第一轮后只向第一轮目标发布版本 1。存储用例单独核对受理前 `throughEntryId`、空历史、同一回调共享游标、跨轮隔离、冲突保留现值与删尾后拒绝读写和发布。
- **观测与清理**　第一轮主执行在后台分析期间已完成，`pendingNodes` 从 2 变为 0，结束时间和用量不变。来源节点的 `childExecutionId` 与子执行的 `parentRunId`、`parentNodeId` 对应。写入版本、冲突和通知失败分别记录，无私有值或通知正文。关闭观测及模拟观测存储失败时仍能推理、写入和通知。单实例挂起 16 个任务时拒绝第 17 个，另一来源仍运行。实例撤销后等待 16 个任务清理。另测 QuickJS 退出、替换与关服取消模型信号、旧引用失效。
- **浏览器**　Playwright 使用本机无头 Chrome，验证分析期间重新进入会话、继续下一轮，以及从原轮实现节点打开分析的原始请求。
- **未覆盖**　没有调用付费模型或外部服务商，未验证真实计费、缓存命中或原生设备。没有执行 World 业务验收。

## 恢复与留存

仅使用隔离临时根。变更前封存源码、原有构建、重建后的程序与 SDK、发行插件包和空测试根。基线构建归档 `base.tar.gz` 的 SHA-256 为 `991866d08f7217dbbdc9c4be763ded877de8280f2bf257b42056f6f4d699f539`。恢复时在独立目录同时还原匹配的源码、构建、插件包和测试根，避免覆盖之后的工作区改动。验收构建和日志另存于本地临时备份目录，测试夹具负责释放服务、浏览器和临时数据。
