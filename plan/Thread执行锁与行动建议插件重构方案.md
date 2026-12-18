# Thread 执行锁与行动建议插件重构方案

2026-12-17 · 基于 V1 工作区（HEAD `b662dcfd`） · 技术方案，尚未实施

配套文档见[实施任务与验收清单](./Thread执行锁与行动建议插件重构任务.md)。

## 1. 目标与决策

玩家在上一轮回复后可以立即发送下一条消息。后台预测、手动建议或其他插件的临时推理都不能占用正式对话的写入资格。手动建议和自动预测复用会话预设、主线历史、模型和思考深度，尽量保留主叙事请求的可复用前缀。

### 已确认的约束

1. 只有 `agent.run` 对目标 `(sessionId, threadId)` 获取排他执行锁，且保留现有正式执行全过程保护。`agent.execute` 无论是否指定 Thread 都不取锁、不等锁，也不因该 Thread 正忙而拒绝。`agent.complete` 维持现状。
2. `execute` 调用方负责选择时机、判断数据是否适用、控制并发、取消及丢弃过期结果。平台不承诺快照、读到最近已结算轮、历史与变量一致或结果对应指定 Run。保留现有访问控制、结构校验及错误处理。
3. 两个建议功能均调用 `agent.execute({ agentId: session.runtimeConfig.agentId, threadId: 'main', input, ... })`。工具完全沿用所选预设。无 `toolChoice`，无工具过滤、拦截或特殊参数。
4. 本期不新增 SDK 方法、`agent.continue`、`settledTip`、原始请求快照、专用建议 API、独立 Agent、额外 Thread 或后台任务队列。也不修改 Provider 装配策略、主叙事预设和缓存适配器。

### 建议采用的产品与发布默认值

沿用 1.4.1 的两个入口、设置和交互。手动建议默认四条，自动预测默认关闭。保留原有适用舞台范围。新包拟为 `1.5.0`，通过验收后作为可停用的预装插件恢复分发。版本、恢复预装及自定义舞台适用范围属于本方案建议，尚未发布。详见第 6、8 节。

| 维度 | 判断 | 范围 |
| --- | --- | --- |
| 数据库 | 不涉及 | 无表结构、索引、迁移或数据清理。沿用插件安装记录和配置键 |
| 架构 | 涉及 | Thread 锁仅保护正式写入。临时调用的业务一致性归调用方 |
| 接口 | 涉及 | HTTP 与 SDK 参数、返回值和事件结构不变。同一 Thread 的并发受理与忙碌状态语义变化 |
| 依赖 | 不涉及 | 复用现有 SDK、Pi、组件编译器及服务端已有的 yazl，不新增依赖 |
| 安全 | 涉及 | 保留会话权限、组件和实例绑定、工具本身的校验与数据归属。并发后可能放大工具副作用和费用 |
| 兼容策略 | 涉及 | 旧调用方不能再依赖 409 串行化。保留已存插件设置与启停选择，继续拒绝旧 AgentDefinition |

## 2. 当前实现与问题根因

- [Thread 路由](../apps/server/src/domains/threads/routes.ts)在 `POST /agent/execute` 先调用 `threads.assertAvailable`，检查内存占用和数据库未结算 Run。即使去掉 Runtime 的锁，路由仍会拒绝并发。
- [执行用例](../apps/server/src/domains/threads/operations/runs.ts)的 `temporary` 为绑定目标获取 permit，在全部推理结束后释放。正式 `start` 另有自己的获取、受理、失败回滚、结算和释放流程。`infer` 只有收到正式 Recording 时才持久化摘要、进度和检查点。[记录器](../apps/server/src/domains/threads/operations/record-run.ts)也只在有正式凭证时写消息和工具结果。
- [RuntimeCache](../apps/server/src/infrastructure/cache/index.ts)用同一个集合判断 Thread 占用、Session 忙碌、会话与状态写保护、世界更新冲突。临时推理注册到该集合会阻止玩家发言、切换设置和其他合法写入。
- [旧插件](../data/initial/plugins/action-suggestions-1.4.1.zip)含 `nodes/contextStrategy`，初始化会报 `Invalid AgentDefinition`。组件依赖已移除的 `capabilities.thread.getContext`、`capabilities.agent.execute` 和 `session.send`。[初始清单](../data/initial/manifest.json)目前未预装它。[现有测试](../apps/web/tests/action-suggestions.test.mjs)因此只执行未安装与旧包拒绝分支。
- 前期用临时 SQLite 和模拟模型验证过当前基线。绑定 `execute` 与 `run` 双向冲突，单次标准叙事临时调用、含 `read_materials` 的工具续调均观察到数据库零写入。前缀对比见第 5 节。这些是改造前的观察，改造后的并发矩阵尚待实施验证。

本方案替代[多对话方案](./V1多对话与预设管理方案.md)中绑定 `execute` 与正式执行互斥的部分。保留[旧版验收记录](./V1多对话与预设管理验收.md)作为历史事实。[Provider 自动装配提案](./会话运行时自动装配Provider方案.md)独立演进，本插件不提供定义文件，因而不依赖该提案的实施顺序。

## 3. 服务端并发与存储契约

### 3.1 准入矩阵

下表只描述同一 Session、同一 Thread 的执行冲突。允许表示能够独立进入正常流程，后续仍可能遇到历史结构错误、资源不可用、超时或模型失败。

| 已有工作 | 新 run | 新绑定 execute | 新未绑定 execute / complete |
| --- | --- | --- | --- |
| 正式 run，含准备、流式、工具与结算 | 拒绝，沿用 `409 RUN_ALREADY_ACTIVE` | 允许 | 允许 |
| 仅有绑定 execute | 允许 | 允许 | 允许 |
| 仅有未绑定 execute / complete | 允许 | 允许 | 允许 |

不同 Thread 保持独立。正式 Run 未结算但已丢失进程内凭证时，仍按数据库活动记录拒绝重复正式写入，保留启动恢复逻辑。`execute` 不参与恢复，不重放。

```mermaid
flowchart TD
    A["授权、请求与来源校验"] --> B{"调用方法"}
    B -->|run| R["校验目标空闲并取得正式写入凭证"]
    B -->|execute| E["显式目标只检查存在性"]
    B -->|complete| D["显式消息直接推理"]
    R --> P["prepare 后按预期 tip 受理并创建 Run"]
    E --> Q["prepare 读取可用上下文"]
    P --> I["共用消息组装与推理循环"]
    Q --> I
    I -->|有正式 Recording| W["持久化消息、摘要、检查点与用量"]
    W --> G["正式结算并释放凭证"]
    I -->|临时执行| T["本次调用返回文本、用量与过程事件"]
    D --> T
```

### 3.2 实施边界

1. 在 `routes.ts` 保留请求 schema、Session 授权、有 threadId 必有 sessionId、停服检查和响应流处理。绑定 `execute` 改用 `threads.require(target)` 做存在性校验，移除该入口的空闲检查。未知目标仍在打开 SSE 前失败。正式路由维持 `assertAvailable`。
2. 在 `runs.ts` 的 `temporary` 去掉获取和释放 Thread permit 的逻辑。保留显式目标构造、`prepare`、日志结束、`infer`、异常与用量上报。直调 Runtime 仍由 `threads.tip(target)` 校验目标存在，空对话返回 null，未知目标报错。无 Thread 的调用仍不查询对话。保留 `track/pending`、超时、AbortSignal 和 shutdown，临时任务不加入正式 `active` 映射。
3. 将 `ThreadService.acquire/release` 和 `RuntimeCache.acquireRun/releaseRun` 的凭证类型收窄至必须有 `runId` 的 `RunWritePermit`。移除无 runId 的可持有凭证类型，查询参数仅含目标标识。保留对象身份校验、过期凭证保护、正式准备阶段即加锁及全部异常释放路径。更新原来用无 runId 假凭证模拟占用的测试。不要让临时调用的 finally 释放别人的锁。
4. 正式受理顺序不变。`start` 先取锁和准备上下文，以预期 tip 创建 Run，受理后写入事件与执行事实，在结算事务完成并释放后发布终态。临时任务的事件仅出现在自身调用流中，不触发共享的正式 `run.created/completed`，不产生新的主线预测。
5. 仅 `execute` 活跃时，`hasExecution`、`hasActiveRun`、会话 `busy`、`activeRunId` 及前端正式生成状态均不因它变为忙碌。会话编辑、状态写入、合法删除、世界更新不再受它阻塞。若另有正式 Run、世界更新或其他业务限制，各自规则继续生效。解除 `acquireRun` 也会移除它隐含的世界更新准入检查，临时调用遵循各资源现有读取与权限校验，不增加持续读锁或版本屏障。

### 3.3 一致性与副作用

- 绑定时保持 `threads.tip → context.prepareTurn → getContextHistory`。现有 seq 上界用于限制查询范围，历史分页按需读取。它无法冻结同一 Entry 后续的流式更新，也不能让配置、世界状态、工具和历史成为同一个快照。预设预览继续用自己的 `previewTip`。
- 并发期间可能看到本轮用户输入、部分回复、未闭合的工具批次或已经过时的资料。保留历史完整性校验，无法组装时按原错误失败。平台不等待、不自动重试、不回退上一轮，不为插件补读历史。调用方必须接受过期、失败或已发生费用。
- 删除或重新建立目标期间，未完成请求可能失败，也可能基于已取得的数据返回。调用方应取消并丢弃结果。平台不得跨授权范围读取或将结果写回其他目标。显式目标已不存在时不得改用 main。已有 Session、组件、实例撤销和资源访问校验保持有效。
- `execute` 本身不创建或修改 Run、Entry、Thread tip、持久摘要、检查点、RunData 或累计用量。临时摘要与工具往返只保留本次所需内容。推理仍有成本，`result.usage` 记录本次用量。工具本身的外部或业务写入按工具契约执行，取消不撤销已发生的副作用。不得以“无锁”为由放宽写权限、自动重试工具或将所有临时任务标记为全局只读。
- 不新增平台级并发限额、排队或任务协调器。调用方按实际需要限流。本插件单个挂载实例每种功能最多一个在途请求，跨设备或多页面可能重复推理，范围内不承诺全局去重。

## 4. 插件重构与 SDK 调用

### 4.1 插件边界

保留 `sillyrealms/action-suggestions`、`specVersion: 4`、两个入口组件、原插槽 ID 和设置入口。新 ZIP 不声明 `agents`，不包含 `agents/action-suggestions.json`。拒绝旧定义的严格校验维持不变。插件不注册公共预设，不切换玩家选择。

| 入口 | 触发与展示 | SDK 绑定 | 本次输出上限 |
| --- | --- | --- | --- |
| `ActionSuggestions`，`story.after` | 玩家执行 `/suggest`，正文下方展示建议卡片 | `useSRCommand` 回调中的 `agent/session/signal/rawArgs` | 沿用 512 |
| `ComposerPredictions`，`floating` | 主线正式完成后按开关生成一条候选 | 组件的 `useSRAgent`、`useSRSession` 和自有取消信号 | 沿用 256 |
| `Setting` | 手动模板、预测开关和预测模板 | `useSRPlugin().data`、`useSRLocale` | 不发起推理 |

两个入口各自管理触发、请求身份与清理。共享模块只收已绑定的 Agent、捕获的预设 ID、文本、预算和信号，负责发送请求、检查结束原因及按功能解析结果。命令执行必须等待异步操作完结，不把命令绑定对象保存到之后的点击回调。共用纯函数无需自行导入 SDK Hook 或读取全局会话。

```ts
import type { SRAgent } from '@sillyrealms/sdk'

async function generate(
  agent: SRAgent, agentId: string, input: string,
  maxOutputTokens: number, signal: AbortSignal
) {
  signal.throwIfAborted()
  const result = await agent.execute({
    agentId, threadId: 'main', input, options: { maxOutputTokens }
  }, { signal })
  signal.throwIfAborted()
  if (result.finishReason !== 'stop') throw Error('incomplete')
  return result.text
}
```

入口从本次会话的 `runtimeConfig.agentId` 捕获预设 ID，配置缺失、未绑定文本模型或主线未就绪时禁用手动入口并提示原因，自动任务跳过。模型与思考深度由现行 Runtime 解析。`input` 是插件模板字面渲染后的任务文本，不传历史、来源 Run、`context`、内联定义或消息数组。工具声明、绑定、调用和续调完全走既有执行链路。提示词不能充当工具权限控制。

### 4.2 插件自行判定结果是否适用

```mermaid
sequenceDiagram
    participant U as 玩家
    participant S as 主线
    participant P as 行动建议插件
    participant A as 临时推理
    S-->>P: main 第 N 轮完成
    P->>P: 校验来源、开关并记录本次请求
    P->>A: execute 当前预设和 main
    alt 玩家先进入下一轮
        U->>S: run 第 N+1 轮
        S-->>P: main run.created
        P->>A: 取消临时请求
        A-->>P: 已取消或延迟返回
        P->>P: 拒收过期结果并撤回候选
    else 上下文仍适用
        A-->>P: 临时结果
        P->>P: 再检查请求身份、主线和配置
        P-->>U: 展示建议或提供候选
    end
```

- 以当前挂载的舞台和插件实例为生命周期范围。每次开始捕获 `main`、`latestRunId`、预设 ID、模型配置 ID、思考深度与本次请求对象。自动预测另保存完成事件的 `tipEntryId` 和设置行 `id/version`。只使用 SDK 已公开信息，插件不拼装 Session ID。
- 先按 `threadId` 过滤再处理事件。附加对话的创建、完成、停止和消息删除均不得触发、清空或取消主线任务。主线新建 Run、停止、删除消息、断线、配置失效、切换目标、禁用、热替换和卸载时使旧任务失效，撤回候选、清理展示、释放订阅。字号变化不改变生成语义。设置切换与世界更新按实际可观察到的配置变化或事件作废旧结果。
- 从读设置到真正发起模型调用前、调用返回后及任何追加异步读取后，核对信号未取消、请求仍是当前任务、主线空闲、来源轮和相关配置一致。组件使用最新已提交视图的 ref 配合事件失效标记，避免异步闭包一直读到旧值。SDK 事件分发可能早于 React 提交，先记录完成事件，再在视图确认对应 Run 已空闲后消费。禁止单凭 `idle` 或 `latestRunId` 变化启动自动推理。
- `data.get` 没有信号参数，异步返回后必须检查身份。清理时先使旧任务失效再 abort。旧任务的 finally 只能清理自己的 pending 状态。命令信号与本地信号合并。临时任务用 `AbortController` 取消，不能用 `session.stop` 中断主线。
- 插件层只做可观测的过期检查。多端事件延迟、同一预设 ID 背后正文编辑或未通知的状态变更仍可能使结果过时。不引入额外版本协议或向平台索取一致性保证。

### 4.3 手动行动建议

1. 沿用本地化命令标题、描述、颜色、参数提示、命令面板及键盘交互。主线空闲且配置可用时允许从开局请求，普通输入和命令草稿由宿主管理。相同命令在途不重复提交。
2. 读取手动模板，保留 `{{args}}` 多处字面替换、换行及包含 `$&` 或标记的参数，不二次解释 EJS。默认任务生成四种节奏的可直接发送行动，明确仅返回 JSON 字符串数组，保持语言和角色视角，不替剧情确定结果。空模板、空渲染或超长输入在调用前报错。
3. 复用旧版解析规则，接受 JSON 数组以及完整 JSON 代码围栏。每项须为非空单行字符串，去除首尾空白后按原序去重。默认请求四条，自定义模板允许不同数量，不强制切成四条。截断、空数组、混合类型和无效正文均失败，不自动再次推理。
4. 加载中保留原卡片高度。有效的同来源请求失败时恢复此前列表并通过现有命令通知报告错误，过期或主动取消无错误提示。显示文本按纯文本处理。生成本身永不改写草稿。
5. 点击建议正文时显式调用 `session.setDraft(text)` 替换草稿，处理长度与会话关闭错误。点击发送箭头时用组件的 `useSRAgent().run({ threadId: 'main', input: text })`，不指定预设、不清空另行编辑的草稿。再次校验当前来源和空闲状态，防双击。受理前失败可重试，已受理后靠正式事件和历史恢复，不自动重发。卡片清理不得复用建议请求信号去取消已受理的正式生成。

### 4.4 自动输入预测

- 默认关闭。仅消费实时 `main/run.completed`，同一挂载实例对相同完成事件只执行一次。用 `(runId, tipEntryId, timestamp)` 识别完成，保留当前来源记录，不积累全历史集合。相同 Run 确实出现新完成边界时允许新预测。打开会话、开局加载、历史翻页、重连、`run.stopped` 和临时推理事件均不触发。
- 先读取预测设置，关闭时零模型调用。开启时最多发起一次 `execute`，提示词只要求一条可直接使用的玩家输入。拒绝空、多行、命令、明显列表、JSON、围栏或被截断的输出。发布前重读设置行，确认仍启用且 `id/version` 未变。无设置变更订阅时不承诺另一页面关闭开关后立即撤回已展示候选。
- 使用 `session.offerComposerPrediction(text)` 并保存撤回函数。已有草稿不被覆盖，清空后仍能看到有效候选。空格接受、软键盘、输入法、撤销重做、焦点及语音输入由平台管理。预测失败静默结束，不修改草稿、不代发、不循环补偿。
- 手动和自动保留独立生命周期，不阻塞彼此。两者同时启用且用户主动请求时可能各触发一次临时推理。自动预测启用说明应明确额外模型用量、当前预设工具可能执行及模型返回不符时不显示候选。

## 5. 前缀复用与成本验证

[Context 组装](../apps/server/src/domains/context/build-messages.ts)按系统指令、摘要、有效历史、本轮动态资料和输入排序，[推理循环](../apps/server/src/domains/agent/execute.ts)加入已绑定的工具声明及必要的工具往返。正式输入、资料和回复已记录在主线。插件不重建一份历史，不复制系统指令，不为建议插入头部消息，也不移除工具声明。

稳定条件下，以上一轮**最后一次实际模型请求**为基准，期望后续临时请求形如 `[相同工具与指令、摘要、历史、资料、玩家输入及工具往返] + [本轮回复] + [本次新增资料与建议任务]`。这只是组装目标。`execute` 重新渲染指令，指令引用的会话变量或工具目录变动、模型或预设切换、预算触发新压缩、历史过滤等都可能提前产生差异。强制叙事格式也可能导致建议解析失败，本期不绕开预设。

前期模拟对比中，三轮历史后同预设、同 main 的稳定样本匹配 11/11 条消息，独立建议预设匹配 0/11，旧版首条指令引用 `user.input` 时匹配 1/12（该变量已移除，仅作历史记录）。该数字表示模型适配前的消息前缀，不能换算为供应商缓存命中率。

验收要分别测量两类结果。

- 固定测试世界、模型、资料、工具及历史，用 Pi 模拟提供方捕获正式与临时实际消息。比较角色、有序内容块、工具声明与配对结果等影响入模的字段，保留消息顺序，仅排除本地时间等传输无关字段。稳定样本须复用完整前缀，变化样本记录首次分歧，不强求命中。验证插件每次只提交任务文本，无额外 `runs.query/get` 全历史拼装。
- 如另有真实模型调用授权，隔离测试数据并分别记录 `usage.inputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`complete`、耗时和模型请求次数。输入量已含缓存读取，完整且分母为正时以 `cacheReadTokens / inputTokens` 统计。摘要、工具和重试会使调用总量跨多个请求，须与单次前缀对比区分。无可用用量时标记未知。供应商命中率不作固定验收门槛，不记录玩家正文和密钥。

## 6. 配置、兼容和舞台范围

| 数据 | 位置与规则 |
| --- | --- |
| 手动模板 | `useSRPlugin().data`，`scope: 'settings'`、`scopeId: ''`、`key: 'promptTemplate'`，值为字符串 |
| 预测配置 | 同一分组的 `composerPredictions`，值为 `{ enabled: boolean, prompt?: string }` |
| 包内默认值 | `defaults.json`，缺失行读默认值。保持原有还原、预览与保存语义，不批量覆盖用户模板 |
| 建议卡与请求 | 组件内存，仅当前来源有效。不写 Thread、RunData 或插件数据库 |
| 输入候选 | 平台托管，插件持有撤回函数。沿用草稿、输入法和编辑历史机制 |

保留设置页双面板、占位符插入和保护、样例预览、编辑撤销、简中/英文/日文、开关保存与冲突后保留草稿。已有行使用 `ifMatch: { id, version }` 更新或删除。无行时现有接口是 upsert，不能承诺跨页面首次写入互斥。还原为空且读到的基线无行时避免无条件删除他人新建的行。插件数据接口不变。

手动命令与卡片继续随 `story.after` 一起挂载。使用 `SR.WorldStory` 的标准舞台可用，自定义根未渲染此插槽时不注册一个没有展示位置的命令。`floating` 独立挂载预测，输入框折叠时不接管展示。以《小饭馆》验证标准正文，另用最小自定义根验证预测独立性。不改两张世界卡，不承诺修复《教妹妹开车》自身的旧 `send` 调用。若需要所有自定义舞台都能手动建议，应单独确定通用结果展示入口。

### 扩展与移除验证

以另一个“回顾最近剧情”插件为例。它可以通过自己的命令和绑定的 `agent.execute` 读取同一主线，将任务写入 `input`，自行判断时机并展示结果。与预测同时运行时两者互不持有 Thread 锁。若该插件需要独立行为，也可使用自身声明的 Agent，并接受前缀差异。两种选择都无需向 Runtime 添加插件 ID 判断。停用行动建议只需撤销它的组件实例、命令、订阅及在途请求，其余调用方和主线协议保持不变。

## 7. 计划文件树

以下是实施阶段的变更清单。本次方案交付只新增 `plan/` 下的两份文档。源目录拟放在根目录 `plugins/`，以便跟踪版本和复现打包。`resource/` 只放临时样本，`data/plugins/` 是运行时数据，均不作为源码位置。

```text
apps/server/
  AGENTS.md                                   修改 说明正式写入凭证与临时推理职责，链接运行契约
  src/
    infrastructure/cache/index.ts             修改 持锁必须提供正式 runId
    infrastructure/cache/index.test.ts        修改 验证跨目标、过期凭证与写保护
    domains/threads/
      routes.ts                               修改 execute 仅检查目标存在及访问权限
      service.ts                              修改 收窄获取和释放凭证的类型
      operations/
        runs.ts                               修改 temporary 去除持锁路径，保留正式链路
        thread-routes.test.ts                 修改 HTTP、SSE、并发及删除语义
        runtime.test.ts                       修改 直接执行、工具、前缀、用量和预览夹具
    domains/plugins/discovery.test.ts          修改 新包初始化、版本与启停保留
plugins/action-suggestions/
  manifest.json                                新增 迁入 v4 清单，去掉 agents，更新版本
  defaults.json                                新增 迁入配置键与任务模板
  messages.json                                新增 迁入三语文案，补齐失败和开销说明
  editor-licenses.txt                          新增 原编辑器许可
  icon-license.txt                            新增 原图标许可
  components/
    ActionSuggestions.tsx                     新增 迁移命令、卡片、草稿和正式发送
    ComposerPredictions.tsx                   新增 迁移实时订阅、候选与撤回
    generation.tsx                            新增 共享 SDK 调用、输入限制和输出解析
    promptParts.tsx                           新增 迁入字面替换与高亮分段
    Setting.tsx                               新增 迁移设置与并发编辑处理
    PromptField.tsx                           新增 复用模板编辑器组件
    EditorTools.js                            新增 保留旧包已授权的编辑器模块
scripts/
  pack-action-suggestions.mts                 新增 固定文件集、稳定顺序与时间戳，打包和校验
  session-stage.test.mts                      修改 真实插件实例、SDK、HTTP、SSE 与模拟模型联测
data/initial/
  plugins/action-suggestions-1.5.0.zip         新增 生成物，版本随最终定版同步
  manifest.json                               修改 验收通过后登记一次可停用的预装包
apps/web/tests/
  action-suggestions.test.mjs                 修改 独立执行新包正例和旧包拒绝用例
  fixtures/action-suggestions-stage.tsx        修改 新 SDK、真实配置与多对话事件，验证并发
  fixtures/action-suggestions-setting.tsx      修改 配置继承、冲突、还原与预测开关
docs/
  runtime/server-narrative.md                 修改 执行图、并发矩阵、临时事件与副作用
  sdk/02-session.md                           修改 调用方责任、双向并发与取消示例
  reference/world-card.md                     修改 链接真实插件示例，区分复用预设和私有定义
README.md                                      修改 更新分发状态及打包校验入口
```

删除范围仅涉及新版本包内的 `agents/action-suggestions.json` 和清单对应声明。仓库不删除文件，保留原始 ZIP 供独立负例验证。不引入旧 API 兼容分支。共享插件模块使用 [pluginComponents](../packages/sr-ui-compiler/src/modules.ts) 已支持的 `.tsx`、`.js`、JSON 默认导入。打包脚本可按现有脚本的 `createRequire` 方式从 Server 解析已安装的 `yazl`。无需新增根依赖。

## 8. 验收、发布和恢复

### 8.1 验收门槛

详细场景、测试命令和交付证据见[任务清单](./Thread执行锁与行动建议插件重构任务.md)。以下条件同时成立才建议恢复预装。

- 同 Thread 三类含 `execute` 的组合均能真正重叠，`run × run` 仍互斥。无隐式排队。取消、超时和异常不误释放其他 Run 的锁。
- 所有受检权限仍生效，临时推理无平台对话写入、无共享正式事件、保留真实工具执行和独立用量。历史不完整时不伪造、补齐或静默重试。
- 两种功能都用会话所选 Agent 和 main，在标准与个人预设下验证。延迟建议不阻塞下一轮，过期结果不能污染 UI。手动输入、候选、键盘、直接发送和设置冲突回归通过。
- 新 ZIP、源码与清单一致，真实分发初始化、重启和旧包拒绝均通过。完整验证过程使用临时工作区，不动用户实际数据。

### 8.2 发布和兼容

先交付 Server、SDK 文档和测试，再启用新插件，避免新包在旧服务端仍被锁住。拟在 `data/initial/manifest.json` 的 `plugins` 中登记下列单项，已有其他项保持原样。

```json
{
  "id": "sillyrealms/action-suggestions",
  "version": "1.5.0",
  "file": "action-suggestions-1.5.0.zip",
  "official": false
}
```

[现有安装器](../apps/server/src/domains/plugins/service.ts)对首次安装默认启用，预测开关仍由插件配置决定。`official: false` 允许停用并保留升级前的禁用选择，同 ID 的较低安装版本会被较高分发版替换，同版本已有目录跳过，较高版本不降级。保留配置行意味着此前已显式启用预测的用户升级后仍可能产生调用费用。若检测到同 ID 的本地改包，发布说明须提示备份，不能承诺本地源码不被安装器替换。同版本发布后如需修正内容必须升版。

依赖旧互斥的外部调用方应在升级前自行串行化或判断来源。工具若有业务副作用，调用方必须评估并发与幂等性。本改造不更改旧协议校验或用重试掩盖调用冲突。当前 `toolChoice` 不在契约中，测试应继续拒绝该字段。

### 8.3 风险与恢复

- 首次分发校验失败可能阻断初始化，应在临时根目录先演练新库和升级场景。发布前保留原清单、服务端版本及可恢复的插件目录和安装登记备份。本轮不执行部署或真实工作区更新。
- 插件故障先从插件管理停用新包，验证旧实例失效、候选撤回、正式消息可用。撤销清单项只能阻止后续预装，不会卸载已有插件。不得把无法通过校验的 1.4.1 重新加入清单。已安装工作区优先用更高修复版本，必要时经授权恢复一致备份。
- 锁语义需回退时先停用依赖无锁行为的后台任务，等待现有请求结束或按各自信号取消，整体回退 Runtime、路由、凭证类型和对应文档测试。无需数据库逆向迁移。已发生的推理费用和工具副作用不会随代码回滚撤销。
- 未决产品项为新版本号、是否恢复预装及手动卡片是否扩展到自定义根。当前建议见第 1、6 节。内部函数命名、组件内状态组织和测试夹具分组可自行决定，不改变对外语义。
