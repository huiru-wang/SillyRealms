# 正式 Run 完成后的一次模型请求

[叙事状态方案 v4](design.md)的通用能力评估，基线 `0a4393ee`。以下 `afterRun` 是待确认的服务端扩展，尚未实现。核心约束是每个获授权的来源对一次成功完成的正式 Run **最多自动发出一个模型请求**，允许不发、失败和漏执行。

## 为什么用现有结算点

| 现有入口 | 结论 |
|---|---|
| 浏览器 `run.completed` | 是刷新界面的好时机。无页面可能漏执行，多标签页可能各付一次费。只在提交时去重已来不及 |
| [Stop](../../apps/server/src/platform/session-runtime/run.ts) | 在正式任务持久化结算并释放凭证后分派，包含 completed 和 stopped。复用这里的成功分支，不需要第二个完成事件，也不用监听 SSE |
| [生命周期 Hook](../../apps/server/src/platform/session-runtime/hooks.ts) | 已有异步分派、撤销、异常隔离及观测。对所有登记者广播，[脚本适配](../../apps/server/src/platform/plugin-runtime/index.ts)仅传会话和信号，[脚本桥](../../apps/server/src/infra/script/worker.mjs)丢弃 hooks 返回值。既有监听者没有推理授权 |
| [execute](../../apps/server/src/platform/session-runtime/invoke.ts) | 自动读取当前历史，可能压缩历史，多次调用模型。即使工具为空也不能保证单请求 |
| [complete](../../apps/server/src/platform/agent/complete.ts) | 显式消息，无工具、摘要、续调或正式写入，单次调用 `model.request`，`maxRetries:0`。适合插件自带的字面消息，无法原样携带叙事工具和结构化前缀 |

**建议一个可选的 `provider.afterRun`，保留 Stop 只通知的契约。** 宿主在同一个结算点，把一次受限调用能力交给本次选中、明确授权且仍有效的 Provider。不要为所有 Hook 开放 Agent API。平台只判断正式执行是否成功，叙事是否有有效正文、值如何变更分别由来源负责。World、回合摘要插件都能用相同入口。行动建议和输入预测继续按现有 UI 需求运行，无需迁移。

### 复用原叙事请求时的边界

[World 状态分析](design.md#更新状态的完整-prompt)只追加一条临时 user 指令。原有 system、历史、临时状态、玩家原文及已发生的工具交互保持原样。宿主复用最后一次实际叙事请求，将该轮最终助手消息和更新指令依次附在末尾。不能把含工具的原请求降成纯文本传给现有 `complete`，也不应为状态分析新建 system 消息。

建议在同一个一次性调用权限内区分**宿主绑定的请求上下文**与**调用方可提供的内容**。有授权的原轮续问由宿主持有只读前缀，调用方只提供本次 user 内容。没有原轮上下文读取权限的插件继续只使用自己提供的字面消息。两者共用一次额度，不允许插件自行挑选他人的请求、枚举历史前缀或获得工具执行权限。以下摘要插件演示独立字面消息，World 的请求结构以主方案为准。

## 拟议契约

```ts
// 示例插件将本轮摘要写入自己的 RunData，省略结果类型声明
const provider = {
  async afterRun(run, ctx) {
    if (run.threadId !== 'main') return
    const turns = run.messages.filter(m => m.role === 'assistant' && m.content.trim())
    if (!turns.length) return
    const result = await ctx.model.complete({
      messages: [
        {role: 'user', content: '用一句话记录本轮已发生的事件。\n' + JSON.stringify(turns)}
      ]
    })
    if (result.finishReason !== 'stop' || !result.text.trim()) return
    await ctx.runData.set({key: 'summary', value: result.text})
  }
}
```

- 插件清单拟声明 `runtime.provider.afterRun: true`，与实际导出逐项匹配。沿用 [QuickJS](../../apps/server/src/infra/script/worker.mjs) 已支持的 provider 函数和 `group.operation` 端口。World 通过同一来源契约登记。普通 Stop、变量、上下文和工具均拿不到该端口。旧插件无声明则没有新行为。
- 建议会话按来源保存显式授权，例如 `runtimeConfig.afterRun?: string[]`，缺省为空。复用[会话管理变更](../../apps/server/src/api/routes/session-providers.ts)和[配置选择](../../apps/server/src/platform/session-runtime/selection.ts)，在会话设置显示来源、用途和“每轮最多增加一次模型请求”，由玩家开启。授权独立于组件开关，持久化到现有会话配置，不允许插件自行开启。只显示声明该能力的来源，关闭权限无需卸载组件。若不接受新增会话配置，可先交付主动命令，自动执行保持待定。
- 对本次有效的 `providers` 取交集。只选工具、被请求裁掉、绑定失败、未授权、执行中才开启的来源均不参与。插件可以仅实现 afterRun 并作为来源选取，无需输出上下文或暴露模型工具。仅授权已启用的来源，卸载后清除相应授权，防止同 ID 重新安装后继承费用权限。绑定时捕获来源实例与授权，真正发送及写回时检查身份、是否已关闭、会话和目标。替换或卸载取消旧实例，不把历史任务移交给新版本。旧会话配置保持原义，写入新字段后旧客户端严格解析的限制要纳入发布说明。
- `run` 只含本次不可变的 sessionId、threadId、runId、agentId、throughEntryId 及目标轮玩家和助手可见文本。通过 [Threads](../../apps/server/src/platform/threads/history/transcript.ts) 按 runId 取一次，在有参与者时才加载，排除思考、隐藏上下文和原始工具数据。脚本仅接收公开文本，不能直接读取原始请求。复用前缀只允许原模型与来源边界一致的请求。手动调用时若模型或权限已变化，不得将原始上下文转发给其他模型。沿用正常模型绑定，无任意换模型、密钥、工具、预设、嵌套 Agent 或再次触发完成回调。
- 示例的 `ctx.runData` 只允许操作本来源本轮。世界状态通过 World 的操作提交，第三方插件无权写 World 的分析标记。首版无需公开任意来源主动触发其他插件的 HTTP 入口。
- [脚本调用器](../../apps/server/src/infra/script/index.ts) 每实例串行且默认 10 秒。后处理用独立执行实例和有界总时限，避免模型等待占住正式 Provider 或 Stop 的队列。模型、脚本共用该次取消信号，脚本即便提前退出、端口报错或超时也要释放请求。沿用 QuickJS 的单步和内存限制。关闭服务时拒绝新工作，取消并等待在途任务释放。

## 一次的边界

```mermaid
sequenceDiagram
    participant R as Session Runtime
    participant P as 已授权来源
    participant M as 一次模型请求
    participant D as 来源数据
    R->>R: 正式结算成功并释放凭证
    R-->>P: afterRun，绑定本轮和一次调用权限
    R-->>R: 正常结束主请求，无需等待
    P->>P: 判断本轮是否需要分析
    opt 需要推理
        P->>M: 宿主同步消耗调用权限
        M-->>P: 文本、停止原因、用量
        P->>D: 重新检查原目标，校验并提交或丢弃
    end
```

1. **只从原始结算分派。** 在 [run.ts](../../apps/server/src/platform/session-runtime/run.ts) 的成功分支，针对 `(sessionId, threadId, runId, providerId)` 分派一次。由本次执行持有去重集合，在任何异步工作前登记，前端事件、重连、读取历史和重启恢复均无分派入口。开局、stopped、结算失败、execute 和 complete 触发零次。正式调用一经受理不随页面断开取消。
2. **宿主限制发出次数。** 每个来源只持有该轮的一个端口，首次进入同步置为已用，再绑定模型、等待网络。串行、并行或捕获失败后再次调用均拒绝，零次调用也合法。超时、失败和无效 JSON 都不自动重试。不得用脚本中的布尔值或进度 UI 承担限制。不同插件各自一次，开启 N 个来源最多新增 N 次自动请求。
3. **不重放，无可靠队列。** 本方案依赖当前单进程数据根、每个正式 Run 唯一结算入口及无恢复重放。进程在落库后、分派前退出可能零次。发送后断网无法判断服务商是否已处理或计费。若将来增加多进程消费或恢复重放，须先把自动占用记录持久化并做原子竞争。即使如此，也无法在服务商不支持幂等时保证恰好一次计费。
4. **手动与自动在模型请求前合并。** World 按目标共用一个服务端在途 Promise。自动分派时同步进入该入口，先登记再异步准备。手动遇到进行中则复用，成功后重查持久化完成标记直接返回。失败后仅允许玩家明确重试，可能产生新费用。若要求失败后也绝不再发，需禁用同轮主动重试。进度表、过期校验及空补丁语义见[主方案](design.md#6-自动与主动共用一次状态分析)。

### 次数限制具体放在哪里

仅靠 `analyzed` 只能拦住已经提交成功的轮次。两次请求如果先后读到 false，就会各自发起推理。需要在**分派前、调用模型前、提交时**分别处理。下面是拟议控制逻辑的可执行示例，省略权限、取消和观测接线。

```js
// 宿主为每个正式 Run 创建一次。所有该轮的分派共用同一个闭包。
function createDispatcherForRun() {
  const dispatched = new Set()
  return function dispatch(providerId, handler, send) {
    if (dispatched.has(providerId)) return
    dispatched.add(providerId)
    let used = false
    const complete = async input => {
      if (used) throw Error('ALREADY_REQUESTED')
      used = true
      return send(input)
    }
    return handler(complete)
  }
}

// 在服务端组合根创建一次，供 World 的自动和手动入口共同使用。
function createWorldAnalyzer(loadAndCheck, commitIfCurrent) {
  const pending = new Map()
  return function analyze(target, complete) {
    const key = JSON.stringify([target.sessionId, target.threadId, target.runId])
    const existing = pending.get(key)
    if (existing) return existing
    const job = Promise.resolve().then(async () => {
      const snapshot = await loadAndCheck(target)
      if (snapshot.analyzed) return 'already-analyzed'
      const output = await complete(snapshot.messages)
      return commitIfCurrent(target, snapshot, output)
    }).finally(() => pending.delete(key))
    pending.set(key, job)
    return job
  }
}
```

- `dispatch` 的 Set 属于正式执行实例，不能在每次分派时重建。World 的回调同步调用 `analyze`，在发布 `run.completed` 之前完成登记，不等待模型。每次手动调用先校验会话访问权限，再以服务端确认的原目标进入同一实例。`Promise.resolve().then` 使读取在登记之后才开始。跟随调用方断开不能取消其他调用方共享的任务。
- `commitIfCurrent` 在同一短事务内重查目标、授权、尾轮空闲状态、分析标记、修订与版本。目标仍然有效且版本未变才提交。即使是 `{"updates":[]}`，也将 `analyzed` 置为 true。下一次请求包括重启后的手动请求，读取到 true 即返回。普通字段编辑不得重置该标记。
- 该例中的 `send` 是唯一能触达宿主 `complete` 的端口。`used` 在第一个异步等待前置位，失败也不归还。脚本试图并发执行两次，只会有一次进入 `send`。World 的合并范围是当前服务进程，同一数据根的单进程前提见[启动时的独占检查](../../apps/server/src/infra/sqlite/application.ts)。
- **失败后再来的手动请求属于新尝试。** 在途合并无法区分一次失败后迟到的重复 HTTP 请求与玩家重新点击。首版禁止客户端自动重发分析 POST。若需在失败后也识别同次操作的网络重放，需另设请求标识并保存尝试结果。当前方案不承诺跨故障恰好执行一次。

## 如何观测

- 主 Run 的时间线在结束前建立 `kind: "hook", name: "afterRun"` 分派节点及每来源的 implementation，复用现有 [异步节点](../../apps/server/src/platform/trace/recorder.ts) 在主执行结束后回填。显示来源、跳过原因、请求次数、子 executionId、耗时、成功或丢弃等结果。已授权但未请求的来源也应能解释原因。保持原 Stop 观测含义。
- 发出请求时经过 [runtime.invoke](../../apps/server/src/platform/session-runtime/execution.ts) 的 `complete` 观测入口。由宿主把同一 Execution 传给受限的单次推理实现。公开 complete 保持字面消息契约，内部按原上下文续问时使用匹配叙事的序列化方式。观测记录请求前缀是否复用及原因，实际缓存读写 Token 取模型上报。给子执行的初始化信息增加宿主生成的源 runId、threadId、providerId 和自动或主动触发方式。原 Run 的 executionId 即 runId。关联值只用于观测，不能作为授权或合并请求的依据。子执行保留独立的模型、耗时、用量、停止原因和错误，支持从原轮定位。手动晚到的请求独立建记录，通过源 runId 反查，不改写已关闭节点。
- 需要区分“模型正常返回”和“业务写回成功”。例如 length、补丁越界、版本过期分别标明，不能只看 complete 的成功状态。子调用用量独立展示，不重复累计到主叙事。没有用量时显示未知。拒绝重复调用记录原因，不创建虚假模型请求。
- 观测沿用现有脱敏和会话访问边界，说明请求详情仍可能含剧情和状态。不得重复复制完整输入到父节点。[Trace](../../apps/server/src/platform/trace/index.ts) 生命周期随进程，丢失或关闭不影响正式结算、是否发起推理及幂等。它不能承担持久化计费凭证职责。

## 评审边界

涉及会话配置、来源契约、受限脚本端口、观测与费用授权。复用现有数据库 JSON，不新增表或依赖。此提案将改变[现有服务端约束](../../apps/server/AGENTS.md)中“只有前端发起后续推理”的边界，确认后才实施，届时同步文档和模块规则。若只实现主动命令，无需扩展插件后处理权限。[实施任务](tasks.md)列出文件范围及自动、手动、失败和观测验收。
