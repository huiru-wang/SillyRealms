# SR 全局可编程插件系统技术方案

设计稿，基线为当前工作树（SQLite v23、预设 v4、世界卡 0.4，含正在开发的 Android 分发）。[配套实施任务](SR全局可编程插件系统实施任务.md)

## 1. 架构判断

建议建设工作区级插件系统。先把原生叙事中的「准备结果」与「提交结果」分开，再用行动建议和一个独立示例插件跑通真实入口，最后迁移其余官方包并开放第三方安装。第一项工程改动应发生在叙事结算边界。仅添加目录扫描会让作者能注册代码，却无法安全地参与保存、停止和重新生成。

**拟议首版协议**只开放一个可选 hook `context.afterCapture`。插件通过 `kind: "plugin"` 节点提出业务要求，通过 `modelOutput` 或 `agentTool` 接收模型提交的数据。

“全局”指一次安装、统一发现和管理。具体某次调用能看什么，取决于启用范围、操作种类、用户授权和宿主实际提供的数据。首期叙事插件通过预设节点接入发送及重新生成，公开 hook 仅用于组装上下文里的助手消息。帮答、开局、手工编辑、导入世界各有自己的写入语义，不能因底层共用 Repository 而意外触发。以后增加入口需增加有名字的协议点和对应测试。

| 现状和证据 | 可复用的边界 | 实施前需要解决 |
| --- | --- | --- |
| [叙事准入](../apps/server/src/usecases/narrative/index.ts) 同步获锁、写用户消息、返回受理结果。[路由](../apps/server/src/routes/narrative.ts) 当前直接返回 submit 的值 | 保留会话锁、expectedTip、runId 与 assistantEntryId 的身份检查和 user-first | 固定本轮插件与预设版本；沿用现有准入、用户消息及 202 语义 |
| [执行与结算](../apps/server/src/usecases/narrative/execute.ts) 在 SQLite 同步事务里处理原始模型输出，再调用 settleRun。[启动与通知](../apps/server/src/usecases/narrative/start.ts) 持有凭据引用，结算后释放锁再通知 | 保留凭据属主、单次结算、部分输出和提交后事件顺序 | 插件计算移到事务外。数据库和状态服务留在宿主。等待插件时仍须支持 stop 与 shutdown |
| [上下文捕获](../apps/server/src/usecases/context/capture.ts) 在首次 await 前读配置、历史和当前 tip。[候选](../apps/server/src/usecases/context/candidate.ts) 会随预算重算 | 可按捕获的最近 assistant 条目准备历史旁注，沿用原预算、材料选择和摘要覆盖判定 | 引入窄的只读投影依赖，避免在每个候选重复 RPC、读库或触发副作用 |
| [输出处理](../apps/server/src/usecases/narrative/postprocess/processor.ts)、[流分离](../apps/server/src/usecases/narrative/postprocess/stream-splitter.ts)、[存储 schema](../apps/server/src/modules/sessions/output.ts)、[预设节点](../packages/sr-sdk/src/preset-nodes.ts) 各自列举能力 | 可复用现有解析语义、模型输出隔离、逐键历史降级和 typed SDK | 需要统一声明、流标签归属、宿主效果校验和第三方结果命名空间 |
| [组件目录](../apps/server/src/modules/components/service.ts) 同步官方六个导出。[编译器](../packages/sr-ui-compiler/src/stage-package.ts) 固定限定名。[舞台策略](../apps/web/entry-policy.ts) 允许 HTTPS 图片和媒体 | 保留已有官方导入、救援舞台、只读预览和详情缓存 | 同一 JS realm 内的包共享可见信息。第三方交互组件需要独立的渲染入口和数据契约 |
| [模板执行器](../apps/server/src/infrastructure/template-runtime/index.ts) 已有 QuickJS/WASM Worker、取消和容量控制。[分发打包](../scripts/bundle-runtime.mjs) 显式复制 worker、预置资源和官方组件 | 可复用锁定依赖、计时与预算经验、资源打包路径 | EJS 材料加载接口专用于模板。插件 runner 要拥有独立队列、协议和故障域。Android 的嵌入式 libnode 需单独验证 |

旧的[叙事能力基础层方案](叙事能力插件基础层方案.md)提出了逐键能力与提交语义，可继续采用。它把 Server 实现限定为编译期注册，且使用较早的数据库基线。本案把服务端外部代码、授权、跨端运行和卸载后的历史兼容纳入设计。当前 VN 成功值是 `success`，旧稿的 `captured` 限于迁移输入。

## 2. 运行位置与信任边界

| 方案 | 成本与故障范围 | 建议用途 |
| --- | --- | --- |
| 主进程直接 import JS | 调用快，脚本与 Server 共用进程能力、环境和事件循环。删除几个全局变量无法建立安全边界 | 只用于宿主自身代码和迁移期已有实现 |
| Worker + QuickJS/WASM | 可复用现有依赖，支持引擎中断和堆限额。Worker 与 Server 共享 OS 进程及其崩溃范围 | 迁移期随发行版校验过的官方包、性能对照基线 |
| 独立 runner + RPC + QuickJS/WASM | 多一次序列化和启动开销，挂死可整进程回收。单独 fork 同一用户的 Node 仍有文件和进程权限 | **第三方 Server JS 的目标后端**。受信 runner 把包源码当作 guest 文本执行，插件只获得白名单数据和操作 |
| 每包常驻容器或服务 | 进程数、常驻内存和部署门槛随包数上升，移动端不易复用 | 有独立部署需要时单独评估 |

Node 官方明确说明 `node:vm` 和 Node Permission Model 对恶意代码的限制。QuickJS 绑定提供独立 runtime、内存/栈限额和中断回调。选择「受约束的进程 + guest 引擎」是本方案的工程判断，跨端强度和延迟需实测。[Node VM](https://nodejs.org/api/vm.html#vm-executing-javascript) · [Node 权限模型](https://nodejs.org/api/permissions.html#permission-model) · [QuickJS 绑定](https://github.com/justjake/quickjs-emscripten#runtime)

```mermaid
flowchart LR
  P[清单 / 已安装的不可变包] --> R[宿主注册表与授权]
  H[叙事 / 上下文 usecase] --> R
  R -->|授权后的快照| G[独立 runner 内的 QuickJS]
  G -->|受限 JSON 结果或意图| H
  H -->|同步校验与事务| DB[(SQLite)]
  DB -->|提交收据| H
  H -->|提交后| E[会话 SSE / 插件通知]
  R -->|已声明的组件导出| W[Web Host]
  W -->|按环境裁剪的数据| F[隔离 iframe]
  M[模型适配器与凭据服务] -->|模型输出经宿主分流| H
```

- Server 固定 runner 程序路径，传入已校验字节，独立控制通道只支持协议白名单。去除继承环境、调试参数、文件描述符、桌面/移动凭据管道及管理令牌。runner 仅需只读引擎资源、控制管道和工作内存。发布时分别验证 OS 层对数据根、外网、回环及再启动进程的限制。无需给插件安装 Node 依赖或执行安装脚本。
- 逻辑上一份调用一个新 QuickJS runtime/context。可预热引擎进程和缓存按摘要验证的源码。进程在同一时间只服务一个调用，取消或超时直接销毁。按工作区限制并发、公平排队，空闲回收。guest 入口是发布时已打包的单文件，关闭宿主模块解析、宿主回调对象共享和运行时下载。
- Linux 验证受限子进程，Windows/macOS 验证受限 helper 及包内可执行位置，Android 对独立隔离 Service 承载 QuickJS 和窄 IPC 做真机验证。已有 runtime Service 可访问私有工作区，只把 guest 放进该 Service 不能视为额外的 OS 隔离。某端若缺可信执行后端，能力发现报告 `externalRunnerUnavailable`，仍可运行经发行版校验的官方插件和适配的组件。不同平台共用一份包和 hook 协议。

## 3. 包规范、接入与启用

拟定 `specVersion: 1`，包名用稳定的 ASCII 小写 `owner/name`，版本为精确 SemVer。每个版本目录只读。运行所需文件、可公开导出和权限在清单中声明，消息附属数据和安装记录由宿主存储。纯组件包可省略 main。

```text
<dataRoot>/plugins/<owner>/<name>/<version>/
├── plugin.json         清单，与目录身份逐段一致
├── main.js             可选，具名导出清单引用的函数
├── components/         可选，声明的 TSX 导出及包内依赖
├── locales/            可选，静态翻译字典
└── assets/             可选，只按已登记资源 ID 和媒体类型提供
```

### 行动建议的节点声明

节点是预设作者可选择的一项功能。节点的完整 ID 为 `插件 ID#节点本地 ID`。示例拟定一份输入 schema，裸模型的结构化记录和 Agent tool 参数都引用它。两种入口可复用一个按业务命名的具名导出。仅需保存合规 JSON 的节点可以省略处理函数，由宿主直接校验并暂存。仅提供 UI 的插件连预设节点都可以省略。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "main": "main.js",
  "permissions": ["messageData.own", "context.appendOwnMessageData"],
  "contributes": {
    "presetNodes": [{
      "id": "actions",
      "presetType": "narrative",
      "defaultPlacement": { "after": "userInput" },
      "defaultPrompt": "根据本轮正文结束时的情境，为玩家提供三个不同的可选行动。不要替玩家做决定。",
      "inputSchema": {
        "type": "object",
        "properties": { "items": { "type": "array", "items": { "type": "string" } } },
        "required": ["items"], "additionalProperties": false
      },
      "messageData": { "version": 1 },
      "handler": "acceptActionSuggestions",
      "modelOutput": { "protocol": "sr-jsonl-v1" },
      "agentTool": {
        "name": "suggest_actions",
        "description": "为当前助手回复提交下一步行动建议。正文局面改变时可修订。"
      },
      "hooks": {
        "context.afterCapture": {
          "handler": "formatActionsForContext",
          "select": { "role": "assistant", "maxDepth": 2 }
        }
      }
    }]
  }
}
```

省略 messageData.schema 时沿用 inputSchema；处理后形状不同的节点须声明独立的存储 schema。清单只接受有资源上限的声明式 schema 子集。外部记录的协议、Agent tool 的名字和说明分别声明。宿主从同一个 inputSchema 生成记录说明及 tool 的 parameters。处理函数返回宿主待存的 data 与处理状态，宿主再用有效的存储 schema 校验 data。例中声明新协议的严格输入形状。旧官方标签的数组解码另有兼容适配，保留逐项容错、缺失、坏标签和部分成功的原义。

### 插入与保存

`presetType` 决定编辑器可在哪类预设列出节点，`narrative` 和 `reply_assist` 是预设类别；裸模型与 Agent 是同一叙事预设可能采用的执行模式。第一版先开放 narrative 的消息附属数据节点。reply_assist 当前产出本地草稿，没有相同的助手消息结算点；编辑器和导入器须提示该绑定不受支持。未来增加某类预设前，需确定该类预设的可用锚点、模式和数据归属。

`defaultPlacement` 必须恰有一个 `before` 或 `after`；v1 锚点限目标预设必有的宿主节点（例如 narrative 的 context、userInput）。包校验拒绝其他类别、可选或不存在的锚点。安装包只登记候选项。作者首次添加时，编辑器按锚点插入并将 prompt 默认文本复制进预设；同一批新节点同锚点按完整 ID 排序。手动排序后以保存的 nodes 数组为准，升级包或重新打开时不再次应用锚点。一个预设中每个完整 ID 最多出现一次。唯一 context marker 以及原系统节点的相对顺序仍由宿主校验。

拟议可移植预设 v5 新增判别分支 `kind: "plugin"`。以下是 nodes 中一个已添加的元素；所属预设的 type 由外层携带。id 同时是稳定引用，避免再存可能相互矛盾的 pluginId 与 localId。

```json
{
  "kind": "plugin",
  "id": "sillyrealms/action-suggestions#actions",
  "name": "行动建议",
  "enabled": true,
  "prompt": "根据当前局面给出三个选项，其中至少一个让玩家有机会离开。"
}
```

按节点实际位置渲染一次业务 prompt。v1 新节点使用宿主管理的 system 角色，沿用作者预设模板、预算及消息顺序校验。第三方包提供的默认 prompt 限静态文本；作者保存的模板按既有作者权限执行。缺包时保留节点源文、启用位与位置，编辑器标出依赖，运行跳过该节点并报告原因。v4 继续原样读写，实际添加 plugin 节点时才导出 v5。原官方 postprocess 节点按其 kind 和既有 ID 走兼容绑定，保留作者文本、位置和开关；与同一功能的新节点互斥。旧 custom 同名节点仍是作者自定义文本。

1. **发现与安装。** 实现本地包检查与安装。包先进入 staging，校验包大小、解压总量、文件数、路径正规化、链接/特殊文件、入口与静态导入、未知协议和声明冲突。计算规范文件列表及内容摘要，原子迁入版本目录，再以事务登记身份。相同摘要幂等，已有同名同版本但内容不同则拒绝。中断安装产生的孤立目录不执行，重启时可回收。启动扫描目录只发现，执行必须匹配安装记录、摘要与授权。官方命名空间仅由随发行版的受信资源清单赋予。
2. **管理主体。** 源码/Linux 首版以工作区管理者本机 CLI 安装、检查权限、启停和回退；可在设置页查看状态。Desktop/Android 用受信管理窗口的文件选择和私有管理通道实现相同操作。现有 Origin 检查、可访问某个 session、已导入世界，均不足以授予安装全局代码的权限。远端管理若要开放，先提供明确的管理员身份与授权端点。
3. **选择与冻结。** 已装版本可并存，一个工作区对同一服务端插件只激活一个精确版本。授权记录绑定插件身份、摘要、权限和适用世界/会话范围；「所有会话」需显式选择。预设只决定提示、顺序与适用投影，世界依赖只声明所需组件/能力。run 开始时固定启用清单、顺序、包摘要和授权代次，升级只影响后续调用。撤权、紧急停用或删除会话时立即使旧令牌失效，取消在途处理并丢弃未提交的对应提案。单纯升级先排空旧调用。
4. **版本与依赖。** 插件协议、插件发布版本、能力结果版本分别协商。首版组件仅依赖本包、宿主 externals 和已声明的公开官方导出。世界在 `data.extensions["sillyrealms.plugin_dependencies"]` 中声明精确包版本；安装与更新时报告缺包/冲突，保留已安装可用的世界版本与救援入口，禁止世界 ZIP 携带可自动激活的 Server 代码。无第三方依赖的旧卡隐式获得官方组件。插件间任意调用、依赖求解和在线商城可以等到实际需求出现。

## 4. 模型输出、Agent tool 与上下文 hook

| 时机 | 裸模型调用 | Agent 模式（未来执行器契约） |
| --- | --- | --- |
| 编译启用的插件节点 | 在保存的位置渲染业务 prompt；依据 modelOutput.protocol 与输入 schema，宿主另生成一份本轮共用的尾部协议说明 | 在相同位置渲染业务 prompt；宿主按 agentTool 向提供方注册带 description、parameters 的真实 tool。工具定义进入 tools 列表及请求预算 |
| 接收模型选择 | 宿主分离最终输出并按节点 ID 派送合法记录 | **模型主动发出 tool call**。宿主用本轮工具映射解析 wire name，校验参数后实际调用插件 handler；向模型回传关联 call ID 的 tool 回执或校验错误，模型可据此续写、修订 |
| 节点处理函数 | 示例调用 `acceptActionSuggestions({items})`，返回例如 `{status:"success",data:{items:["上楼查看"]}}`。直接保存的节点可省略 handler | 同一函数可处理相同参数。宿主绑定 executionId、assistantEntryId 与草稿修订；成功回执表示本次草稿已接受，可再次调用替换 |
| 对外可见 | 校验最终消息数据后进入结算 | 正文冻结、最终草稿核对通过才进入结算；中途工具回执和草稿只在本轮可见 |

包可仅声明支持的一种执行模式；至少声明一种。执行预检在受理写入前指出启用节点缺少哪种绑定、或所选模型/路由不支持 tools，用户可调整模式或停用该节点。关闭的节点不注入业务 prompt、tool 或上下文附文。原四个官方标签另保留根据真实输出独立解析的兼容语义，状态写入仍受宿主授权。宿主给工具分配符合提供方要求、按完整节点 ID 唯一的名称，冲突在预检解决或报错，模型输入不能指定会话、存储键或写入许可。

**裸模型线格式。** sr-jsonl-v1 在可见正文后使用一行固定保留标记，标记后直到输出结束为插件区。每个完整 JSON 行包含 node 和 arguments。以行动建议为例：

```text
门里响起椅脚划过地板的声音。
<sr_plugin_results_v1>
{"node":"sillyrealms/action-suggestions#actions","arguments":{"items":["说明来意","退到楼梯口观察"]}}
```

流式阶段缓冲可能的标记前缀，最终以 provider 权威快照重新分离。宿主按本轮节点清单路由；坏行和未知节点仅产生诊断，同一节点重复的有效提交按该项协议错误处理。未标记的任意 JSON 按正文处理；协议明确保留行及正文转义写法（例如展示保留行时使用 HTML 实体）。新尾部必须排在旧官方块之后，旧解析器只处理新尾部之前的片段；行内 JSON 即使含有旧标签字面量也不能触发其他处理器。卸载插件仍识别保留标记并遮蔽尾部。Agent 模式收到误写进正文的标记时只做隐藏；业务数据仅取实际 tool call。多次工具调用去重、过期回执、终审核对及总预算沿用[Agent 叙事设计](Agent叙事模式技术方案.md)。v1 可通过构造工具调用验证适配契约，实际 Agent 运行取决于对应执行器的交付。

**公开阶段。** 首版只有一个可选 hook，`context.afterCapture`。公共 hook 按“运行时对象 + 生命周期时点”命名。capture 完成表示宿主已经固定了本次准备上下文使用的消息、状态、配置以及获准读取的插件消息数据；此时尚未按预算评估候选窗口。对同一份快照，每个启用且获准的节点最多调用一次。裁剪重算、流式分片和复用该快照的 Agent 工具往返只复用返回值。重新生成捕获了新的快照，会重新触发。终止、撤权和没有匹配消息时均可跳过。

**输入范围。** 清单的 select 决定宿主交付哪些消息摘要。首版支持筛选可见 assistant 消息，maxDepth 取 1 或 2，最近一条深度为 1。宿主先按角色和深度选择，再从快照读取每条消息上该节点自己的数据，一次性交付 `{messages: [{messageId, depth, messageData}]}`。没有记录时 messageData 为 null，不向前补选。插件获得匹配条目的身份和自有记录；完整正文、其他插件数据及模型请求继续由宿主持有。

**返回值。** 首版只接受 `{messageAppends: [{messageId, text}]}`，空数组表示无贡献。每个 ID 必须来自本次输入，每个节点对同一 ID 最多返回一段有界文本。宿主在使用某条消息组装候选时才追加该段并计入预算；裁掉消息时一并裁掉附文。无效或越权返回值整项丢弃并记录诊断。存档正文、用户界面、关键字激活和摘要素材继续使用原文。不同官方节点沿用状态、建议、立绘的顺序，第三方节点按预设中保存的次序追加。

例如行动建议声明 maxDepth 为 1 时，formatActionsForContext 收到 m4 的自有数据，可以返回如下内容。标签只属于行动建议的上下文格式。官方空建议沿用含空数组的标签。

```json
{
  "messageAppends": [{
    "messageId": "m4",
    "text": "<action_suggestions>[\"追问房客\",\"上楼查看\"]</action_suggestions>"
  }]
}
```

`acceptActionSuggestions` 是节点作者命名的业务函数。裸模型记录或模型选中的 tool 都可以调用它。它和格式化上下文附文的生命周期 hook 各有独立的触发条件。发送/保存改写、任意 prompt 拦截、逐 token 回调、工具循环观察器和通用插件事件总线留待有独立用例时另议。拟议名字先作为实验协议随官方包验证；对外发布后以 specVersion 做兼容检查。

## 5. 消息数据、提交与受限 API

- **正式数据。** 工作区由数据根确定，逻辑键为 (sessionId, assistantEntryId, pluginId, nodeLocalId)。v1 一个插件节点为一条助手消息拥有一份独立、带 version、status、data 的有界记录。一个插件的多个节点各有命名空间。宿主维护逐项诊断，区分没有记录、成功的空值和处理错误。官方旧键映射 runs.capabilities_json；新第三方数据建议存于受宿主管理的 plugin_message_data 表，精确外键和唯一键约束消息归属，避免双写。与安装/授权表一起走显式数据库迁移，版本合并时确定。
- **执行中草稿。** 独立存于与本轮执行及预留 assistant ID 绑定的内存中。宿主核对 signal、tip、写许可、执行身份、授权代次，复用领域服务验证状态，单次同步事务提交助手正文、各项消息数据、有效状态、metrics、activation 和终态。事务内无 RPC。取消、再生和过期回包不能留下孤立数据。再生删换旧助手时一并清理关联行；故障或停止沿用已有部分正文路径。v1 不开放任意可写 KV。
- **查询与通知。** 发布的 UI 接口为 `messageData.get(messageId, nodeLocalId)`。插件和会话由调用通道绑定，独立组件包可获某个节点的明确只读授权。缺包时宿主仍可解码外层记录，数据版本不兼容时跳过附文。按 schema 限制可展示字段。提交成功并释放锁后，宿主通过已有会话 SSE 就可公开的记录发布 `plugin.messageData.committed`（sessionId、runId、messageId、完整节点 ID）。组件按事件确切 ID 查询；挂载、重连、再生和终态时主动核对当前显示的助手 ID，清掉失效按钮。发送端先过滤可见性；仅授权单个组件的数据走 Host 受限读桥，不上舞台公共 SSE。
- **授权。** messageData.own 只允许在当前节点处理调用中返回待存数据；context.appendOwnMessageData 单独授权向已选模型披露本节点附文。公开 UI 字段另行声明和授权。官方状态插件只返回允许的 message roots 上的变更提议，宿主裁决最终每行结果。安装脚本、数据库句柄、原始供应商请求、凭据与写许可都不进入插件 DTO。
- **RPC。** 调用携带协议版本、一次性 invocationId、截止时间和大小上限。消息归属、权限和允许方法由父端按调用映射检查；卸载、撤权、取消和关闭回收在途调用。启用与授权记录绑定包摘要，升级扩权需重新授权。禁用或卸载保留已提交历史，删除会话清理该会话的附属数据。

**故障与性能。** 排队、初始化、guest 执行、序列化分别计时。限 RPC 入出字节、队列、堆、栈、返回项数、单阶段和整轮累计时间；截止时间覆盖排队。超时先中断引擎，再由父进程终止 runner，撤销该 invocation，回收队列名额。异常、无效响应和资源过量按本项降级；同一插件版本连续失败触发短期熔断，设置页可看阶段、错误码、计数和重试状态。无授权正文、KV 或日志原文进入诊断。不同版本、不同会话互不共享 guest 全局状态。

可用以下数值启动原型测量，**均为拟议验收目标，尚无实测值**。热桌面 5 个轻量 hook 合计新增 p95 ≤ 50 ms，Android 参考机 ≤ 100 ms；0 插件不启动 runner，p95 回归 ≤ 5%；同一 run 不按 token 或预算候选数线性增加 IPC。首次原型设置单次纯计算 50 ms、每阶段墙钟 200 ms、guest 堆 32 MiB，按单端基线校准。超额不自动放宽，官方四能力的合法长输出需专项测量、分批或保留已验证的宿主路径，不能因通用 RPC 限额改变已有状态更新数量语义。记录冷启、峰值 RSS、CPU、请求字节、排队、p50/p95/p99、取消回收和压力后恢复。平台自身空闲时间分别统计，不把模型网络等待计入插件耗时。

## 6. 官方迁移与组件边界

建议交付四个能力包加一个组件包，分别拥有清单、测试和独立 ID。全部进入同一注册和权限校验路径，业务代码以 main.js 发布。迁移期间允许显式绑定原生适配器做对照，完成一个包就删除它原先的硬编码分支。同一 run 只允许一个效果生产者；双跑比较仅在测试内进行。

| 包 | 必须保持的现有契约 | 迁移验收 |
| --- | --- | --- |
| sillyrealms/action-suggestions | 原生 actionSuggestions 键和事件，逐项保留合法建议，缺失/损坏按原类型保存 | 第一个端到端插件，用真实写入、重开、投影验证协议 |
| sillyrealms/character-sprite | 各位置和角色唯一，合法空快照可清屏，持久化生成时的 asset | 按精确消息 ID 回放。当前目录不匹配时不回注，坏数据保留原空标签行为 |
| sillyrealms/vn | 带属性的 VN 外层由专用解析规则匹配并保留原始 XML，成功写 success。播放由既有 VN 编译器/播放器完成 | v22 captured 升级后的旧幕和 v23 新幕均可播放，预设默认关闭不妨碍按实际输出识别，首期不新增 VN 历史回注 |
| sillyrealms/state-update | JSONL 逐行隔离，允许的根由宿主冻结。路径验证、父状态、有效变化、事件与事务由现有领域服务裁决 | 最后迁移，验证部分失败、停止、再生、状态继承和开局初始化。插件只能提议，宿主产生最终每行结果 |
| sillyrealms/stage-components | 同一包声明六个现有 TSX 导出，保留默认 Stage 和限定导入。无 main，无 Server 权限 | 原导入、SDK、主题、VN 播放、救援舞台与作者只读预览均可用。构建从同一源生成包，消除两份可变 TSX 源码 |

迁移期间通过适配器绑定旧节点、旧标签及公开事件。对含旧格式指令的作者 prompt 保留源码；Agent 宿主追加明确的工具优先约定并隐藏误发标签，测试验证自定义文本、工具调用与最终草稿的一致性。新 plugin 节点按独立的 modelOutput/agentTool 声明选择协议。官方状态 JSONL、VN 带属性 XML 等保留既有专用语义，兼容样本逐项比对再切换。

**UI 有两类实际用法。** 原世界代码直接 import 官方组件，二者同处现有舞台 realm、共用 React 与 Stage SDK。只把来自受信发行物的官方导出及原卡内模块放进这个兼容路径。该包的可信来源由发行资源清单验证，原有 Stage SDK 权限来源于宿主兼容接口。新第三方 TSX 若也这样 import，就会获得整个舞台已发给 realm 的会话数据。建议第三方通过宿主提供的组件引用/插槽挂载：例如声明 `owner/name/Panel`，父 Host 把声明映射到独立插件 iframe；在卡内以 SDK 渲染代理占位。代理只接受声明的 props/交互事件。宿主管理 frame 生命周期、布局与授权，管理文档不执行包内 JS。现有舞台 CSP 的 frame-src 为 none，需要由管理 Host 在受控容器中挂载兄弟 frame 并验证布局/可访问性，或在正式更改舞台策略前先交付 Host 拥有的固定插槽。首版选择固定插槽，任意嵌套待真实作者需求验证。

第三方 frame 用独立受限文档与 sandbox。每次挂载绑定实际窗口、来源策略、一次性通道与 MessagePort，校验消息 schema、大小和当前实例，卸载时撤销端口。预览仅收公开预览 props；会话 frame 首期仅收明确面向当前界面的公开字段，不传服务端私有数据。为插件文档单独定义 CSP 和资产代理，限制图片、媒体、字体、连接、导航、弹窗、表单与父页面能力，资源按包摘要及资源 ID 提供，避免跨源请求携带会话信息。浏览器导航和远端媒体等出站路径须在每个目标端实证；无法约束的入口仅交付静态/宿主渲染的声明式视图。旧舞台自己的远程世界素材策略独立生效。

本地化清单、资源访问和组件索引都由 Host 获取。官方组件白名单来自被发行版校验的同一 manifest，不能根据插件自称“官方”放行。世界详情缓存键包含世界发布版本及依赖的精确版本/摘要，保持现有 FIFO、取消和救援路径。官方包缺失或损坏时使用发行版只读副本修复；第三方包缺失仅降级对应插槽，用户能定位到包名和所需版本。

## 7. 计划变更目录

以下为计划范围，详细文件、删除条件及验收入口列在[任务文件树](SR全局可编程插件系统实施任务.md#计划变更文件树)。

```text
SillyRealms/
├── packages/sr-plugin-sdk/                          [新增] 包清单、受限 API 和协议
├── packages/{sr-sdk,sr-ui-compiler}/                [修改] 预设、组件解析与公开 SDK
├── apps/server/src/{usecases,modules,infrastructure,routes}/
│                                                    [修改/新增] 准入、事务边界、安装、存储和隔离执行
├── data/initial/plugins/、examples/plugins/          [新增] 四项官方能力、组件包和第三方示例
├── data/components/sillyrealms/stage-components/   [迁移] 原六个导出转至版本包，保留限定导入
├── apps/server/src/usecases/narrative/postprocess/  [删除已替代的实现] 分包验收后清理重复处理器
├── apps/{web,desktop,android}/、deploy/、scripts/    [修改/新增] UI 与管理边界、各端打包和运行验证
└── docs/、README.md、AGENTS.md                       [修改/新增] 实施后更新规范与维护入口
```

## 8. 落地范围、发布与回退

首个可验收增量是「准备/提交拆分 + 行动建议 + example/scene-note」。在测试工作区装入示例包，宿主无需新增该包 ID 分支即可发消息、隐藏标签、保存自有结果、显示提交后的正文、下轮回注。随后用状态更新、组件包以及三端发行验证平台覆盖面。先以随包能力开启验证，满足隔离/性能门槛的平台再开放外部 main.js。完整任务和计划变更文件树见[实施任务](SR全局可编程插件系统实施任务.md#计划变更文件树)。

故障恢复分三层。单插件暂停/回退时原子切换上一已验证摘要和可读取的消息数据版本；新运行使用新选择，撤权即时生效。宿主可进入恢复模式，仅加载随发行版校验的官方包，导出诊断、停用问题包，照常读历史。数据库结构升级前一致备份工作区、插件目录、授权和版本索引；跨数据库大版本回退用匹配的程序及备份，演练并记录回退点后产生的数据如何导出，避免旧程序就地打开新库。恢复或导入另一工作区时，原执行授权须重新绑定本地管理主体。

暂缓三项投入：插件商店/自动下载、逐 token 可改写 hook、全局任意跨会话数据访问。它们均不影响本次要求的消息生命周期、正规开发接入、私有存储或五个官方插件落地。
