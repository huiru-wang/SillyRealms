# SR 全局可编程插件系统技术方案

设计稿，尚未实施。配套[实施任务与验收](SR全局可编程插件系统实施任务.md)。首期接入叙事发送和重新生成，覆盖现有四项官方叙事功能及官方组件包。

## 1. 插件作者面对的接口

| 入口 | 作者可以做什么 | 宿主保证什么 |
| --- | --- | --- |
| 预设节点 | 声明适用的预设类型、初始位置、角色和默认 prompt | 编辑器展示、编辑、移动和启停节点，保存作者配置 |
| `context.afterPresetRender` | 直接修改当前候选的全部 prompt 和消息，增删、替换、移动任意节点或消息 | 依序传递修改，按修改后的内容计入预算，原会话和已保存预设保持各自的存储语义 |
| `output.afterGenerate` | 注册时省略正则可接收全部输出；提供正则可接收匹配、捕获组和位置 | 正文流到第一个固定协议头为止。生成结束后，宿主把同一原文或其中各自命中的协议块交给监听器 |
| 消息数据与事件 | 按消息 ID 读本插件的数据，组件在提交后刷新 | 助手消息、消息附属数据、有效状态和 run 结算保持一致 |

平台统一模型输出的协议头，插件定义自己的协议标签和内容格式。公开 SDK 无需独立的 capability 对象或专用历史附文操作。插件可以更改 system prompt、删掉别的节点、加入任意格式的文本。沙箱负责凭据、文件、KV 和网络的边界；接受插件的用户决定其对叙事的影响。调度、模型协议形状、资源回收和数据库一致性是宿主的实现责任。

## 2. 当前项目的上下文生命周期

下表描述**现行叙事 prepareContext**。目前代码中没有上述两个插件 Hook。下文的“候选”指为了满足输入预算而尝试的一组历史条目和摘要。

| 阶段 | 现行代码实际持有的数据与行为 | 小饭馆示例 |
| --- | --- | --- |
| ① 准入与输入 | 发送先加会话写锁并保存用户消息。上下文用例的业务入参只有 sessionId，从当前 tip 读取。重新生成按会话重放最新可再生 run，保留原输入和输出前摘要，预留新助手 ID | 已有 m1–m4，玩家发送 m5「来碗牛肉面」。m5 已入库 |
| ② 同步捕获 | 在首次 await 前复制会话、世界领域对象、完整历史条目、预设和模型配置、立绘目录、tip 上的三域状态等。按最近两条可见助手消息批读既有输出。此时世界中未激活的角色和世界书条目也在源数据里 | 能看到「牛肉面」「后厨」两份原始世界书条目。尚未决定本次用哪份 |
| ③ 选择历史候选 | 分离可复用摘要及其覆盖区间，从剩余历史投影可见正文，排除摘要条目、推理和工具调用。只有末尾普通用户消息单列为 user.input。助手结尾或空会话无本轮输入 | 候选为 m1–m4 和单独的 m5 输入；m5 不会在历史里出现两次 |
| ④ 激活和排序 | 用摘要、候选对话和本轮输入做关键词扫描，用捕获的状态判断 load.when；处理启用位、排除词、角色和世界书顺序。得到角色名册、选中素材源、三域记录、资源和激活诊断。此步尚未执行提示词模板 | 「牛肉面」命中；「后厨」未命中；角色名册仍可包含本轮没有 prompt 的角色 |
| ⑤ 渲染预设 | 按保存顺序执行参与的 EJS 节点，共享该候选的顶层声明。选中的角色和世界书 prompt 在被访问时各自惰性渲染。产物是 JS 的 Map，键为节点 ID、值为渲染后的字符串。context 是宿主展开标记，Map 中无此键 | userInput 的模板引用 user.input 后得到「来碗牛肉面」；worldState 可用 yaml(state.message) 输出状态。未引用的素材不会仅因激活就单列为模型消息 |
| ⑥ 组装模型消息 | 按预设顺序将非空渲染文本转为消息；在 context 位置放入采纳的摘要（system）和按时间排列的历史。当前原生逻辑给保留的近期助手消息附上启用的状态、建议、立绘旁注。模型消息含 role、content、timestamp；节点 ID 和消息下标的关联保留在旁路 diagnostics | m4 的副本可带旧建议，数据库中的 m4 仍是原正文 |
| ⑦ 预算与重算 | 估算实际组装内容。滑窗按完整 run 裁剪，保护未答复用户所在 run。滚动摘要保护该 run 另加五个历史 run，用占位文本评估候选，至多调用一次摘要模型，再用真实摘要重新评估。候选变化会重新执行③–⑥ | 含关键词的历史消息可能被裁掉，激活集合、节点文本和预算随之改变；占位摘要也可能出现在内部预算候选中 |
| ⑧ 返回与调用 | 新摘要成功时复核 tip/source，将摘要及计量存入所属 run；即使随后容量失败，已提交摘要仍有收据。检查最终模型消息顺序，返回请求、父条目、摘要收据、所选候选的激活与无正文诊断。凭证在模型调用侧解析 | 模型只收到最终采用的一份上下文 |
| ⑨ 输出与结算 | 当前硬编码流分离和四项后处理从原始输出中提取结果。宿主按既有停止策略保留部分正文，结算后解锁并发送事件。最终匹配的激活 ID 随叙事结算保存 | 新版将在这一段接入通用输出分发并移除原生后处理 |

实现依据见[捕获](../apps/server/src/usecases/context/capture.ts)、[历史投影](../apps/server/src/usecases/context/stages/history/index.ts)、[素材筛选](../apps/server/src/usecases/context/stages/materials/index.ts)、[预设渲染](../apps/server/src/usecases/context/lib/preset-prompts.ts)、[组装](../apps/server/src/usecases/context/stages/assemble/index.ts)、[预算规划](../apps/server/src/usecases/context/stages/compact/plan.ts)、[准备入口](../apps/server/src/usecases/context/prepare.ts)和[叙事结算](../apps/server/src/usecases/narrative/execute.ts)。

新设计在⑤与⑥之间构造可写对象。为使插件能直接编辑历史，宿主先将 context 标记对应的摘要和历史放进该节点的 messages，再交给插件；这时仍保留节点分组，最终扁平化在 Hook 链结束后进行。原有旁注随官方插件迁移，避免同一份建议被追加两次。

```mermaid
flowchart TD
  A[捕获本轮快照] --> B[选择候选和激活素材]
  B --> C[渲染预设并生成有序节点和消息]
  C --> D[context.afterPresetRender 逐插件修改]
  D --> E[扁平化并计算实际预算]
  E -->|裁剪或摘要后重算| B
  E -->|选中| F[调用模型]
  F --> S[流式推正文，遇协议头后隐藏整个尾部]
  S --> G[冻结助手原文并复核分界]
  G --> H[output.afterGenerate 从同一原文匹配并分发]
  H --> I[提交协议头之前的正文与节点草稿]
  I --> J[释放锁后发布事件]
```

## 3. 包、预设节点和执行顺序

安装目录为 `data/plugins/<owner>/<name>/<version>/`，含 plugin.json、可选 main.js、components/、locales/ 和 assets/。包目录按安装版本只读，可写文件另放在应用数据根内。纯组件包可省略 main.js。示例清单如下。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "main": "main.js",
  "contributes": {
    "presetNodes": [{
      "id": "actions",
      "presetType": "narrative",
      "placement": { "after": "userInput" },
      "role": "system",
      "prompt": "先写完整正文，再追加 <sr_extensions><actions>行动建议字符串 JSON 数组</actions>。"
    }]
  }
}
```

安装将节点列入相应类型预设的可添加项，预设管理展示来源、实际位置和启用状态；发行默认预设直接包含相应官方节点。作者添加时按 before/after 锚点定位，一次同锚点按完整节点 ID 排序；随后以保存的 nodes 顺序为准。锚点缺失时编辑器提示选择位置。正式预设记录含 `kind: "plugin"`、完整 id、name、enabled、role、prompt。更新包保留作者编辑；缺包保留记录并显示缺失。注册绑定本包节点本地 ID，随该节点在当前预设生效；同一预设中完整 ID 唯一。v1 先接入 narrative；reply_assist 具有独立草稿生命周期，编辑器应标明各类别的运行时支持。

以下两个 Hook 均通过 main.js 的默认导出 `register(sr, { mode })` 注册，mode 为 model 或 agent；无需区分模式的插件可以省略第二个形参。注册在取得本轮模式后、构建候选之前完成，本轮冻结包版本、启用节点、处理器及顺序。先按作者保存的预设顺序，再按节点内部注册顺序。插件在工作上下文中增删或移动节点只改变模型请求，启停配置、注册表和本轮调度次序归预设管理。全局安装、按所用预设执行。

## 4. 两个 Hook 的完整契约

以下 TypeScript 是拟议的 SDK 边界。回调在隔离运行时执行。上下文桥仅回传序列化成功的工作副本，宿主通过 RPC 应用修改。模型配置中的凭据引用、供应商原始包和写入许可均不进入回调。

```ts
type Role = "system" | "user" | "assistant"
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Message = { role: Role; content: string; timestamp?: number; messageId?: string }
type Node = { id: string; kind: "system" | "custom" | "context" | "plugin"; messages: Message[] }
type Candidate = { nodes: Node[] }
type RunInfo = {
  sessionId: string; runId: string; assistantMessageId: string
  mode: "model" | "agent"; input: { messageId: string; text: string } | null
}
type Match = {
  text: string; start: number; end: number
  captures: (string | null)[]; groups: Record<string, string | null>
}
type Output = { kind: "text"; text: string } | { kind: "matches"; matches: Match[] }
type OutputDraft = { data?: Json; stateUpdates?: { path: string; value: Json; reason?: string }[] }
type Awaitable<T> = T | Promise<T>

interface Plugin {
  on(name: "context.afterPresetRender", options: { node: string },
     handler: (ctx: Candidate, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void>): void
  on(name: "output.afterGenerate", options: { node: string; match?: { tag: string; body: RegExp } },
     handler: (output: Output, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void | OutputDraft>): void
}
```

**上下文 Hook。** ctx.nodes 是按模型顺序排列的所有参与节点。保留已渲染为空的节点（messages 为空），展开后的 context 分组内依次为摘要、历史条目；历史条目携带原 messageId，本轮输入的渲染消息也可携带 m5 等来源 ID。原始输入摘要在 run.input，唯一决定发给模型内容的是 ctx.nodes。插件可用普通 JS 原地修改任意字段或数组，清空、添加、删除、移动整组或某条消息，包括 context 和 system。旧预设文件仍按配置规则保存唯一 context 标记，运行时工作副本可删除该组。新增消息可省略 messageId；来源 ID 仅作引用，不能作为改写数据库条目的命令。

每个处理器从前一个成功处理器的工作副本开始，返回 void 后宿主采纳修改。异常、超时或数据无法序列化时丢弃该次修改并继续。最终按节点和消息顺序扁平化，移除空正文，按适配器检查可发送的角色和顺序，再估算预算。非法最终请求或无法满足输入预算，沿用准备失败路径，不悄悄恢复旧 prompt。节点 ID 用于诊断，新增组需有唯一 ID。激活收据仍表示材料筛选的结果；诊断的最终消息下标须按编辑后的输出重新计算。

每次候选评估从干净源数据开始，预算候选及真实摘要候选都可能触发回调；不能假设每个 run 只调用一次。摘要模型本身不派发这两个叙事 Hook。上下文用例通过注入的执行接口接入插件；sessionId 仍是唯一业务入参。运行编号和预留助手 ID 由外层调度器绑定，context 模块不依赖叙事用例或 EventHub。run 绑定的精确历史数据由宿主从一致视图读取。需要跨候选复用的外部读取可按本轮自行缓存；显式文件、网络和 KV 操作可能重复或已生效，宿主不承诺为这类外部副作用回滚。停止时终止等待并丢弃迟到的工作副本。未来 Agent 复用已经组装的上下文时不额外触发，实际重建上下文时遵循相同契约。

### 模型输出协议与流式分流

v1 选用现有分离器已经识别的 ASCII 字面量 `<sr_extensions>` 作为固定协议头。每个插件记录都写成 **固定头 + 插件开标签 + 内容 + 插件闭标签**，开标签紧跟固定头。每条记录重复固定头。固定头自身是分隔符，无需闭标签。模型先写完所有叙事正文，再写零或多条记录。例如：

```text
老板端来一碗面。<sr_extensions><actions>["尝一口","问价钱"]</actions>
<sr_extensions><wallet>{"coins":12}</wallet>
```

流式分离器只查找固定头，不运行插件正则。对每个 chunk，先释放确定属于正文的字符，仅暂存末尾仍可能组成协议头的最长前缀。例如收到 `老板端来一碗面。<sr_ex`，立即推送句子，暂存 `<sr_ex`；下一片是 `tensions>` 即永久进入隐藏尾部，若为 `ample>` 则释放已排除的普通文字。协议头前的空格和换行原样保留。沿用现有跨分片和 Unicode 代理对处理。新版要求完整、区分大小写的字面量，单独的闭标签、大小写变体或近似名称均不是新协议头。

从第一个完整头的第一个字符开始，到该助手输出结束，所有后续文本都只进入原文收集通道；插件标签闭合后亦不恢复正文推送。空插件列表、停用、未知标签、缺闭标签、正则不匹配或处理器异常都不会改变分界。输出结束时，尚不能排除的半个协议头沿用现行 finish 语义，作为隐藏残片，不进入可见快照。正常结束取供应商权威快照重新按同一规则切分；没有权威快照时使用累计原文。停止、失败或长度限制时沿用部分正文保存语义，不提交未完成的插件数据。字面协议头在正文、代码块和数据中均保留协议意义，要展示示例可写成 `&lt;sr_extensions&gt;`；JSON 字符串可把左尖括号编码为 `\u003c`。协议头识别不依赖换行。

### output.afterGenerate 的输入输出

一次正常成功的叙事生成在最终原文冻结后、保存前调用。原文仅为 assistant.content，排除 reasoning、工具参数、摘要模型和内部 Agent 轮次。裸模型的 length 终止按 output_limit_reached 处理。无正则时返回完整原文（含所有隐藏记录），注册者可以自行读取；返回值不改写公开正文。

有正则时注册 `match: { tag, body }`。宿主逐个完整头划分记录，当前记录止于下一个固定头或输出结尾。先按字面量匹配紧随其后的插件标签，再对该标签内的完整载荷运行 body 正则。有效匹配恒从固定头开始；SDK 把固定头和标签作为字面量拼接，插件无需自行拼接或转义正则源码。具体规则如下。

| 情形 | 给处理器的数据 |
| --- | --- |
| 省略 match | 调用一次，传入 `{ kind: "text", text }`，text 为完整权威原文 |
| 提供 match | 调用一次，传入 `{ kind: "matches", matches }`，按原文顺序枚举所有完整匹配。没有匹配时数组为空 |
| 命中一条 | Match.text 从固定头到插件闭标签（含两端）；start/end 为完整原文 UTF-16 半开偏移。captures/groups 来自 body 的编号/具名分组，未参与的组为 null |
| 两个监听器匹配同一标签 | 都从同一原文独立取数。处理顺序不影响分界、原文和匹配位置 |
| 记录损坏或混有散文 | 坏记录可记诊断，不能吞并下一条有独立固定头的记录。闭标签之后的自由文字仍隐藏；不交给该记录处理器 |
| 正则执行失败或处理器超时 | 丢弃该监听器未完成的结果并记诊断，其他监听器继续；UI 和存档正文仍以固定头分界 |

tag 取小写 ASCII 字母开头，后续可用小写字母、数字、点、下划线和连字符；三方包可用带 owner 前缀的标签避免重名。v1 外层标签采用精确的 `<tag>…</tag>`，不带属性；例如含属性的 VN XML 可放在插件自定的外层标签内。外层同名标签不嵌套，以第一个精确闭标签为界；载荷若需要字面闭标签或平台头，按自身协议转义。body 以完整载荷为输入，要求匹配覆盖整个载荷，接受 i、m、s、u，标志仅影响载荷。重复记录由宿主枚举，不要求插件加 g。在可中断的隔离执行器运行正则。直接注册任意全文 RegExp 的旧草案写法在注册时报错。

处理器可返回消息数据或状态提议。data 暂存键为本包、本节点和预留助手消息；同节点多个监听器的最后一份显式 data 生效，void 保留前值。按注册顺序收集 stateUpdates，由宿主逐行终裁。只有隐藏记录且有有效插件数据时，允许保存可按 ID 寻址的空正文助手条目。正常成功以有效原始输出判断，避免误把已分流的空正文视为供应商无输出。公开最终快照与落库正文使用同一分离结果。

**Agent。** 未来工具调用由节点另行声明工具名、说明和参数 schema，模型工具参数经函数调用进入本轮草稿；不算第三个生命周期 Hook。输出 Hook 的原文是整轮冻结的叙事正文，多次工具响应不会触发重复落库。一个业务插件在 Agent 模式可只注册工具数据入口（注册表按 mode 构建），保留所需的全文或协议块监听；同时使用时应明确单一数据生产者，例如协议块回调只返回 void，草稿由工具维护。用户可用同一预设在裸模型与 Agent 之间切换。第一版验收函数级适配，真实 Agent 执行器另行交付。

## 5. 行动建议执行示例

示例仅注册叙事节点 actions。api.messageData.get 默认绑定当前节点和会话，返回已提交的 JSON 或 null。插件自由选择历史深度，下面只取当前候选的最后一条助手历史；迁移发行版时，官方包应复现现行“捕获时最近两条、与候选取交集、缺数据不补选”的显示行为。为此桥另提供 api.messages.recentAssistantIds(limit)，在该 run 的原始快照上读取 ID。

```js
export default function register(sr) {
  sr.on("context.afterPresetRender", { node: "actions" }, async (ctx, run, api) => {
    const dialogue = ctx.nodes.find(node => node.id === "context")
    const last = dialogue?.messages.findLast(m => m.role === "assistant" && m.messageId)
    if (!last) return
    const saved = await api.messageData.get(last.messageId)
    if (Array.isArray(saved?.items)) {
      last.content += "\n\n上次可选行动：" + JSON.stringify(saved.items)
    }
  })

  sr.on("output.afterGenerate", {
    node: "actions",
    match: { tag: "actions", body: /([\s\S]*)/ }
  }, ({ matches }) => {
    const items = []
    for (const hit of matches) {
      const values = JSON.parse(hit.captures[0])
      if (Array.isArray(values)) items.push(...values.filter(x => typeof x === "string" && x.trim()))
    }
    return { data: { items } }
  })
}
```

1. **输入。** m1 用户「进店」，m2 助手「老板递来菜单」，m3 用户「今天有什么」，m4 助手「牛肉面，八文」。m4 上的 actions 数据是 `{"items":["点牛肉面","再看看"]}`。玩家发送 m5「来碗牛肉面」，本轮预留 m6。
2. **候选。** 假设预设顺序为 main、worldState、context、userInput、actions。宿主完成激活和渲染。Hook 读到 m4 的稳定 ID 和消息内容，取出建议，直接修改 m4.content。另一个插件这时可以把 worldState.messages 清空，也可以在 main 前插入自己的 system 消息。后续插件看到累计结果；m4 存档、实际余额、用户保存的预设继续来自各自的持久化记录。
3. **模型请求。** 组装后的角色顺序为 main(system)、worldState(system，如被清空则省略)、m1–m4、m5(user)、actions(system)。m4 的本轮副本含「上次可选行动」，actions 节点指导模型生成约定标签。发送前仍校验选用模型的角色顺序并计入整个候选预算。
4. **输出。** 完整原文为 `老板端来一碗面。<sr_extensions><actions>["尝一口","问价钱"]</actions>`。句子实时显示。宿主识别固定头后停止发正文；结束时 actions 回调收到一条匹配，text 包含固定头与完整标签，captures 为含 JSON 数组文本的单元素数组，groups 为 {}。无 match 的观察者仍收到完整原文。
5. **存储与 UI。** 宿主同一事务写入 m6 正文「老板端来一碗面。」、actions 的 `{"items":["尝一口","问价钱"]}`、计量和终态。提交并解锁后发布 `plugin.messageData.committed`，含 sessionId、runId、messageId、pluginId、nodeId。组件按事件的 m6 查询，不去猜“最新消息”；挂载或重连按当前展示 ID 补查。重新生成预留另一条助手 ID，旧回包不能覆盖新结果。

## 6. 运行时、存储和状态

**四条沙箱边界。** 安装时绑定包身份、owner 与版本摘要。第三方 server JS 在独立 runner 内的隔离 JS 引擎执行，通过 RPC 取得数据或调用桥；不直接 import 到 Server。Web 组件在隔离 iframe 使用同一身份的受限桥。桌面、Linux、Android 按各自宿主验证进程/Service 和网络约束。进程隔离要配合文件、套接字和环境隔离才能构成边界。

| 边界 | 宿主实施方式 |
| --- | --- |
| 凭证不过桥 | 模型服务和受信宿主持有密钥、凭据引用、管理令牌和 DB 句柄。插件只获得业务数据；转发请求时不返回宿主注入的鉴权头。此保证针对平台持有的秘密，用户自行写进 prompt 的文本属于上下文 |
| 文件限自有空间 | api.files 在插件专属可写根解析相对路径，包资源只读；用实际文件句柄限制逃逸、链接和竞态。iframe 用资源桥读取。各包文件相互隔离，升级复用该插件工作目录 |
| KV 按 owner 隔离 | api.kv.get/set/delete 的 owner 由已安装身份绑定，不接受调用者指定 owner。同一经验证 owner 的包共享此 KV，可按包名分键；不同 owner 互不可读写。同名自报 owner 不能取得已有身份。消息数据独立按会话、消息、插件和节点定位 |
| 网络出口受控 | api.net.fetch 经宿主代理，按工作区配置的目的地、协议、超时和大小控制；重定向重新检查目标，覆盖 DNS 解析与实际连接；默认排除回环、私网与宿主管理面。组件文档与资源加载执行相应出口策略，不能绕过代理直连 |

Bridge 提供 run 内只读的 api.messageData.get(messageId)、api.messages.recentAssistantIds(limit)、自有文件、owner KV 和网络代理。组件的数据查询由宿主通道绑定当前会话与插件，可指定同包节点；独立组件包使用显式绑定的公开导出。工作区安装记录验证 owner 身份，同 owner 扩展共享 KV 的语义在安装页可见。消息数据保存带 schemaVersion 的节点记录；删消息或会话级联，再生把新数据关联新助手 ID，卸载保留存档。KV/文件是通用持久数据，与 run 同生共灭的数据应通过 OutputDraft 提交。网络通知一旦发出，事务不能撤销。

**状态更新插件。** 插件自由决定 prompt、匹配规则和解码逻辑，通过 stateUpdates 提交提议。宿主继续拥有状态域、当前运行允许的 message 根、已有路径、值类型、逐行接受/拒绝、继承和最终事务。允许修改提示词不会改变已声明的存储类型或状态归属。该提议通道复用同一套领域校验，无需识别“官方插件 ID”才能调用。多个提议按稳定顺序在同一暂存状态上应用，宿主记录逐行结果，仅在提交后发布实际变化。关掉叙事状态更新插件仍可开局初始化和读取世界状态。

**提交顺序。** 冻结输出 → 隔离匹配/插件回调 → 准备正文和各节点草稿 → 复核 run、tip、预留 assistant ID、写许可和取消状态 → 单次同步 SQLite 事务 → 释放锁 → SSE。事务内没有插件 RPC。新存档以消息归属保存插件输出，已有 runs.capabilities_json 可通过只读映射回放；不得同时维护两份权威数据。stdout、诊断和 SSE 避免意外记录整个 prompt、模型原文或实际凭证。

## 7. 迁移、发布与目录

- v4 预设在升级或导入时转换为新版本。原 stateUpdate、actionSuggestions、characterSprite、vn 的已知 postprocess 节点映射到对应官方插件，保留作者的 prompt、role、位置、启停和空文本。按 kind 和 ID 联合识别，保留同名 custom。预设管理仅展示新插件节点。旧存档仍可读；新运行只走通用 Hook。
- 状态、行动建议、立绘、VN 的解析和提示归各自官方包。完整标签、空结果、部分有效数据、坏标签和 VN 原 XML 用固定样本对照。新版提示词必须让模型在每个插件标签前写固定头。迁移保留用户原文并为已迁移节点附加新协议说明；旧官方标签可作为插件的内层格式，含属性或嵌套标签的复杂内容放进独立外层。历史消息直接读取已存正文及结果。新运行里没有固定头的旧标签当普通文本显示；若已出现固定头，即使对应插件停用，整个尾部仍隐藏。原有公开 SDK 和历史事件按需由提交收据适配。组件包沿用既有导出、世界引用和预览边界。
- 切换时删除硬编码的 postprocess 节点分支、四项业务标签列表、后处理调度器和重复历史附文。保留流式分离器和最终快照重分离，改为只识别平台固定头。数据库旧结构的只读解码及预设的一次性转换单独放在迁移边界。先在临时数据根验证升级、停用、卸载、重开和回退。完整落地拆为八个任务，详见[实施清单](SR全局可编程插件系统实施任务.md)。

以下是实施时的计划范围，本次交付仅为设计文档。

```text
SillyRealms/
├── packages/sr-plugin-sdk/                         [新增] 清单、可写上下文、输出匹配与桥契约
├── packages/{sr-sdk,sr-ui-compiler}/               [修改] 插件预设类型、组件导出和读取接口
├── data/initial/{manifest.json,plugins/}           [修改/新增] 五个官方发行包及默认配置
├── apps/server/src/
│   ├── infrastructure/{plugin-runtime,database}/   [新增/修改] 沙箱、正则执行、KV 和消息数据迁移
│   ├── modules/{presets,plugins,sessions,state}/   [修改/新增] 节点、身份、存储和领域结算
│   ├── usecases/context/                           [修改] 捕获、候选工作副本、组装与诊断
│   ├── usecases/narrative/                         [修改] 正文流、输出冻结、停止与一次结算
│   ├── usecases/narrative/postprocess/stream-splitter.ts [修改] 保留分离器，统一固定头
│   ├── usecases/narrative/postprocess/ 其余业务处理器   [删除] 官方包替代原生解析后移除
│   └── routes/                                     [修改] 安装管理、消息数据和插件事件
├── apps/web/                                       [修改] 预设管理、运行进度、插件 iframe 与组件桥
├── apps/{desktop,android}/、scripts/、deploy/       [修改] 各端打包、安装和出口隔离
└── docs/{runtime,sdk,reference}/、AGENTS.md         [修改] 实施验收后记录正式协议与迁移说明
```
