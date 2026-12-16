# Server 叙事运行时

舞台的一次 `session.send(text)` 创建一个 Run。一次 Run 可以包含多次 Pi 请求、多条公开回复、工具结果和摘要。会话是持久化单位，每轮使用独立的 Pi Agent。

## 对外入口

| 入口 | 职责 |
| --- | --- |
| `narrative.submit(sessionId, text)` | 取得会话许可，在同步事务中从存储最新 tip 创建 Run，继承上一轮状态，保存经会话 EJS 展开一次的玩家正文，模型和预设配置固定在本轮内存中。返回已提交的 receipt，并在后台运行 |
| `narrative.stop(sessionId, runId)` | 标记活动轮为 stopping，通过该轮的 AbortController 取消上下文准备、工具和生成 |
| `narrative.shutdown()` | 停止受理，取消并等待本进程的活动轮结算 |
| `narrative.run(sessionId, input, options)` | 进程内的一次性执行，接受可选 signal 和原生事件回调，返回本次最后一条助手消息。调用方持有结果 |
| `createAgent(registry, model, getApiKey)` | 创建最小原生 Agent。组合根解析 provider 和 modelId，凭据回调在发请求时按 credentialRef 读取密钥 |

`routes.ts` 处理 HTTP，`runs.ts` 管理受理和生命周期，`execute-run.ts` 配置本轮 Agent。`messages.ts` 构建模型回放序列，`record-run.ts` 消费真实生成事件，`compaction.ts` 选择历史边界并提交检查点，`summarize.ts` 发起独立的 Pi 摘要请求，`usage.ts` 记录单次请求。叙事执行在场景入口注入 `tools/read-materials.ts`。Run 与消息查询归 sessions，会话详情和舞台首屏聚合归 module/session-detail。

主叙事使用本轮会话快照中的模型连接和 `runtimeConfig.thinkingLevel`。值为 null 时沿用 Pi Agent 默认；显式档位经当前模型能力复核后应用于本轮 Agent，包括工具返回后的续调。已保存档位失效时，本轮按能力错误结算。自动摘要和插件创建的独立 Agent 使用各自的请求设置。

## 上下文与资料

```ts
const messages = await context.buildSessionMessages(sessionId, { input: { entryId: userEntryId } });
const preview = await context.buildSessionMessages(sessionId, { input: { text: '推门。' }, presetId });
const custom = await context.buildSessionMessages(sessionId, { systemPrompt: '用 <%- system.language %> 回答。' });
```

正式发送在持有会话写入许可时调用 `context.renderTemplate(session, text)`。模板中的 `user.input` 是提交原文。服务端校验最终正文后提交玩家消息，HTTP 回执和 run.created 引用同一记录。构建模型上下文时按 entryId 读取已保存正文，历史只按保存值回放。

服务端构建消息的可选参数 `activeMaterial` 默认为 true，允许关键词命中新的角色和世界书条目。临时会话 Agent 在服务端传入 false，使用常驻资料并回放当前历史已载入的资料。近期剧情和临时指令均不会触发新增条目。临时 input 仍在同一快照上展开为 user 消息，并提供给预设的 user.input。直接传给 buildSessionMessages 的 text 是最终文本。显式列表由 `context.renderMessages(session, { systemPrompt, messages })` 求值，各字段共用末条 user 消息的原始正文作为 user.input，保持角色和顺序。Agent 入口负责 Pi 消息格式转换。

默认使用快照中会话配置的预设。显式 presetId 可选择其他预设，systemPrompt 可提供作者 EJS 模板。预设的节点顺序决定最终消息顺序，包括 context 后方的节点。需要重复使用同一读取位置时，两种构建方法也可接收 getSessionContext 返回的快照。prepareSessionMessages 返回同一份快照、带来源与 entryId 的消息行、常驻条目 ID、资料和匹配诊断。叙事执行器把消息行转换为 Pi 消息，按构建顺序一次提交。

关键词扫描取当前轮和前一轮的公开对白，覆盖已提交的部分回复。常驻资料进入预设变量，on_mention 新命中项按 order 渲染成带标题的资料快照。按需目录由本轮世界快照构建。有目录时注册 `read_materials({ ids })`，按请求顺序返回正文或 unavailable，保留重复 ID。成功结果以 Pi toolResult 回放。预设可通过 resources、state、user 和 system.language 读取渲染变量。

首次发送或回放关键词资料时，模型收到的 user 消息以 `<material kind="character" id="…">` 或 `<material kind="lorebook" id="…">` 开头，以 `</material>` 结束。引擎在组装消息时转义 ID 和正文，并包装已保存的标题与正文。`activeMaterial: false` 时仅包装保留历史中已有的资料。

主请求发起时，叙事执行器在预算裁剪后归集激活清单。常驻角色与世界书按对应预设节点选入的 ID 统计；动态条目取本次请求保留的关键词资料快照和成功的 `read_materials` 工具结果，按类别去重。摘要中提及的条目不单独计入。

## 一个 Run 的时序

```mermaid
sequenceDiagram
  participant H as 舞台 Host
  participant N as narrative
  participant S as sessions / SQLite
  participant C as context
  participant P as Pi Agent
  participant M as Pi 模型接口
  H->>N: POST narrative/runs，input.text
  N->>C: 按会话快照展开玩家输入
  N->>S: 保存最终正文，创建 Run 和玩家条目
  N->>C: 读取到玩家条目，按预设准备消息
  N-->>H: 202 receipt，与 run.created 用同一 ID
  C-->>N: 有序消息、来源和资料
  N->>S: 提交关键词资料
  N->>P: prompt，声明本轮可用工具
  loop 每次请求
    opt 滚动摘要达到阈值
      N-->>H: run.summarizing
      N->>N: 用 Pi findCutPoint 选择旧历史
      N->>M: summaryPrompt、上次摘要和选中的旧消息
      M-->>N: 摘要正文
      N->>N: 校验含新摘要的完整输入
      N->>S: 原子保存摘要、firstKeptEntryId 与摘要用量
      N-->>H: run.summarized
    end
    P-->>N: 生成思考或正文增量和消息定稿
    N->>S: 按 messageId 更新并保存原生响应
    N-->>H: run.delta，定稿含完整快照
    opt read_materials
      N-->>H: run.tool running
      P->>C: 按本轮目录并发读取
      N->>S: 按声明顺序提交每个调用的工具结果
      N-->>H: run.tool 单次调用终态
    end
  end
  N->>S: 提交终态、用量和激活
  N-->>H: 释放许可，激活通知、run.usage、completed 或 stopped
```

订阅和受理响应可能交错，宿主按 runId 和 messageId 归并。每条真实助手消息首次输出可展示的思考或正文时获得独立 ID。两段文本按各自的 UTF-16 偏移累积，终稿快照校正两者。已发布任一段后发生上下文溢出时，保留本次可见输出并结束该轮。工具前后的助手消息分别定稿。准备阶段回放的历史或作者消息仅参与提示词构建。断线时服务端继续执行，重连后阅读器先订阅再查询，偏移缺口按 Run 重读。

## 轮后状态更新

玩家轮正常结算并释放叙事许可后，服务端通过共享 EventHub 发布一次 `run.state_update.requested`。capability 按名称订阅，调度事件不转发到 SSE。开场、停止及失败的轮次不触发。后台失败不会改变叙事结果。

当世界卡声明了 run 根且直接上一轮存在对应值时，系统调用一次 `capabilities.runAgent`。上下文截止本轮定稿，包含本轮输入、工具轨迹及正文，关闭关键词资料激活。在末尾追加英文指令和按根合并的上一轮最新值、作者规则与数值范围。临时消息不进入剧情历史。

完整响应为 JSON 数组，每项含 `path`、最终 `value`，可带字符串 `reason`。按序跳过无效项，有效变化一次写入目标轮已有的快照。允许并发覆盖；后续轮已经继承的快照维持原值。模型用量含缓存读写，沿用 `sr.run.usage`。空数组或全同值不发送状态变更事件。

## 存储、压缩与恢复

| 条目 | 模型回放 | 舞台 |
| --- | --- | --- |
| message/user | 已保存的玩家正文 | 玩家消息 |
| message/assistant | payload.message 保存完整 Pi 消息，原序包含 text、thinking 和 toolCall | 正文、可展示思考和状态，纯调用没有空消息 |
| message/toolResult | payload.message 保存一次调用返回的一条原生结果 | 只提供工具展示摘要 |
| material / NULL | payload.text 是单份关键词资料快照，payload.details 是单元素身份数组 | 激活面板 |
| compaction / NULL | 摘要正文、tokensBefore、firstKeptEntryId | 摘要阶段事件 |

v48 的消息统一存入 payload.message。开场使用本地构造的 replay 助手消息和零用量。流式输出在同一 ID 上更新原生快照，定稿整体替换。中断时若已公开的前缀长于原生终稿，ext_data.partialDisplay 只记录既有可见规则允许补足的后缀，模型回放仍使用原消息。最近两轮扫描和剧情模板只取对白文本块。

### 工具执行与恢复

工具用 `SRToolDefinition` 声明。叙事入口选择工具和权限，`bindTool` 将定义绑定为 Pi AgentTool。Pi 校验模型参数、调度并发执行及续调，SR 传入本轮只读的 `ctx.meta` 和 `ctx.materials.read`，检查执行权限与结果并负责持久化。一次性叙事执行不写入 Run。插件 Agent、轮后状态更新和自动摘要均不开放工具。

一条定稿助手消息可声明多个工具。调用 ID 必须非空且在该消息内唯一，无法配对的消息以 partial 保存并停止执行。结果通过 `ext_data.tool.assistantEntryId` 和 `payload.message.toolCallId` 关联，联合唯一索引阻止重复写入。parent_id 始终指向物理上一条。ext_data.tool 另存 order、来源、终态和公开摘要。执行结束事件只记录展示信息，Pi 返回结果消息后按声明顺序提交。舞台契约见 [Run.tools](../sdk/02-session.md#工具调用)。

关键词和成功读取的资料统一以 `{kind,id}` 表示。read_materials 在 payload.message.details 中按请求顺序保留所有成功项，包括重复读取。正文仅在 content 中，执行期 structuredContent 不写入消息。Pi 自建错误保留原生 details，错误不贡献资料身份。保留窗口内的旧快照按世界内唯一 ID 抑制重复关键词命中，激活按类别去重。

停止结算和启动恢复只为已定稿的合法调用补齐缺失结果，来源为 interruption，isError 为 true。此标记表示未取得已提交的结果，不重试工具。流式碎片、无法关联的调用、因 error 或 aborted 未执行的调用及其补记成组排除在模型历史之外。正常完成的批次在摘要切点两侧保持完整。

每次主请求（含工具续调）的有效输入上限为 `min(预设最大输入, 模型上下文窗口 − 有效输出上限)`。有效输出上限取预设与模型最大输出的较小值。请求记录保存实际输入上限、末端 entry ID 和模型消息内容指纹。当前模型、已渲染的历史前缀、预设节点与工具声明相符时，沿用该次实测输入并估算新增部分。缺少可比记录时用 Pi 估算，加上多字节文本的 UTF-8 修正。估算值可能与供应商计量不同。

滚动摘要和滑动窗口先保留预设节点、当前玩家输入、待使用的资料和最近一组工具调用及其结果。Pi 的公共 `findCutPoint` 选择合法消息边界，优先切较早的剧情。空间不足时可压缩本轮已经完成的工具交换。预设节点保留作者定义的消息角色和顺序，包括 context 之后的节点。滑动窗口在超过有效输入上限时裁剪此次请求。

滚动摘要在完整请求估算达到有效输入上限的 90% 时尝试压缩。有效输入上限取预设输入上限与模型窗口扣除输出预留后的较小值。扣除固定内容后，剩余额度的 60% 是「新摘要及保留历史」的软目标。选切点时，先给摘要正文预留目标的一半（最多为本轮输出上限），另计 Pi 回放摘要的包装开销。选定切点后，剩余目标空间可全部用于摘要。合法切点无法达到目标时允许使用剩余硬预算。无可压缩前缀且原请求仍在硬上限内时，正常发出主请求。

每次压缩仅调用一次当前模型。系统消息原样使用预设的 `summaryPrompt`，用户消息是含 `history` 和可选 `previousSummary` 的 JSON。历史按原顺序用 Pi 的 `serializeConversation` 转为文本，其工具结果最多保留开头 2,000 个字符，思考块跳过。预设节点、待回复的玩家输入、保留的历史以及可调用工具列表均不进入摘要请求。模型完整结束且返回非空正文后，SR 用实际文本重建输入并复核估算。结果须比压缩前短且处于硬上限内。满足条件即可提交检查点，即便超过软目标，也只生成一次摘要。摘要的文本增量只在服务端消费，舞台接收阶段事件。

摘要的 parentId 是发布时的会话末端，firstKeptEntryId 是保留历史的起点。若切点越过仍在等待回答的玩家消息，retainedInputEntryId 引用其原文。后续恢复使用最新已采用的摘要、该玩家条目（如有）和从切点起的历史。舞台仍能分页读取全部对白。取消、模型失败或候选摘要过长均保留原恢复边界，已经发起的摘要调用计入本轮用量。供应商明确拒绝上下文长度且该请求尚无可见输出或新工具调用时，最多尝试一次压缩后续调。

主请求按调用记入 metrics.main，摘要调用记入 metrics.summaries。没有供应商计量的调用计为 unknown。预算失败的 Run 提供估算输入、输入上限、受保护内容大小和预设节点开销。已开始的 Run 停止时保留已提交消息，生成中的助手消息收为 partial，并保留已发布的正文与思考文本。

例如，玩家输入命中一条关键词资料，随后助手同时发起 A、B 两个调用并在结果返回后答复。落库与回放顺序为 `user → material → assistant(A,B) → toolResult(A) → toolResult(B) → assistant`。即使 B 先执行完，B 的结果仍以 A 的结果为物理父条目，两个结果都关联到同一个助手条目。端点与事件字段见[HTTP](server-http.md)及[会话事件](server-events.md)。

## Debug 回合日志

运行 `pnpm debug`，或启动服务时设置 `SERVER_DEBUG=true`。启动终端按 Run 输出卡片，卡头包含 runId、sessionId、presetId 和可用的 provider/model。卡内按发生顺序记录本轮事件，跳过 `run.delta`。并发时，后开始的卡片缓冲至上一张结束，再连续输出。

每个 `[model request] #N` 对应一次实际的 Pi stream 调用。其下的 `messages` 是发起该调用时的完整 JSON 消息数组，每条消息一行。摘要请求位于 `[run.summarizing]` 与成功后的 `[run.summarized]` 之间，带有 `summary` 标记、实际 provider/model、可用的 maxTokens，以及原始摘要指令和历史输入。示例如下：

```text
│ [run.summarizing]
│
│ [model request] #2  summary  model=deepseek/deepseek-flash  maxTokens=512
│ messages[2]
│ [
│ {"role":"system","content":"用中文概括已发生的剧情。","timestamp":0},
│ {"role":"user","content":"{\"history\":\"[User]: 明早去东门。\"}","timestamp":1797057138230}
│ ]
│
│ [run.summarized]  entryId="c17"
```
