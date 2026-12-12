# 统一会话 EJS、send 回执与 capability Agent 调用

## 目标

由服务端 ContextService 对外提供按会话展开文本模板的能力。正式发送、临时 Agent 输入、预设、角色和世界书正文共用当前叙事预设的完整 EJS 环境。这里的调用方是服务端业务模块，前端继续使用现有的发送和 Agent 接口。

## 三条调用链的目标与当前实现

| 调用入口 | 本次要实现的行为 | 当前代码行为 |
| --- | --- | --- |
| `session.send(text)` | 先由 `context.renderTemplate()` 展开输入，再保存最终玩家正文。SDK 把含已保存 `userMessage` 的回执返回给调用方，模型继续生成。 | `submit` 取得写入权后由 `sessions.createRun(permit, text)` 保存原文。模型上下文按 `entryId` 读取这条消息，预设能引用其原文。HTTP 202 回执和 `run.created` 携带已保存消息，SDK 只取 `runId` 更新状态。 |
| `runAgent({ context: { kind: 'session', input, presetId? } })` | context 在同一快照上先展开临时输入，再用结果匹配关键词、填入预设的 `user.input` 并生成临时 user 消息。调用返回 `TextResult`。 | `buildSessionMessages()` 直接把临时原文用于这三个位置。预设本身执行 EJS，输入里的标签按字面保留。正式 Run 活动期间，此模式返回忙碌。 |
| `runAgent({ context: { kind: 'messages', systemPrompt?, messages } })` | **capability 把整组原始消息交给 `context.renderMessages()`。** 它使用同一会话快照，展开 `systemPrompt` 及每条 user/assistant 正文中的 EJS，保留角色和顺序。Agent 层把渲染结果转换成 Pi 格式并调用模型。 | capability 直接调用 `replay()` 做格式转换，模型收到调用方提供的字面文本。末条消息须为 user 是请求校验规则。正式 Run 活动期间也可调用此模式。 |

例如玩家名为“小林”，在显式消息的 `systemPrompt` 中传入 `你正在协助<%- user.name %>。`，当前模型收到这段源码。按目标方案，模型收到“你正在协助小林。”。两种 capability 调用均返回生成结果，均不写剧情历史。

核对入口见[叙事提交](../apps/server/src/domains/narrative/runs.ts)、[正式 Run 构建上下文](../apps/server/src/domains/narrative/execute-run.ts)、[两种 capability 分支](../apps/server/src/domains/capabilities/agent.ts)、[会话消息组装](../apps/server/src/domains/context/session-messages.ts)、[预设与历史渲染](../apps/server/src/domains/context/stages/render/index.ts)和[舞台 SDK](../packages/sr-sdk/src/stage/runtime.ts)。

## 目标设计与调用顺序

### 正式发送：保存成功后返回回执

```mermaid
flowchart TD
    A["舞台调用 session.send(text)"] --> B["叙事服务取得会话写入权"]
    B --> C["context.renderTemplate 展开玩家输入"]
    C --> D["校验最终正文并保存玩家消息"]
    C -->|渲染失败| X["释放写入权，返回错误，保留草稿"]
    D -->|校验或保存失败| X
    D -->|提交成功| R["SDK 返回 Accepted，包含已保存的 userMessage"]
    D -->|提交成功| H["context 按 entryId 读取已保存正文并组装会话消息"]
    H --> M["Agent 转成 Pi 消息，调用模型"]
```

两条成功分支都依赖玩家消息提交成功。回执无需等待模型生成。输入模板的 `user.input` 取玩家提交原文，后续预设的 `user.input` 取已保存正文。普通文本直接通过，历史按保存值读取。

### 临时 Agent：两种模式都在模型完成后返回结果

```mermaid
sequenceDiagram
    participant P as 插件
    participant K as Capability
    participant C as ContextService
    participant A as Agent 适配层
    participant M as 模型
    P->>K: runAgent(request)
    alt kind = session，按会话构建消息
        K->>C: buildSessionMessages(sessionId, options)
        C->>C: 取会话快照，展开临时 input
        C->>C: 用最终正文匹配关键词，渲染预设并组装历史
        C-->>K: 会话消息和临时 user 消息
    else kind = messages，按显式列表渲染
        K->>C: renderMessages(sessionId, systemPrompt 与 messages)
        C->>C: 同一快照展开 systemPrompt 及每条 content
        C-->>K: 仅显式消息，保留角色和顺序
    end
    K->>A: 提交渲染结果
    A->>M: 转成 Pi 消息并请求生成
    M-->>A: 模型回复
    A-->>K: 生成结果
    K-->>P: TextResult
```

两个分支都复用完整的会话 EJS 环境，渲染失败时在调用模型前返回错误。临时输入与结果均不写剧情历史。session 模式用展开后的正文作为预设的 `user.input`。messages 模式将末条 user 消息的原始正文作为各字段的 `user.input`，每个字段独立展开一次。该模式沿用现有字符串字段，末条消息须为 user。

`renderTemplate` 和 `renderMessages` 都接受会话 ID 或已取得的快照，选材、只读变量和帮助函数由 context 准备。预设仍支持批量执行和节点间局部变量。Pi 格式转换位于 Agent 层。

例如玩家名为“小林”时，发送 `我是<%- user.name %>` 会保存“我是小林”。将同样文本传给 session 模式的 `input`，或在 messages 模式传 `{ role: 'user', content: '我是<%- user.name %>' }`，模型都会收到临时消息“我是小林”。**兼容性变化**集中在显式消息中原先按字面传递的 EJS 标签。例如，插件希望向模型展示源码 `<%- user.name %>` 时，传入 `<%%- user.name %>`。上下文中的已保存历史仍按保存值回放。

### Agent 消息格式转换

capability 的两个分支分别调用 `buildSessionMessages()` 和 `renderMessages()`，把结果交给 Agent 调用入口。Pi 需要将纯文本 assistant 正文包装为内容块，并补足模型消息元数据。将现有 `replay()` 在 Agent 适配层更名为 `toPiMessage()`，集中负责这一步；capability 移除逐条 `map(replay)`。格式转换只处理消息结构，渲染完成的文本不会再次作为 EJS 执行。

叙事的 `sessionTranscript()` 继续负责摘要、资料与持久化 entryId 的对应关系，在建立该映射时复用同一转换函数。已转换的 Pi 消息在后续提交时直接传递，保留原生 assistant 的内容块、工具调用、toolResult 和摘要，也保留消息对象与 entryId 的关联。[现有格式转换](../apps/server/src/module/agent/replay.ts) · [叙事消息映射](../apps/server/src/domains/narrative/messages.ts)

行动建议沿用现有调用方式：插件替换 `{{args}}`，把完整字符串作为 session 模式的 `input` 提交，由服务端按统一 EJS 规则展开一次。

## 契约

- 世界卡中的角色和世界书 `prompt` 与预设使用同一套变量、帮助函数和求值规则。创作者负责模板中的变量引用及可选值回退。表达式报错时沿用现有诊断，指出对应素材与行号，供创作者定位修正。
- 一份只读会话环境提供 system.language、user.id/name/input、characters、lorebook.entries、resources、state.global/session/run、yaml() 及当前隔离运行时已支持的 EJS 语法。沿用当前选材规则，例如 characters 表示常驻角色，按需资料仍按工具目录读取。通过玩家输入可以将当前环境内的资料正文、状态值输出到公开的玩家消息。
- 正式 send 取得会话写入权后，以提交前的会话末端取快照。输入模板中的 user.input 等于提交原文。把表达式结果当文本追加，求值只做一次。模型上下文以已保存的玩家正文作为 user.input 和本轮输入，关键词加载以实际消息为准。普通文本直接校验保存。
- 例：发送“我是<%- user.name %>”，玩家名为“小林”时，玩家消息、HTTP 回执、run.created 和本轮上下文的玩家正文都是“我是小林”。模板输出里碰巧出现的 EJS 标签按字面保留。旧消息继续读取已保存文本。
- 选材、语法、只读环境、帮助函数和隔离限制走同一实现。保持预设节点顺序及既有共享局部变量语义，独立素材仍有自己的局部作用域。素材 prompt 按需读，完成后缓存；维护正在求值的素材 ID 链，出现自引用或间接循环时提示引用链。模板原样输出和 XML 转义沿用 EJS 标签语义。现有素材嵌入所需的尖括号编码归属于素材输出边界，测试覆盖原有消费端的表现。
- 结果为空白或超过现有 100,000 个 UTF-16 码元限制，或模板执行失败，提交失败，释放写入权，保留草稿。数据库事务仅保存最终正文。关闭期间须能等待或中止仍在渲染的提交。成功返回现有 Accepted，模型继续异步生成。

## 为什么涉及这些文件

| 变更来源 | 必要性与边界 |
| --- | --- |
| 三个调用入口 | **直接需要。** context 提供单段与列表渲染。send 把求值放在事务前，路由等待保存完成，SDK 返回已有回执。两个 capability 分支共用 context，Agent 适配器负责 Pi 格式转换。HTTP 回执和玩家消息表都已有所需字段。 |
| 全部 EJS 位置能力一致 | **范围增加最多的部分。** 现有预设可以用完整变量和 `yaml()`，角色及世界书正文走 `materialOnly`，按需读取工具还会在稍后执行。为兑现「全局一套能力」，需要统一 worker 的环境，并让这些读取点拿到本轮快照。只接通三个新入口会留下已有差异。 |
| Pi 辅助函数命名 | **格式转换必需，重命名可独立做。** 把 capability 里的逐条转换收进 Agent 入口即可实现分层。将 `replay` 改名为 `toPiMessage` 才需要同步改路径和叙事调用方的导入。 |
| 测试与文档 | 文件树也列出了验收和契约说明。比如 `turn-log.test.ts` 要适配发送受理变为异步，运行时文档要说明保存时机；两者都没有引入新的业务模块。 |

三条入口和全局 EJS 一致性一起验收。数据库、舞台输入框和 Markdown 展示可直接沿用。

## 计划文件树

本节除标为“新增”者均为修改。

~~~text
apps/server/src/
  module/agent/
    replay.ts → to-pi-message.ts  重命名，保留一份文本消息到 Pi 消息的转换实现
    index.ts                    在 Agent 调用入口适配 context 返回的消息，兼容已准备好的 Pi 输入
  infrastructure/template-runtime/
    index.ts                    统一渲染作业入参，消除 materialOnly 能力分支，保留并发和取消机制
    worker.mjs                  所有模板安装同一帮助函数和只读绑定，复用素材求值、缓存和循环检测
    runtime.test.ts             更新原本断言 yaml 仅限预设的用例，覆盖嵌套、循环、转义和错误行号
  domains/context/
    stages/render/session-template.ts  新增，从现有选材结果和本次输入组装统一的会话模板环境
    stages/render/preset-prompts.ts    预设节点交给公共环境执行，保留筛选、顺序和输出映射
    stages/render/index.ts             将已准备的环境传给预设，避免在节点渲染时再组装
    session-messages.ts         在 ContextService 公开 renderTemplate 和 renderMessages，保留历史与显式输入边界
    materials.ts                关键词和按需资料使用完整环境，保留目录、去重、缓存和资料消息格式
    context.test.ts             验证原始消息列表渲染、变量一致性、角色和顺序、转义与单次求值
  domains/narrative/
    messages.ts                 复用 toPiMessage，保留摘要和 entryId 与消息对象的映射
    runs.ts                     在取得写入权后等待渲染；失败或关闭时回收资源，提交成功后再发布回执和事件
    routes.ts                   等待异步提交完成后返回 HTTP 202
    execute.ts                  按需读取工具使用本轮准备好的模板环境，覆盖其两处装配入口
    execute-run.ts              正式叙事执行把准备好的环境交给工具
    runs.test.ts                覆盖普通文本、模板、保存失败、并发发送、关闭和历史重放
    turn-log.test.ts            适配异步提交，校验日志仍归入正确 run
  domains/initialize/index.test.ts    更新按需资料读取器的集成用例以使用本轮环境
  domains/capabilities/
    agent.ts                    将显式列表交给 renderMessages，会话分支使用 buildSessionMessages
    agent.test.ts               验证两种分支的模型输入、显式 EJS、转义、模型调用前失败及忙碌语义
packages/sr-sdk/src/
  stage-contract.ts             send 的公开类型改为 Promise<Accepted>
  stage/runtime.ts              更新本地运行状态后返回宿主已传来的完整回执
scripts/session-stage.test.mts  验证 await send() 返回实际保存消息，包括事件先于回执的情况
docs/
  runtime/server-http.md        说明正式发送的保存时机和两种 capability 请求的字段语义
  runtime/server-narrative.md   说明保存前后 user.input 的含义和历史重放
  sdk/02-session.md             更新 send 返回类型，给出两种 runAgent 渲染输入的示例
  creator/presets-and-models.md 维护统一变量与帮助函数清单
  creator/world-content.md      更新作者正文与玩家输入的示例
  reference/world-card.md       更新角色和世界书正文的作用域描述
apps/server/AGENTS.md           记录服务端模板执行应复用同一环境的长期工程原则
~~~

数据库结构和 publicMessage 已经能存储和返回最终玩家正文。舞台宿主已经透传 HTTP 回执。现有 EJS 编译器、快照采集、素材激活和 Markdown 展示可以直接复用。
