# 03 · 世界卡轮次状态与自动结算验收

2026-12-23 在 `391330517fce8a99e1149a10c8b3239f5cf5d059` 加[已验收的 02 工作区](02-runtime-verification.md)上实施。保留已有工作区内容。环境为 Node v22.23.2 和 pnpm 10.12.1，主工作区已安装依赖。仅使用本地临时数据根。

## 范围与结果

- [x] W1.1–W1.4　留存 0.8 原包和存档，升级 0.9，校验卡片、存储隔离和覆盖限制。
- [x] W2.1–W2.4　开局与存档在同一事务创建，按历史上界继承，临时注入，验证异常及回滚。
- [x] W3.1–W3.5　定向读取、按版本批量更新、空闲检查和最外层事务提交后的单次通知。
- [x] W4.1–W4.4　Frame 与 SDK 接入、合并查询、按来源和版本刷新、跨标签编辑与切档。
- [x] W5.1–W5.4　复用完成 Hook 结算、校验模型结果、隔离迟到写入和费用，验证重启不补发。
- [x] W6.1–W6.2　更新作者和运行时文档、服务端边界及插件参考，验证新旧程序、发行卡及全量回归。

| 检查 | 首次通过时的结果 | 最后复验 |
| --- | --- | --- |
| 公共检查 | 架构 22/22 | 架构 23/23，构建、类型、lint、差异检查均通过 |
| W1 | 25/25 | 全量回归包含同组用例 |
| W2 | 架构 23/23，业务 21/21 | 44/44 |
| W3 | 架构 23/23，业务 19/19 | 38/38 |
| W4 | 服务端 17/17，浏览器 10/10 | 服务端 36/36，浏览器 11/11 |
| W5 | 服务端 55/55，补测后 58/58，浏览器 9/9 | 服务端 60/60，浏览器 9/9 |
| W6 | pnpm test 354/354，舞台 40/40，产品 17/17 | pnpm test 356/356，舞台 40/40，产品 17/17 |

分节用例有重叠，按命令分别计数。复验包含后续新增的世界卡用例。最新 pnpm test 中架构与冒烟 25 项、服务端 129 项、桌面端 4 项、网页端 14 项、根目录跨包 184 项。基线已有 Vite 分块大小提示及 Node SQLite 实验性提示。

## 行为证据

- 本地脚本模型的无工具交易共收到两次请求，主叙事一次、World 结算一次。结算复用原请求消息，末尾追加最终助手回复和一条临时指令。脚本每次报告 12 Token，主叙事只计 12。原轮的 `run.completed` 来源节点保存独立子请求 ID、结算结果、版本及通知计数。无可用预算时只有叙事请求。
- 每个有状态的主线轮次写一行 `world/state`，无表结构变更。开局及继承各从版本 1 开始。交易把 500 元和 0 个番茄一起改为 400 元和 10 个，版本升至 2。两页收到同一条带原轮 ID 的 `world` 通知。空补丁、相同值、回滚和失败均不增版本、不发变化事件。组件批量修改无需模型。
- 结算提交前开始下一轮，下一轮保持 500 和 0。提交后开始则继承 400 和 10。两种情况下新轮版本均从 1 开始。删尾、换卡、同版本抢先修改分别产生 `RUN_DELETED`、`WORLD_CONFLICT`、`VERSION_CONFLICT`，主叙事保持成功。投递失败不撤销已提交的数据。关页、重连和离线重启不增加请求。
- 用最新构建的 Threads 入口在内存 SQLite 写入 1,000 轮，前 997 轮有快照。默认查询返回第 997 轮，指定第 1 轮直接读取。两次各返回一行并解码一次。指定第 998 轮返回零行、解码零次。查询计划使用 `runs_page` 和 `run_data` 主键，不读正文和摘要。这里统计返回候选行数，连续无记录的轮次仍需按索引向前查找。
- 浏览器使用 Playwright 驱动本机无头 Chrome。覆盖多标签、切档、重进、删除、同名插件通知、字段缺失、显式 null、0、false、空字符串、滞后响应补读和冲突保留草稿。结算时可先看到正文并继续输入，余额与背包刷新无需额外 `runs.get`。
- 本次只使用可控模型与模拟的远程版本目录。未调用付费模型、真实远程发布服务，未验证原生设备、真实模型判断准确率或服务商实际费用。未做生产迁移、部署或发布。

## 升级和恢复演练

实施前停服留存 0.8 原包、存档、源码、发行源及匹配的程序和 SDK。独立副本分别用新版读取和原程序恢复。两边的 global.night 为 true、session.hp 为 4，原包一致，均未新增 RunData 行。新版按 run 查询得到缺失结果。新版从旧档导出的 0.8 ZIP 无法直接导入，修改协议并重新打包后验证通过。发行卡 driving 和 inn 只改协议号，均通过导入。

临时根内的 `sources.tar.gz`、`program.tar.gz`、`save08.tar.gz` 分别保留实施前源码、构建与存档。恢复演练在隔离目录解压对应副本并离线安装锁定依赖，未覆盖当前工作区。旧程序只打开匹配的旧存档，回退到该副本会失去之后的变更。本机归档目录为 `/private/tmp/sr-03.08IktFVD`。其中还包含验收构建 `accepted.tar.gz`、检查日志 `checks.log` 和 `SHA256SUMS`。已用 `shasum -a 256 -c SHA256SUMS` 核对四份归档。临时数据库和恢复工作区已清理，三个存档副本关闭后的 SQLite 完整性检查均返回 ok。

## 失败与修正

- W1 首次 24/25。重命名字段的测试仍使用原字段的规则路径，导入提前失败。同步改名后验证到了预期的换卡冲突。
- W4 首次浏览器 9/10。原 Playwright 夹具的单页上下文不能再打开第二个标签。改用显式浏览器上下文后单例及整组均通过。
- W5 的补充类型检查发现测试把可选 executionId 直接当作字符串使用。增加存在性断言后复验通过。
- 复查补充了拒绝不安全 JSON 键、叙事进行中禁止改值、序列化失败丢弃草稿、换卡后读取新版规则，以及脚本传非主线目标时拒绝读取的断言。
- SDK 类型用例先复现了写入结果混用的问题。按作用域区分 `update` 和 `set` 的返回类型后，轮次写入可直接访问版本，global 和 session 仍可直接访问字段错误信息。类型用例初版声明了只用于类型推导的变量，lint 未通过，改为直接校验结果类型。独立编译比较了变更前后的 SDK，已有 11 个 JavaScript 文件逐字节相同。

## 实际检查命令

分节先补测试后实施。W6 在公共检查之后运行。收尾时重跑公共检查、W2 至 W5 的专项测试及 W6 全量套件。最后的 SDK 类型收窄单独验证，再复跑公共检查。相同命令的多次执行合并列出。

```sh
# 公共检查，实施前与 W6 各执行
git status --short
node --version
pnpm --version
pnpm build
pnpm typecheck
pnpm lint
node --test tools/architecture/check.test.mjs
git diff --check

# W1
pnpm build
pnpm typecheck
pnpm exec vitest run tests/world-library.test.ts tests/world-saves.test.ts tests/world-provider.test.ts tests/world-state.test.ts

# W2
pnpm build
node --test tools/architecture/check.test.mjs
pnpm exec vitest run apps/server/src/world-provider/provider.test.ts tests/world-saves.test.ts tests/world-run-state.test.ts tests/run-deletion.test.ts

# W3
pnpm build
node --test tools/architecture/check.test.mjs
pnpm exec vitest run tests/world-state.test.ts tests/world-run-state.test.ts tests/server-faults.test.ts

# W4
pnpm build
pnpm typecheck
pnpm exec vitest run tests/world-state.test.ts tests/world-run-state.test.ts tests/run-deletion.test.ts
pnpm exec vitest run --no-file-parallelism tests/stage/world.spec.ts tests/stage/plugins.spec.ts

# W5
pnpm build
pnpm exec vitest run tests/world-run-state.test.ts tests/run-completed-hook.test.ts tests/trace.test.ts
pnpm exec vitest run --no-file-parallelism tests/stage/world.spec.ts tests/product/observation.spec.ts

# W6
pnpm test
pnpm test:stage
pnpm test:product

# 补充检查
pnpm --filter @sillyrealms/sdk typecheck
pnpm exec eslint packages/sr-sdk/src/run-state.types.ts
pnpm --filter @sillyrealms/sdk exec tsc --outDir "$BACKUP/sdk-typed"
pnpm exec vitest run apps/server/src/infra/sqlite/transaction.test.ts
pnpm exec vitest run --no-file-parallelism tests/stage/world.spec.ts tests/stage/plugins.spec.ts -t 'batches run fields'
```

`BACKUP` 指本机归档目录。以下为隔离演练使用的临时脚本。建档和恢复分别在匹配的旧程序上执行，升级和重打包验证在新程序上执行，每项各通过 1/1。脚本随本地验收副本保留。

```sh
SAVE_MODE=create pnpm exec vitest run tests/verify-old03.test.ts
pnpm install --offline --frozen-lockfile
SAVE_MODE=restore pnpm exec vitest run tests/verify-old03.test.ts
SAVE_MODE=upgrade pnpm exec vitest run tests/verify-old03.test.ts
pnpm exec vitest run tests/verify-repack03.test.ts
node --input-type=module < "$BACKUP/read-check.mjs"
```
