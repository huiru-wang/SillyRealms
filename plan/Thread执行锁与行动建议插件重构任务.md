# Thread 执行锁与行动建议插件重构任务

2026-12-17 · 待实施 · [技术方案、变更范围与文件树](./Thread执行锁与行动建议插件重构方案.md)

本清单以 V1 为基线，所有复选框均表示后续工程任务。前期调查数据不计作实施验收。测试使用临时工作区、SQLite、受控 Pi 模型与无真实密钥的凭据夹具。保留工作区中已有的无关改动。

## 实施顺序

```mermaid
flowchart LR
    A["T1 并发契约测试"] --> B["T2 正式写入凭证与路由"]
    B --> C["T3 数据、工具和前缀验证"]
    D["T4 源码与组包"] --> E["T5 手动建议"]
    D --> F["T6 自动预测"]
    D --> G["T7 设置兼容"]
    E --> H["T8 舞台与端到端验收"]
    F --> H
    G --> H
    C --> H
    H --> I["T9 分发与恢复演练"]
    I --> J["T10 文档和交付"]
```

### T1　建立并发测试基线

- [ ] 在 [thread-routes.test.ts](../apps/server/src/domains/threads/operations/thread-routes.test.ts) 找出正式进行中拒绝临时调用、临时占用阻止读写和准备阶段互斥的旧断言。按下表逐项替换有意变更的部分，保留正式冲突、授权、停服、回滚和错误码断言。
- [ ] 使用可手动放行的 Promise 控制准备、首个模型请求、工具续调与结束时刻。第一项仍挂起时确认第二项已进入模型，不能仅看两次最终成功。不要用固定 sleep 猜测时序。
- [ ] 按请求输入区分模拟响应，重新安排原有 provider 响应队列和调用次数，先记录改造前预期失败。分别验证 JSON、SSE 以及绕过 HTTP 的 Runtime 直调。

| 用例 | 首个操作挂起时启动 | 必须观察到 |
| --- | --- | --- |
| C1 | run → 同 Thread run | 准备、生成、工具执行、停止和结算前均拒绝第二次正式写入，409，无额外正式记录 |
| C2 | run → 同 Thread execute | 历史可组装时进入临时推理。首个 Run 的持锁身份、状态和停止能力不变 |
| C3 | execute → 同 Thread run | 无需等待临时任务，正式请求得到受理 ID，可先结束 |
| C4 | execute → 同 Thread execute | 两次都能进入推理。取消其中一个不影响另一请求，结果、事件、用量各自独立 |
| C5 | execute → run → 取消 execute → 第二个 run | 正在运行的正式锁继续有效，第二个 run 仍被拒绝 |
| C6 | 不同会话同 Thread ID、同会话不同 Thread、未绑定 execute、complete | 保持既有隔离和并行行为，未绑定的两种调用不读历史 |
| C7 | 无活动内存凭证但存在未结算正式记录 | 正式受理仍被阻止。临时任务不因该记录被入口拒绝，不负责恢复该 Run |

### T2　限定 Thread 锁归属

依赖 T1。

- [ ] [routes.ts](../apps/server/src/domains/threads/routes.ts) 仅对绑定的 `execute` 用目标存在性校验替换空闲校验。保留会话授权、请求结构、停服和预流式失败处理。正式路由不放宽。
- [ ] [runs.ts](../apps/server/src/domains/threads/operations/runs.ts) 从 `temporary` 移除获取、释放及仅为此存在的嵌套。确认 `track`、`TurnLog`、超时、用量通知和 `shutdown` 行为完整。`start`、正式写入许可、结算、恢复与停止保持原语义。
- [ ] 收窄 [ThreadService](../apps/server/src/domains/threads/service.ts) 和 [RuntimeCache](../apps/server/src/infrastructure/cache/index.ts) 的锁凭证类型。更新预览和未结算占用夹具，保留跨会话、伪造、过期及重复释放测试。确认生产调用链仅正式 `start` 可以取锁。
- [ ] 保持当前 tip 和原有分页读取，禁止加入 `settledTip`、读锁、等待队列、历史快照、后台重试或临时任务专用锁。运行 C1–C7，逐项记录通过证据。

### T3　验证写入边界、工具与缓存前缀

依赖 T2。

- [ ] 在 [runtime.test.ts](../apps/server/src/domains/threads/operations/runtime.test.ts) 中对独立临时任务比较 SQLite `total_changes()` 以及 Thread tip、Run、Entry、RunData、摘要、检查点、会话修改时间与累计用量。用无业务写入的工具走完整续调，验证内容进入下一次模型输入、事件和用量仅属于当前请求。并发正式写入时单独归因，不要求整库变化为零。
- [ ] 复用标准叙事 `read_materials` 验证成功与失败，空目录遵循现有行为。加入临时压缩、截断、超时、模型失败、客户端中止和停服用例。确认无临时正式 Run、共享正式事件、持久摘要或残余忙碌状态。继续拒绝 `toolChoice`、伪造上下文、越权 Session、过期插件实例、空 ID 和不存在的 Thread。
- [ ] 仅临时执行时验证其他合法请求可编辑会话、修改状态、删除附加 Thread、删除 Session、发起世界更新。按独立用例隔离破坏性场景。正式任务存在时验证原保护仍生效。删除后迟到的临时结果不得恢复数据或产生正式写入。
- [ ] 使用固定模型、预设和真实工具目录捕获最后一次正式模型请求与两类建议的首个请求。断言稳定条件下前缀完整，覆盖历史、动态资料与工具结果。改变模板引用的会话变量、预设、摘要边界等，证明允许分歧。记录首次差异和调用次数，禁止用假缓存值代替真实供应商证据。
- [ ] 在原有 Agent 服务测试中保留未绑定调用不读取历史、正式执行只结算一次、过期许可失效与正式失败恢复断言。

### T4　建立可维护的插件源码和打包入口

- [ ] 从[原包](../data/initial/plugins/action-suggestions-1.4.1.zip)提取组件、默认值、翻译和许可至方案所列源码目录。保持 ID、v4 清单、入口组件、设置与插槽标识。移除新版清单中的 `agents` 与对应私有定义，旧 ZIP 校验和保持不变。
- [ ] 用 `scripts/pack-action-suggestions.mts` 定向打包。读取清单版本确定目标名，校验路径、依赖、许可和产物清单，固定 ZIP 顺序、时间和元数据。提供 `--check` 仅校验源码与已提交 ZIP 的一致性，失败退出。不得将本机缓存、运行目录或密钥写入包。
- [ ] 以临时分发清单安装候选 ZIP，验证舞台和设置两张依赖图能独立加载。打包两次比较文件列表和内容。无需提前修改正式初始清单。

### T5　迁移手动行动建议

依赖 T4。

- [ ] 在 `ActionSuggestions.tsx` 使用命令回调绑定的 `agent/session/signal`，共享 `generation.tsx` 仅依赖传入值。断言 `agentId` 取当前会话、`threadId` 为 main、输出预算 512，无模型覆写、私有预设、历史拼接或工具策略。
- [ ] 恢复多语言命令、字面参数替换、卡片加载高度、原序去重、默认四条与自定义数量、点击填入和箭头发送。正式发送使用组件绑定的 `agent.run`。验证命令结束后仍可点击、快速双击只受理一次、拒绝后可重试、受理后不自动重发、正在编辑的其他草稿保持不变。
- [ ] 当前来源再次生成失败恢复旧列表，来源失效清除旧结果。验证设置读取或模型响应期间切换目标、禁用或替换插件不会覆盖当前视图。单独验证命令信号在回调结束时释放不会中止之后的正式发送。

### T6　迁移自动输入预测

依赖 T4，与 T5 共用调用和解析函数。

- [ ] 在 `ComposerPredictions.tsx` 中用 `useSRAgent`、`useSRSession` 和 `useSRPlugin`。按 Thread 筛选正式事件，实时完成时记录来源并等当前视图匹配后消费。取当前会话预设和 main，输出预算 256。
- [ ] 验证关闭、首次进入、开局加载、历史翻页、断线重连、停止和附加对话均为零预测。重复完成只请求一次，新的有效完成可再请求。设置已关闭时只检查配置，不调用模型。
- [ ] 覆盖请求前后竞态、设置版本变化、主线新一轮、换预设、模型、思考深度、消息删除和热替换。特别验证附加对话事件不会撤回主线候选。过期请求的 finally 不影响新任务。
- [ ] 调用 `offerComposerPrediction` 并在失效时撤回。覆盖空格、软键盘、IME、组合键、撤销重做、已有草稿、清空重现和非法结果。预测只提供候选，永不自行发送。

### T7　保留设置数据与编辑体验

依赖 T4。

- [ ] 用旧版两个 settings 键预置用户自定义模板、启停状态和不同版本。验证新包按原语义读取，未编辑不回写，不修改无关行。无记录时使用默认值，预测关闭。
- [ ] 保留三语、模板高亮、受保护的 `{{args}}`、可编辑样例、回退默认、保存与冲突后保留草稿。验证已有行的条件写入和条件删除、无行时还原不误删。开关提示额外调用与工具风险。
- [ ] 对预测中途修改设置的情况用可控延迟复现，验证结果发布前的版本检查。记录跨页面实时撤回和首次并发 upsert 的既有限制。

### T8　恢复真实插件交互与端到端回归

依赖 T3、T5、T6、T7。

- [ ] 将 [action-suggestions.test.mjs](../apps/web/tests/action-suggestions.test.mjs) 的旧包拒绝和新包通过拆成独立用例。新包正例先显式加载候选 ZIP，T9 后另断言真实清单包含新版本。避免一个提前返回的分支绕过另一组测试。
- [ ] 更新 [舞台夹具](../apps/web/tests/fixtures/action-suggestions-stage.tsx)，删除 `thread.getContext`、`session.send` 和 `request.context.runId` 旧模拟。提供有效的 runtimeConfig、开局历史和带 `threadId` 的正式事件，模拟 `agent.run` 受理与终态，检查命令和组件来源。保留原来的命令编辑、布局及预测断言。设置页使用[设置夹具](../apps/web/tests/fixtures/action-suggestions-setting.tsx)。
- [ ] 使用 Chrome 在窄屏与桌面实际渲染新 ZIP，验证命令、卡片、设置、键盘、停用与重新启用。增加不渲染 WorldStory 的最小舞台，确认无隐藏手动命令且预测可独立工作。缺少浏览器时标记未验收，不能视为通过。
- [ ] 扩展 [session-stage.test.mts](../scripts/session-stage.test.mts)。保留原测试插件覆盖，另用真实新包初始化并取运行实例绑定，经 SDK、Host、Server 和模拟模型验证。临时调用挂起时立即正式发送，确认新消息先获受理，取消临时任务后正式生成继续。核对仅正式请求进入主线 SSE 和历史。不得把仅模拟浏览器桥的交互测试当作真实服务端验证。

### T9　恢复分发与演练回退

依赖 T8。此阶段只处理仓库分发物及临时测试工作区。

- [ ] 用与清单一致的最终版本生成 ZIP，建议 `1.5.0`。向 [manifest.json](../data/initial/manifest.json) 登记一次，`official: false`。核对包内 ID、版本、文件名和完整性，保留其他分发项及旧包负例。
- [ ] 在 [discovery.test.ts](../apps/server/src/domains/plugins/discovery.test.ts) 验证新工作区首次安装、启停、重启、低版本升级后配置与禁用选择保留、同版本已有目录跳过、较高版本不被降级。真实分发清单从空目录启动两次，检查插件、命令和订阅没有重复。
- [ ] 模拟停用和移除清单的不同后果，确认已安装包不会因清单移除而消失。演练高版本修复或恢复测试备份，记录安装目录和登记状态一致性。禁止将旧版无效定义重新加入分发。

### T10　契约文档与最终交付

依赖 T9。

- [ ] 同步 [Runtime 文档](../docs/runtime/server-narrative.md)、[SDK 使用说明](../docs/sdk/02-session.md)、[插件说明](../docs/reference/world-card.md)及[项目首页](../README.md)。更新旧锁时序图，讲清历史上界与非快照语义、工具副作用、费用、调用方取消策略和直接发送。链接新插件源码与打包命令。
- [ ] 在 [Server 工程原则](../apps/server/AGENTS.md) 只记录长期职责边界并引用运行契约。根目录通用原则和 Web 输入框分工未变，不重复添加单次需求。
- [ ] 执行以下验证，记录每项命令、通过数量、失败与跳过原因、并发时间顺序、数据库差异、前缀样本和分发包校验结果。测试前核对工作区，交付时仅包含方案范围变更。真模型、生产发布、迁移和真实工作区升级均不随实施自动执行。

## 验证命令

从仓库根目录执行。打包命令是 T4 新增的目标入口，当前仓库尚未提供。

```sh
pnpm --filter @sillyrealms/server exec vitest run src/infrastructure/cache/index.test.ts src/domains/threads/operations/thread-routes.test.ts src/domains/threads/operations/runtime.test.ts src/domains/threads/operations/runs.test.ts
pnpm --filter @sillyrealms/server exec tsx ../../scripts/pack-action-suggestions.mts
pnpm --filter @sillyrealms/server exec tsx ../../scripts/pack-action-suggestions.mts --check
pnpm --filter @sillyrealms/server exec vitest run src/domains/plugins/discovery.test.ts
pnpm --filter @sillyrealms/web exec node --experimental-strip-types --test tests/action-suggestions.test.mjs tests/plugin-command.test.mjs tests/stage-host.test.mjs
pnpm --filter @sillyrealms/server exec tsx --test ../../scripts/session-stage.test.mts
pnpm typecheck
pnpm lint
pnpm test
git diff --check
```

## 交付记录模板

| 证据 | 实施后填写 |
| --- | --- |
| C1–C7 并发重叠、受理顺序和异常释放 | 待测 |
| 对话写入范围、权限、工具续调和临时用量 | 待测 |
| 两种建议的稳定前缀、变化样本、真实供应商用量是否验证 | 待测 |
| 手动命令、预测、草稿、设置、生命周期和两种屏宽 | 待测 |
| ZIP 版本与校验值、初始化、重启、升级、停用及恢复 | 待测 |
| 类型、lint、全量测试与未验证项 | 待测 |
