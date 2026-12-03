# SR 全局可编程插件系统技术方案

设计稿，尚未实施。配套[实施任务与验收](SR全局可编程插件系统实施任务.md)。首期接入叙事发送和重新生成，覆盖现有四项官方叙事功能及官方组件包。

## 1. 插件作者面对的接口

| 入口 | 作者可以做什么 | 宿主保证什么 |
| --- | --- | --- |
| 预设节点 | 声明适用的预设类型、初始位置、角色和默认 prompt | 编辑器展示、编辑、移动和启停节点，保存作者配置 |
| `context.afterRender` | 直接修改当前候选的全部 prompt 和消息，增删、替换、移动任意节点或消息 | 依序传递修改，按修改后的内容计入预算，原会话和已保存预设保持各自的存储语义 |
| `run.afterGenerate` | 注册时省略正则可接收全部输出；提供正则可接收匹配、捕获组和位置 | 正文流到首个保留前缀 `<sr_ext_` 为止。生成结束后，宿主按权威原文确认结果；流中闭合的块可立即交给插件解码 |
| 消息数据与事件 | 按消息 ID 读本插件的数据，组件在提交后刷新 | 助手消息、消息附属数据、有效状态和 run 结算保持一致 |

平台保留扁平标签前缀 `sr_ext_`，插件定义自己的协议标签和内容格式。公开 SDK 无需独立的 capability 对象或专用历史附文操作。插件可以更改 system prompt、删掉别的节点、加入任意格式的文本。沙箱负责凭据、文件、KV 和网络的边界；接受插件的用户决定其对叙事的影响。调度、模型协议形状、资源回收和数据库一致性是宿主的实现责任。

## 2. 插件生命周期与管理状态

插件的长期身份是经宿主验证的 `owner/name`。一次安装可以有多个不可变版本，同一工作区每个身份只选择一个版本。包版本、管理者期望的启停状态、进程内的注册状态分别记录。这样能区分“主动停用”“希望启用但载入失败”和“一次业务 Hook 出错”。

| 操作 | 宿主动作 | 对运行和数据的影响 |
| --- | --- | --- |
| 发现、校验 | 安装包解入 staging，验证身份、清单、兼容范围、规范路径和内容摘要。展示静态 metadata，不运行入口 | 未校验或孤立目录不能参与注册；失败移除暂存内容 |
| 安装 | 先原子移动到不可变版本目录，再用事务登记版本和安装选择；首次安装默认 disabled。相同身份、版本和摘要可幂等重试；同版本不同内容拒绝覆盖 | 磁盘移动成功但事务失败时留下的孤立包不执行，下次恢复时清理 |
| 启用、注册 | 保存 enabled 意图。在候选注册表中执行同步 register，按支持的 mode 建可调用描述；所有声明通过后原子发布该插件的一整代注册。纯组件包可有空 Hook 列表 | 生效视图为 active。注册抛错、描述无效、入口损坏或平台不支持时为 failed，保留稳定错误码，可显式重试 |
| 运行 | 各 run 固定插件版本、注册代次、范围、顺序与执行身份，按第 4 节分发。组件挂载时创建受限桥，卸载时撤销端口 | 单次 Hook 失败局部降级。空闲插件仍是 active，不存在“当前未回调所以停用”的状态 |
| 停用、撤权 | 停止新分发，增加执行代次，撤销相关调用令牌和组件桥，回收 runner。提交前再次检查代次 | 丢弃该插件未提交的消息数据与状态提议。已发到模型的请求或已完成的外部操作无法撤回；其余插件和正文继续正常结算 |
| 升级、回退 | 校验候选包并试注册，成功后一次切换选定版本和注册表。失败保留上一可用版本及其服务，管理操作返回候选版本错误 | 新 run 用新版本；旧 run 持有的旧注册代次可排空，停用/撤权则立即使它失效。回退复用相同切换流程。替换代码不重写历史数据 |
| 卸载、重新安装 | 先按停用语义撤销，再移除安装选择及版本索引，提交后回收包目录。纯文件回收失败可重试 | 默认保留消息历史、插件自有文件及 owner KV。相同已验证身份重装可读。清除自有文件和 owner KV 是分别列明范围的管理操作；卸载同 owner 的一个包不能清掉共用 KV |
| 宿主关闭与恢复 | 停止准入、取消在途、撤桥并回收进程。启动时对账索引与版本目录，按持久化意图重建注册表 | 暂存调用、预解码缓存和旧令牌随进程消失，沿用宿主的 interrupted run 恢复；不重放插件回调。文件缺失时标记 failed，修复并重试即可启用 |

管理详情返回 `pluginId、selectedVersion、installedVersions、manifest、source、desiredEnabled、scope、order、generation、runtimeStatus、lastError、registrations`。runtimeStatus 为 disabled、loading、active、failed 或 stopping；loading/stopping 为短暂状态，安装校验中的进度归安装操作。lastError 包含阶段、错误码、时间、涉及的版本，不记录 prompt 或凭据。进程重启后按磁盘记录重建状态，不能把上次的 active 当作本次注册成功。作用范围首版取整个工作区或列明的世界/会话；范围变窄对被移除范围按撤权处理，排序调整只影响新 run。以上转换是宿主管理动作，首版公开回调仍只有两个叙事 Hook。

## 3. 包、预设节点和执行顺序

安装目录为 `data/plugins/<owner>/<name>/<version>/`，含 plugin.json、可选 main.js、components/、locales/ 和 assets/。包目录按安装版本只读，可写文件另放在应用数据根内。纯组件包可省略 main.js。示例清单如下。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "name": "行动建议",
  "description": "提取模型给出的行动建议并按消息展示。",
  "messageDataVersion": 1,
  "main": "main.js",
  "contributes": {
    "presetNodes": [{
      "id": "actions",
      "presetType": "narrative",
      "placement": { "after": "userInput" },
      "role": "system",
      "prompt": "先写完整正文，再追加 <sr_ext_actions>行动建议字符串 JSON 数组</sr_ext_actions>。"
    }]
  }
}
```

### 元数据与注册信息的归属

| 来源 | 字段与规则 | 消费方 |
| --- | --- | --- |
| 包清单，必填 | specVersion 为平台协议主版本，id 为规范化 owner/name，version 为精确 SemVer，name 为展示名称 | 安装器核对路径与身份，管理页直接展示。可执行入口 main 和声明式 contributes 至少有一项 |
| 包清单，可选 | description、author（展示用）、homepage、license、icon（包内路径）、minHostVersion、messageDataVersion（正整数，缺省 1）、locales 与 contributes 的节点、组件导出 | 安装时静态校验，保留一份规范化清单；author 文本不授予 owner 身份。数据版本与代码版本独立 |
| 宿主安装记录 | 已验证 owner 绑定、来源、内容摘要、安装时间、选定版本、启停意图、范围、顺序及最近管理错误 | 管理者可在插件详情区分包作者声明与本地配置，同一包在不同工作区可以有不同配置 |
| 运行时注册表 | 每个描述含 pluginId、version、generation、mode、hookName、registrationIndex；块监听另有 tag、正则 source/flags、hasDecode。处理函数只存在隔离执行实例内 | 标签索引和调度器使用。管理接口仅列描述；数据库不保存函数、闭包或序列化后的执行上下文 |

`register(sr, {mode})` 仅在注册窗口同步收集声明。此时不能访问会话数据，异步返回或窗口关闭后继续调用 sr.on 判为注册错误。一个插件同名标签可有多个监听器，registrationIndex 以本次注册次序区分。在隔离实例重建时，从同一不可变包重新装载函数并与已发布描述核对；注册不一致则拒绝派发。新一代通过校验前旧表继续服务，防止只注册了半个包就被调用。

### 分发包、安装目录与数据根

```text
仓库（发行来源）
data/initial/
├── manifest.json                            官方包及版本资源索引
└── plugins/<owner>/<name>/<version>/        发布源，使用与安装包相同的目录格式

工作区 <dataRoot>/
├── database.sqlite                          安装目录索引、启停设置、KV 与消息数据
├── plugins/
│   ├── .staging/<installId>/                安装临时目录，同文件系统内原子迁移
│   └── <owner>/<name>/<version>/            校验后只读
│       ├── plugin.json                      身份、metadata 和静态贡献
│       ├── main.js                          可选，注册 Hook
│       ├── components/                      可选，声明的组件入口
│       ├── locales/                         可选，翻译资源
│       └── assets/                          可选，图标与静态资源
└── plugin-data/<owner>/<name>/files/        单插件私有可写目录，跨版本保留
```

安装目录以索引为准，路径只能由规范化身份推导。静态资源从不可变包读取，api.files 只在该插件 files 根内解析。owner KV 存在数据库；同 owner 共享 KV 不赋予跨包文件权限。备份覆盖数据库、所选版本包和自有文件；恢复后的可执行包须重新核对本地身份与摘要。

安装将节点列入相应类型预设的可添加项，预设管理展示来源、实际位置和启用状态；发行默认预设直接包含相应官方节点。作者添加时按 before/after 锚点定位，一次同锚点按完整节点 ID 排序；随后以保存的 nodes 顺序为准。锚点缺失时编辑器提示选择位置。正式预设记录含 `kind: "plugin"`、完整 id、name、enabled、role、prompt。更新包保留作者编辑；缺包保留记录并显示缺失。同一预设中完整节点 ID 唯一。首版服务端 Hook 的适用入口为叙事发送及重新生成；reply_assist 的草稿生命周期单独定义。

**Hook 归插件所有。** 工作区启用、在当前会话适用的包通过 main.js 的默认导出 `register(sr, { mode })` 注册，mode 为 model 或 agent。可在含必填元数据的清单中只声明 main，省略 contributes；也可以只提供节点或 UI。预设开关只控制该节点的 prompt；禁用插件才停止其 Hook。插件若想与某个提示词联动，可在上下文中自行检查该节点。输出标签路由在运行开始时固定，模型即使自行生成已注册标签，启用的插件仍能收到。

本轮冻结有效插件清单、版本、注册及顺序。上下文修改按管理端保存的插件顺序执行，未指定次序的包按完整插件 ID 排序，同包按注册顺序。预设排序只影响模型消息顺序。流中解码允许并发，最终草稿按插件顺序、监听器注册顺序、原文记录顺序归并。停用后不再受理新调用；取消或撤销中的旧调用不允许提交迟到结果。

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
type Hit = Match & { payload: string; decoded?: Json }
type Output = { kind: "text"; text: string } | { kind: "matches"; matches: Hit[] }
type OutputDraft = { data?: Json; stateUpdates?: { path: string; value: Json; reason?: string }[] }
type Awaitable<T> = T | Promise<T>
type Subscription = {
  tag: string                        // 完整标签名，例如 sr_ext_actions
  body?: RegExp                      // 省略则直接交付载荷
  decode?: (hit: Match & { payload: string }) => Awaitable<Json>
}

interface Plugin {
  on(name: "context.afterRender",
     handler: (ctx: Candidate, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void>): void
  on(name: "run.afterGenerate", options: { match?: Subscription },
     handler: (output: Output, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void | OutputDraft>): void
}
```

以下是一个四条消息候选的**完整 ctx**。示例预设没有插件节点；照样可以触发启用插件的 Hook。这里选用一份精简预设，worldInfo 是作者模板已渲染好的字符串。

```json
{
  "nodes": [
    { "id": "main", "kind": "system", "messages": [{ "role": "system", "content": "你是小饭馆的叙事者。" }] },
    { "id": "characterInfo", "kind": "system", "messages": [{ "role": "system", "content": "- name: 店主\n  prompt: 忙时也肯招呼客人。" }] },
    { "id": "worldInfo", "kind": "system", "messages": [{ "role": "system", "content": "[\"本店规矩：先点面，再付钱。\"]" }] },
    { "id": "worldState", "kind": "system", "messages": [{ "role": "system", "content": "这些是当前状态：铜钱 20。" }] },
    { "id": "context", "kind": "context", "messages": [
      { "role": "assistant", "content": "店主从柜台后抬起头。", "messageId": "m1" },
      { "role": "user", "content": "今天有什么好吃的？", "messageId": "m2" },
      { "role": "assistant", "content": "牛肉面八文一碗。", "messageId": "m3" }
    ] },
    { "id": "userInput", "kind": "system", "messages": [{ "role": "user", "content": "来一碗牛肉面。", "messageId": "m4" }] }
  ]
}
```

kind 标识预设节点类型，role 标识该条消息发给模型的身份。userInput 可以是系统定义的节点并产生 user 消息。context 占据预设里的真实位置；有采纳摘要时在其 messages 首位放 system 摘要，随后才是历史消息。末尾输入只出现在 userInput，避免重复。

**上下文 Hook。** ctx.nodes 是按模型顺序排列的所有参与节点。保留已渲染为空的节点（messages 为空），展开后的 context 分组内依次为摘要、历史条目；历史条目携带原 messageId，本轮输入的渲染消息也可携带 m5 等来源 ID。原始输入摘要在 run.input，唯一决定发给模型内容的是 ctx.nodes。插件可用普通 JS 原地修改任意字段或数组，清空、添加、删除、移动整组或某条消息，包括 context 和 system。旧预设文件仍按配置规则保存唯一 context 标记，运行时工作副本可删除该组。新增消息可省略 messageId；来源 ID 仅作引用，不能作为改写数据库条目的命令。

每个处理器从前一个成功处理器的工作副本开始，返回 void 后宿主采纳修改。异常、超时或数据无法序列化时丢弃该次修改并继续。最终按节点和消息顺序扁平化，移除空正文，按适配器检查可发送的角色和顺序，再估算预算。非法最终请求或无法满足输入预算，沿用准备失败路径，不悄悄恢复旧 prompt。节点 ID 用于诊断，新增组需有唯一 ID。激活收据仍表示材料筛选的结果；诊断的最终消息下标须按编辑后的输出重新计算。

每次候选评估从干净源数据开始，预算候选及真实摘要候选都可能触发回调；不能假设每个 run 只调用一次。摘要模型本身不派发这两个叙事 Hook。run 绑定的精确历史数据由宿主从一致视图读取。需要跨候选复用的外部读取可按本轮自行缓存；显式文件、网络和 KV 操作可能重复或已生效，宿主不承诺为这类外部副作用回滚。停止时终止等待并丢弃迟到的工作副本。未来 Agent 复用已经组装的上下文时不额外触发，实际重建上下文时遵循相同契约。

### 宿主怎样判定一次调用已经完成

每次派发有唯一 invocationId，绑定执行身份（含重新生成时更换的 assistantMessageId）、插件版本/代次、监听器序号，以及候选或块的标识。宿主记录排队、执行和截止时间，用同一个待完成槽接收响应。调用可能进入 accepted、failed、timedOut 或 cancelled，先到达且合法的终态只能占用该槽一次。

| 时点 | 宿主判断与后续动作 |
| --- | --- |
| 同步返回或 Promise fulfilled | 处理器返回及此次工作副本序列化完毕后，复查执行身份、代次、取消、截止时间与结果类型。验证通过才记 accepted。插件须 await 会影响结果的工作；调用结束即关闭本次桥，脱离返回 Promise 的任务不延长生命周期 |
| context.afterRender 返回 void | 对返回的候选副本验证节点结构和大小，成功后替换本候选工作副本，下一监听器从这里继续。throw、reject、无效响应或超时则沿用进入该监听器前的副本 |
| decode 完成 | 接受可序列化 JSON，只写本次执行的暂存缓存。最终快照匹配时复用；取消、内容修正或过期时丢弃。该阶段不产生提交事件 |
| run.afterGenerate 返回 void 或草稿 | void 表示处理完成且无新增草稿；有效 OutputDraft 进入本轮暂存。坏返回仅丢弃该次草稿。生成结束后每个有效监听器至多派发一次，宿主收到全部完成或达到各自期限后按确定顺序归并；异常或超时不自动重试有副作用的业务函数 |
| 停止、超时、runner 退出、重复回包 | 主动结清待完成槽，撤销桥；挂起超时覆盖排队和执行。重复响应、旧执行或代次的响应不再采纳。其余插件继续；整轮被取消时跳过后续插件并丢弃整轮草稿 |
| 提交完成 | 宿主再次复查身份与有效代次，写正文、插件记录、有效状态和 run 结果。事务回滚时不发布插件提交事件；成功且解锁后才通知。回调返回成功只表示宿主接受计算结果。主动调用 KV、文件或网络时已完成的副作用按相应接口语义处理 |

完成槽及指标保留在运行时；v1 不逐条落库 Hook 输入输出。管理诊断可定位包版本、阶段、耗时和错误码。运行遭遇进程崩溃时不承诺对外部网络或文件操作做到恰好一次。

### 扁平输出协议与流式分流

```text
老板端来一碗面。<sr_ext_actions>["尝一口","问价钱"]</sr_ext_actions>
<sr_ext_state_update>{"path":"coins","value":12}</sr_ext_state_update>
```

保留前缀为区分大小写的 ASCII 字面量 `<sr_ext_`。读到最后一个下划线即停止推送 **assistant.content**，无需等待名称、右尖括号、闭标签或插件确认。分界前的空白保留，运行进度和终态事件照常。首个前缀之后的所有文字都隐藏，包含未注册标签和闭标签后的散文。停用全部插件也使用同一分界。单独闭标签 `</sr_ext_…>` 不触发首次分界。结束时隐藏仍有可能组成前缀的末尾残片；如需在正文中展示保留串，写成 `&lt;sr_ext_`。JSON 字符串需要字面保留串时可转义尖括号。

线格式采用 `<sr_ext_NAME>载荷</sr_ext_NAME>`。NAME 为小写 ASCII 字母开头，后续允许小写字母、数字与下划线，建议第三方加发布者前缀。官方使用 sr_ext_actions、sr_ext_state_update、sr_ext_character_sprite、sr_ext_vn。为迁移带属性 VN，开标签可带与既有 VN 一致的引号属性；扫描器识别引号外的右尖括号，完整原文保留引号、属性、空白。业务语法由插件校验。记录内部允许普通 XML 子元素，扁平保留标签不可嵌套；载荷中的字面保留开头须转义。未闭合记录遇到下一保留开头时判坏并从新开头恢复，禁止用别的标签闭合。标签内容损坏不影响已发布正文。

| 增量抵达的时刻 | 宿主动作 |
| --- | --- |
| 收到普通正文或半个前缀 | 立即发出已确定的正文，只保留可能匹配前缀的最短必要后缀及拆开的 Unicode 代理对。下一片失配即释放普通文字 |
| 收到 `<sr_ext_` | 永久切入隐藏模式，继续消费模型流，不向 UI 发送尾部 |
| 读出完整开标签 | 用准确标签名查冻结的 `Map<tag, listeners[]>`。同名多个订阅者均收到；相似名称不会串投 |
| 对应闭标签抵达 | 将完整记录与原文位置投递有界工作队列。隔离执行器只对订阅该标签的载荷异步跑 body 正则和可选 decode，立即可把匹配交给插件的纯计算代码。读模型流不等待该任务 |
| 权威结果到达 | 从最终 assistant.content 复核可见分界、记录与顺序。相同结果复用，变化的记录重算、消失的丢弃。按最终顺序交付 run.afterGenerate 和草稿 |
| 中断、失败或再生替换 | 取消排队工作，按执行身份屏蔽迟到结果，沿用部分可见正文保存；无成功终态回调和插件草稿提交 |

**热路径。** 只扫描新增字符并保留跨 chunk 的前缀、名称、属性引号、闭标签与偏移状态。避免拼接整段历史再从头搜索。正常完成一遍增量扫描，标签名一次查表，每个闭合记录只投递给命中订阅者；正则成本取决于具体表达式，单独限时。模型调用保留一份原文，队列以执行 ID 和 UTF-16 半开区间引用记录。队列满时放弃该记录的提前执行，在最终核对时补跑；限制缓存及并发，不丢最终有效记录。应测「闭标签到开始解码」的延迟和整轮开销，再决定是否需要更复杂的匹配结构。

### run.afterGenerate 的交付与结算

`decode` 和 `run.afterGenerate` 有不同的调用保证。decode 是该订阅可选的**单块预解码函数**，块一闭合即可在插件隔离环境执行，无需等待模型结束；仅接收完整块与捕获组，无文件、KV 写入、网络、状态或事件桥。可能因最终快照修正而重算。成功生成后，每个注册的 run.afterGenerate 处理器调用一次，得到最终全文或最终匹配集合，可使用正常插件桥。这样可以尽早执行插件逻辑，同时避免同一笔扣款或外部通知因预解码重放两次。提前执行有外部副作用的半轮通知不属于这两个接口。

| 注册方式或边界 | 插件得到的结果 |
| --- | --- |
| `{}` | 一次 `{kind:"text", text}`，包含公开正文和全部隐藏尾部，只取最终助手文本 |
| `{match:{tag:"sr_ext_actions"}}` | 无 body 时直接按完整标签路由，返回每块的 text、payload、start/end、空 captures/groups。适合 JSON、JSONL、XML，无需为取出整块再跑正则 |
| 追加 body、decode | body 对完整载荷匹配，接受 i、m、s、u；编号和具名捕获保持原次序，未参与分组为 null。decode 的 JSON 返回值进入该 Hit.decoded。Match.text 包含原始开闭标签，位置为完整助手原文 UTF-16 半开区间 |
| 多次命中、无命中或单块失败 | 成功块按最终原文顺序放入 matches，空数组仍触发终态回调。坏包络、正则超时或解码异常按块记录诊断，不妨碍其他块与订阅者 |
| 权威快照修正、任务迟到 | 缓存仅限本次执行及同一订阅，对比完整记录文本、位置及重复出现的次序；失配的旧计算不能进入最终结果。正常结束可等待最终所需工作至调用期限 |
| stop、供应商错误、length 中止 | 可保存已确认的部分正文，仅成功终态调用 run.afterGenerate。正文被完全隐藏但有合法插件数据时仍保存可寻址的助手条目 |

全文排除 reasoning、工具参数、摘要模型与 Agent 内部请求。终态处理器可返回 data 和 stateUpdates。消息数据键为 **(sessionId, assistantMessageId, pluginId)**，插件用自己的 JSON 对象组织多个业务字段。同一插件多次显式返回 data 按注册顺序覆盖，void 保留前值；同一记录重算不会产生额外提交。stateUpdates 保持处理器和行顺序，由宿主在正式事务内裁决。最终可见快照和落库正文使用同一份权威分流结果。

**Agent。** 未来工具调用由插件另行声明工具名、说明和参数 schema，模型工具参数经函数调用进入本轮草稿；不算第三个生命周期 Hook。输出 Hook 的原文是整轮冻结的叙事正文，多次工具响应不会触发重复落库。一个业务插件在 Agent 模式可只注册工具数据入口（注册表按 mode 构建），保留所需的全文或协议块监听；同时使用时应明确单一数据生产者，例如协议块回调只返回 void，草稿由工具维护。用户可用同一预设在裸模型与 Agent 之间切换。第一版验收函数级适配，真实 Agent 执行器另行交付。

## 5. 行动建议执行示例

此插件既可用自己的预设节点提示模型，也可从用户自定义 prompt 或其他插件引导的输出中接收标签。两个注册均无需 node 参数。示例取当前候选的最后一条助手历史；发行版可用 api.messages.recentAssistantIds(limit) 与候选取交集，复现现行最近两条、不向前补选的历史旁注语义。

```js
export default function register(sr) {
  sr.on("context.afterRender", async (ctx, run, api) => {
    const dialogue = ctx.nodes.find(node => node.id === "context")
    const last = dialogue?.messages.findLast(m => m.role === "assistant" && m.messageId)
    if (!last) return
    const saved = await api.messageData.get(last.messageId)
    if (Array.isArray(saved?.items)) last.content += "\n\n上次可选行动：" + JSON.stringify(saved.items)
  })

  sr.on("run.afterGenerate", { match: {
    tag: "sr_ext_actions",
    decode({ payload }) {
      const items = JSON.parse(payload)
      if (!Array.isArray(items)) throw new Error("EXPECTED_ARRAY")
      return items.filter(x => typeof x === "string" && x.trim())
    }
  } }, ({ matches }) => ({
    data: { items: matches.flatMap(hit => hit.decoded) }
  }))
}
```

以第 4 节完整 ctx 为例。插件从 context 组找到 m3，按 m3 查到「点牛肉面、再看看」，只修改其本轮副本。m4 是本次用户输入，m5 是本轮预留助手 ID。模型流回「老板端来一碗面。」时用户立即看到正文；读到 `<sr_ext_` 时停止推正文；读完 `</sr_ext_actions>` 即可以解析 JSON。这时状态更新块还可能在生成。最终快照若修订建议，只取修订后的值。成功结算把 m5 正文、插件数据和有效状态一次提交。解锁后发布 `plugin.messageData.committed`，含 sessionId、runId、messageId、pluginId。组件按确切 m5 查询；重连或再生核对当前显示 ID。

## 6. 运行时、存储和状态

**四条沙箱边界。** 安装时绑定包身份、owner 与版本摘要。第三方 server JS 在独立 runner 内的隔离 JS 引擎执行，通过 RPC 取得数据或调用桥；不直接 import 到 Server。Web 组件在隔离 iframe 使用同一身份的受限桥。桌面、Linux、Android 按各自宿主验证进程/Service 和网络约束。进程隔离要配合文件、套接字和环境隔离才能构成边界。

| 边界 | 宿主实施方式 |
| --- | --- |
| 凭证不过桥 | 模型服务和受信宿主持有密钥、凭据引用、管理令牌和 DB 句柄。插件只获得业务数据；转发请求时不返回宿主注入的鉴权头。此保证针对平台持有的秘密，用户自行写进 prompt 的文本属于上下文 |
| 文件限自有空间 | api.files 在插件专属可写根解析相对路径，包资源只读；用实际文件句柄限制逃逸、链接和竞态。iframe 用资源桥读取。各包文件相互隔离，升级复用该插件工作目录 |
| KV 按 owner 隔离 | api.kv.get/set/delete 的 owner 由已安装身份绑定，不接受调用者指定 owner。同一经验证 owner 的包共享此 KV，可按包名分键；不同 owner 互不可读写。同名自报 owner 不能取得已有身份。消息数据独立按会话、消息和插件定位 |
| 网络出口受控 | api.net.fetch 经宿主代理，按工作区配置的目的地、协议、超时和大小控制；重定向重新检查目标，覆盖 DNS 解析与实际连接；默认排除回环、私网与宿主管理面。组件文档与资源加载执行相应出口策略，不能绕过代理直连 |

Bridge 提供 run 内只读的 api.messageData.get(messageId)、api.messages.recentAssistantIds(limit)、自有文件、owner KV 和网络代理。组件的数据查询由宿主通道绑定当前会话与插件，直接读取该插件的消息记录；独立组件包使用显式绑定的公开导出。工作区安装记录验证 owner 身份，同 owner 扩展共享 KV 的语义在安装页可见。消息数据按清单的 messageDataVersion 保存版本化插件记录；删消息或会话级联，再生把新数据关联新助手 ID，卸载保留存档。KV/文件是通用持久数据，与 run 同生共灭的数据应通过 OutputDraft 提交。网络通知一旦发出，事务不能撤销。

### SQLite 专用表与数据保留

建议由宿主在同一个工作区 SQLite 中维护**五张共用的插件专表**。其中两张存业务数据，三张存身份、版本与安装选择。所有插件通过桥读写，首版不开放 SQL、建表或每插件自建数据库。这样消息数据可以和助手条目同事务提交，卸载和重装也有一致的处理方式。现有 entries.ext_data 与 runs.capabilities_json 继续承担原有兼容职责。以下 DDL 是方案草案，可应用到内存库验证；落地需纳入项目的精确 schema 校验与版本升级流程。

```sql
CREATE TABLE plugin_owners (
  owner_id TEXT PRIMARY KEY NOT NULL,
  authority_ref TEXT NOT NULL,
  bound_at INTEGER NOT NULL
);

CREATE TABLE plugin_versions (
  plugin_id TEXT NOT NULL,
  version TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES plugin_owners(owner_id),
  content_digest TEXT NOT NULL,
  source TEXT NOT NULL,
  manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json) AND json_type(manifest_json) = 'object'),
  installed_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, version),
  CHECK (instr(plugin_id, '/') > 1 AND substr(plugin_id, 1, instr(plugin_id, '/') - 1) = owner_id)
);

CREATE TABLE plugin_installations (
  plugin_id TEXT PRIMARY KEY NOT NULL,
  selected_version TEXT NOT NULL,
  desired_enabled INTEGER NOT NULL CHECK (desired_enabled IN (0, 1)),
  scope_json TEXT NOT NULL CHECK (json_valid(scope_json) AND json_type(scope_json) = 'object'),
  sort_order INTEGER,
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation > 0),
  last_error_json TEXT CHECK (last_error_json IS NULL OR
    (json_valid(last_error_json) AND json_type(last_error_json) = 'object')),
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (plugin_id, selected_version) REFERENCES plugin_versions(plugin_id, version)
);

CREATE TABLE plugin_owner_kv (
  owner_id TEXT NOT NULL REFERENCES plugin_owners(owner_id),
  key TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, key)
);

CREATE TABLE plugin_message_data (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (entry_id, plugin_id)
);
```

- **身份与安装。** authority_ref 记录已验证的官方发行来源、公钥指纹或本机管理者明确绑定的身份引用。卸载保留 owner 绑定，防止同名新包接管已有 KV。source 记录来源种类，manifest_json 只存校验过的包元数据。版本表可留多版；安装选择的外键保证所选版本确实存在。`scope_json` 形状为 `{"kind":"workspace"}` 或 `{"kind":"selected","worldIds":[],"sessionIds":[]}`；后者取两组目标的并集，空集合不运行。管理变更按旧 generation 比较更新，并发操作返回冲突后重新读取。运行令牌另含每次装载的新实例身份，卸载重装或重启后代次数字相同也不会接收旧回包。
- **owner KV。** 适合跨消息设置和共享字典。键空间由桥绑定 owner，每次 get/set/delete 限定在该 owner。单键 set 为原子 upsert 并递增 revision，可选 expectedRevision 用于并发修改校验；删除后重建视为新键，跨删除周期比较需要额外业务键。普通 set 默认后写覆盖，KV 写入独立于消息结算。
- **消息附属数据。** 业务地址为会话、助手消息、插件；entries.id 在工作区内唯一，因此物理主键只需 entry_id + plugin_id。宿主结算检查条目类型、助手角色、所属 run/session 及预留 ID，再插入数据。读取必须关联 entries 并检查当前会话。消息删除、重新生成移除旧输出、删除会话都通过条目外键级联；刻意不与安装记录建立级联，卸载后仍能回放。记录携带写入时的代码版本与 messageDataVersion。组件需要区分“无记录”和“显式 JSON null”或处理旧格式时，可用 `messageData.getRecord(id)` 获取版本化记录或 null；快捷 get 仅读数据。没有返回 data 时不建行。新版本不认识历史 data_version 时显示版本不兼容，保留原始记录，不在读路径重写。首次迁移若保留旧官方键，读取优先采用新表中的行，缺行时才调用旧格式只读映射。
- **数据根与发布。** 备份覆盖注册表、KV、消息数据和相应文件。运行中的调用属于临时状态，不恢复执行。执行诊断采用现有日志机制。数据库版本在实施时以合并后的工作树为准；先用空库和受支持旧库验证精确结构、回滚与外键，再切换正式入口。

**状态更新插件。** 插件自由决定 prompt、匹配规则和解码逻辑，通过 stateUpdates 提交提议。宿主继续拥有状态域、本轮允许更新的状态根、已有路径、值类型、逐行接受/拒绝、继承和最终事务。允许修改提示词不会改变已声明的存储类型或状态归属。Hook 的投递与状态写入资格分别判断：即使能接收状态块，本轮未授权的根仍逐行拒写；空根集合不导致跳过该插件其他 Hook。该提议通道复用同一套领域校验，无需识别“官方插件 ID”才能调用。多个提议按稳定顺序在同一暂存状态上应用，宿主记录逐行结果，仅在提交后发布实际变化。关掉叙事状态更新插件仍可开局初始化和读取世界状态。

**提交顺序。** 流中异步预解码 → 冻结输出和核对匹配 → 终态插件回调 → 准备正文和各插件草稿 → 复核 run、tip、预留 assistant ID、写许可和取消状态 → 单次同步 SQLite 事务 → 释放锁 → SSE。事务内没有插件 RPC。新存档以消息归属保存插件输出，已有 runs.capabilities_json 可通过只读映射回放；不得同时维护两份权威数据。stdout、诊断和 SSE 避免意外记录整个 prompt、模型原文或实际凭证。

## 7. 迁移、发布与目录

- v4 预设在升级或导入时转换为新版本。原 stateUpdate、actionSuggestions、characterSprite、vn 的已知 postprocess 节点映射到对应官方插件，保留作者的 prompt、role、位置、启停和空文本。按 kind 和 ID 联合识别，保留同名 custom。预设管理仅展示新插件节点。旧存档仍可读；新运行只走通用 Hook。
- 状态、行动建议、立绘、VN 的解析和提示归各自官方包。完整标签、空结果、部分有效数据、坏标签和 VN 原 XML 用固定样本对照。官方内置提示词改用扁平标签；已有作者 prompt 优先只替换已知协议标签名，保留其他文本和节点设置，动态拼接无法静态判定时在迁移报告中列出。四项内容分别沿用 JSONL、行动数组、立绘 JSONL 和 VN XML；VN 插件复制开标签属性和子树，仅映射外层名称供旧播放器读取。历史已提交正文和旧结果不重跑。旧标签未带保留前缀时作为普通正文。关闭预设节点只移除提示；插件启用时仍可接收模型自发输出的注册标签。原有公开 SDK 和历史事件按需由提交收据适配。组件包沿用既有导出、世界引用和预览边界。
- 切换时删除硬编码的 postprocess 节点分支、四项业务标签列表、后处理调度器和重复历史附文。保留流式分离器和最终快照重分离，以保留前缀为公开正文分界，尾部按完整标签名调度。数据库旧结构的只读解码及预设的一次性转换单独放在迁移边界。先在临时数据根验证升级、停用、卸载、重开和回退。完整落地拆为十个任务，详见[实施清单](SR全局可编程插件系统实施任务.md)。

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
│   ├── usecases/narrative/postprocess/stream-splitter.ts [修改] 保留分离器，识别保留前缀与扁平标签
│   ├── usecases/narrative/postprocess/ 其余业务处理器   [删除] 官方包替代原生解析后移除
│   └── routes/                                     [修改] 安装管理、消息数据和插件事件
├── apps/web/                                       [修改] 预设管理、运行进度、插件 iframe 与组件桥
├── apps/{desktop,android}/、scripts/、deploy/       [修改] 各端打包、安装和出口隔离
└── docs/{runtime,sdk,reference}/、AGENTS.md         [修改] 实施验收后记录正式协议与迁移说明
```
