# SR 全局可编程插件系统技术方案

设计稿，尚未实施。配套[实施任务与验收](SR全局可编程插件系统实施任务.md)。首期接入叙事发送和重新生成，覆盖现有三项官方叙事功能及官方组件包。

## 1. 插件作者面对的接口

| 入口 | 作者可以做什么 | 宿主保证什么 |
| --- | --- | --- |
| 预设节点 | 声明适用的预设类型、初始位置、角色和默认 prompt | 编辑器展示、编辑、移动和启停节点，保存作者配置 |
| `context.afterRender` | 读取声明范围内的压缩前渲染节点，按节点 ID 和消息下标返回渲染文本修改项 | 依序传递修改，按修改后的内容计入预算，原会话和已保存预设保持各自的存储语义 |
| `run.afterGenerate` | 注册时省略正则可接收全部输出；提供正则可接收匹配、捕获组和位置 | 遇保留前缀暂停正文，遇同名闭标签立即恢复推送。生成结束后，宿主按权威原文确认结果；流中闭合的块可立即交给插件解码 |
| 详情页与公开组件 | 用 `contributes.overview` 指定引导和配置入口，用 `contributes.components` 按名称导出供世界卡引用的组件 | 详情组件用 `usePluginState` 读写 owner KV；世界卡按公开名称加载，沿用其所在舞台或预览的 SDK |
| Run 数据与事件 | 按 runId 读本插件的数据，组件在提交后刷新 | 助手正文、插件轮次结果、有效状态与 Run 同事务结算 |

平台保留扁平标签前缀 `sr_ext_`，插件定义自己的协议标签和内容格式。plugin.json 的 capabilities 描述插件行为与订阅；宿主依据 presetNodeScope 投递可干预节点。插件可替换这些节点中已有消息的文本。沙箱负责凭据、文件、KV 和网络的边界；接受插件的用户决定其对叙事的影响。调度、模型协议形状、资源回收和数据库一致性是宿主的实现责任。

## 2. 插件生命周期与管理状态

插件的长期身份是经宿主验证的 `owner/name`。一次安装可以有多个不可变版本，同一工作区每个身份只选择一个版本。包版本、管理者期望的启停状态、进程内的注册状态分别记录。这样能区分“主动停用”“希望启用但载入失败”和“一次业务 Hook 出错”。

| 操作 | 宿主动作 | 对运行和数据的影响 |
| --- | --- | --- |
| 发现、校验 | 安装包解入 staging，验证身份、清单、兼容范围、规范路径和内容摘要。展示静态 metadata，不运行入口 | 未校验或孤立目录不能参与注册；失败移除暂存内容 |
| 安装 | 在候选包的隔离环境按声明模式执行 register，核对清单，保存不可变包及该版本的已验证注册描述，再以事务发布索引。首次安装默认 disabled | 校验失败不安装；相同身份、版本和摘要可幂等重试，同版本不同内容拒绝覆盖。磁盘成功但索引事务失败的孤立包不执行 |
| 启用 | 保存启用意图，加载已验证版本并发布对应注册表 | 入口缺损或实例加载失败时报告 failed；完整性检查与实例装载不重新进行清单行为审查 |
| 运行 | 各 run 固定插件版本、注册代次、范围、顺序与执行身份，按第 4 节分发。组件挂载时创建受限桥，卸载时撤销端口 | 单次 Hook 失败局部降级。空闲插件仍是 active，不存在“当前未回调所以停用”的状态 |
| 停用、撤权 | 停止新分发，增加执行代次，撤销相关调用令牌和会话组件桥，回收 runner。提交前再次检查代次 | 丢弃该插件未提交的Run 数据与状态提议。已发到模型的请求或已完成的外部操作无法撤回；其余插件和正文继续正常结算 |
| 升级、回退 | 校验候选包并试注册，成功后一次切换选定版本和注册表。失败保留上一可用版本及其服务，管理操作返回候选版本错误 | 新 run 用新版本；旧 run 持有的旧注册代次可排空，停用/撤权则立即使它失效。回退复用相同切换流程。替换代码不重写历史数据 |
| 卸载、重新安装 | 先按停用语义撤销，从 plugins 删除该插件行，销毁详情页端口，提交后回收版本包及其校验记录。纯文件回收失败可重试 | 默认保留消息历史、插件自有文件及 owner KV。相同已验证身份重装可读。清除自有文件和 owner KV 是分别列明范围的管理操作；卸载同 owner 的一个包不能清掉共用 KV |
| 宿主关闭与恢复 | 停止准入、取消在途、撤桥并回收进程。启动时对账索引与版本目录，按持久化意图重建注册表 | 暂存调用、预解码缓存和旧令牌随进程消失，沿用宿主的 interrupted run 恢复；不重放插件回调。文件缺失时标记 failed，修复并重试即可启用 |

管理页按注册表的 id 和 version 读取包清单，显示名称、版本、启停和顺序。enabled 表示工作区的启用意图。加载中、运行中、失败、停止中属于当次宿主进程的状态，加载失败原因来自本次诊断。进程重启后根据注册表重建实例；排序只影响新 Run。若管理者对世界或会话缩小适用范围，沿用撤权语义。作用域规则属于工作区调度配置，默认全局。安装进度和错误由管理操作返回，公开的叙事回调仍只有下列两个 Hook。

## 3. 包、预设节点和执行顺序

安装目录为 `data/plugins/<owner>/<name>/<version>/`，含 plugin.json、可选 main.js、components/、locales/ 和 assets/。包目录按安装版本只读，可写文件另放在应用数据根内。纯组件包可省略 main.js。示例清单如下。

```json
{
  "specVersion": 1,
  "id": "sillyrealms/action-suggestions",
  "version": "1.0.0",
  "name": "行动建议",
  "description": "提取模型给出的行动建议并按轮展示。",
  "runDataVersion": 1,
  "main": "main.js",
  "capabilities": {
    "modes": ["model"],
    "hooks": ["context.afterRender", "run.afterGenerate"],
    "presetNodeScope": ["context"],
    "outputTags": ["sr_ext_actions"]
  },
  "contributes": {
    "overview": { "entry": "components/Overview.tsx" },
    "components": { "ActionList": "components/ActionList.tsx" },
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
| 包清单，可选 | description、author（展示用）、homepage、license、icon（包内路径）、minHostVersion、runDataVersion（正整数，缺省 1）、locales 与 contributes 的节点、组件导出 | 安装时静态校验，展示时读取所选包的 plugin.json；author 文本不授予 owner 身份。数据版本与代码版本独立 |
| 工作区注册表 plugins | id、version、enabled、sort_order | 确定当前安装、选用版本和工作区调度顺序 |
| 宿主安装校验记录 | 经验证的 owner 身份绑定长期保存；每个已安装版本记录来源、摘要、验证过的处理器描述和公开导出映射 | 安装器核验来源，调度器及组件加载器按选用版本取得已验证描述 |
| 运行时注册表 | 每个描述含 pluginId、version、generation、mode、hookName、registrationIndex；块监听另有 tag、正则 source/flags、hasDecode。处理函数只存在隔离执行实例内 | 标签索引和调度器使用。管理接口仅列描述；数据库不保存函数、闭包或序列化后的执行上下文 |

### 清单披露与安装检查

插件列表及详情的**行为说明**暂时只显示「干预预设节点」：将 presetNodeScope 的稳定 ID 映射成名称，例如「上下文」或「世界状态」；空数组显示「未干预预设节点」。名称、版本、启停状态仍是普通管理信息。outputTags 用于协议块路由，界面不据此推断插件读取了多少模型输出。能力披露不产生逐项授权流程。凭证、文件、KV 和网络的边界见第 6 节。

安装或升级一个新包版本时，宿主对 capabilities.modes 中每个模式执行一次隔离、同步的 register。检查 Hook 名称、模式、实际注册标签与声明的集合是否一致（跨模式列表取并集），保存每个模式的处理器顺序、标签及正则描述。presetNodeScope 由清单直接定义，按节点 ID 精确选择，缺省或空数组均表示无干预节点；自定义节点可能只在某些预设存在，安装时校验 ID 格式，运行时取实际参与渲染的交集。没有 main 的纯声明包无需运行 register。注册失败或出现未披露的订阅时返回具体差异，保持原工作版本。

以包摘要和模式复用已验证描述；启用、重启和每轮派发只装载该版本的监听函数并按已验证槽位调用，不重复比对清单。注册环境无会话数据，注册顺序须可重复；异步注册、动态添加执行槽无效。调用时仅验证本次执行身份和返回数据，包括候选中是否确有该编辑目标。安装检查无法替代这些动态检查。

### 用户入口与页面交互

**插件管理页。** 桌面侧栏和手机抽屉在「模型」之后增加一级入口「插件」。复用 [Web 管理页布局](../docs/design/UI-SPEC.md) 的 PageHeader，页头主操作为「安装插件」。桌面左列列出已安装插件，右列展示选中项详情并独立滚动。工作区变窄时先显示列表，点选进入单栏详情，返回保留原列表位置。

| 位置 | 展示与操作 |
| --- | --- |
| 已安装列表 | 每行显示名称、启停状态与干预节点名称。纯组件包也列在这里。希望启用但启动失败时显示「加载失败」，在详情给出原因和「重试」 |
| 详情页头 | SR 展示名称、完整 ID、版本、「启用插件」开关、干预预设节点和更多菜单。下方按需挂载 overview，让作者提供介绍、引导和自动保存的配置。字段保存失败在控件旁显示。插件停用时仍可配置，overview 加载失败时保留宿主的重试、停用及卸载操作 |
| 执行审计 | 宿主在详情页提供「记录 Hook 执行」开关，按完整插件 ID 单独设置，默认关闭。开启前说明会保存改动消息的前后原文。执行记录按时间倒序分页，可按会话、Run 筛选，展开查看调用状态、耗时和摘要。关闭后可继续查看或清除已有记录。开关、查看和清除均由宿主管理界面提供，与作者的 overview 独立 |
| 安装和升级 | 选择本地包后，宿主展示名称、发布者标识、版本和干预节点。首次安装成功后打开详情，默认停用。详情的更多菜单提供升级入口，确认时显示当前版本和目标版本 |
| 执行顺序 | 从已安装列表菜单进入「调整执行顺序」，支持上移、下移。保存后对新 Run 生效，并提示多个插件修改同一节点时，后执行者会看到先前的修改 |
| 卸载 | 详情的更多菜单提供卸载。确认时提示「将移除插件，保留配置和历史轮次数据」 |

**预设编辑器。** 插件贡献的节点参与当前预设的排序，可编辑 prompt。节点旁显示「来自插件 · 行动建议」并可跳转到该插件详情。节点开关命名为「启用此提示词」，仅控制这一节点的文本是否进入上下文。详情页的「启用插件」控制插件是否参与适用的运行。关闭提示词后，启用的插件仍可处理其他来源引导模型生成的协议块。包缺失时在原位置标注「插件未安装」，保留作者编辑的节点和文本。

**会话。** 结果由世界卡在使用位置呈现。例如小饭馆的助手回复下方显示「来一碗」「问问配菜」。插件配置和提示词编辑分别留在插件详情和预设编辑器，首版会话顶栏沿用现有操作，常规插件调用成功时无需逐轮通知。

### 详情页组件与世界卡公开组件

`components/` 是包内源码目录。两个入口独立可选，一个插件可以同时提供、只提供其一，或全部省略。

| 挂载入口 | 如何选择组件 | 组件得到的 API |
| --- | --- | --- |
| 插件管理 → 插件详情 | 从该插件当前版本的 `contributes.overview.entry` 取唯一入口。打开详情时才挂载；已安装且停用时也可配置。未声明时仅展示宿主管理信息 | 详情组件的配置接口为 `usePluginState(key, defaultValue)`。宿主把隔离 iframe 的专用端口绑定到经验证的 owner |
| 世界卡舞台或作者预览 | 世界卡导入 `sillyrealms/action-suggestions/ActionList`，宿主将前两段当作插件 ID，最后一段当作公开名称，精确查询当前启用版本的导出映射 | 沿用挂载环境的 SDK 和现有预览边界。公开导入不会带入详情页的 KV 桥；即便两个入口指向同一文件，宿主仍按挂载入口创建桥 |

#### 详情页配置 Hook

`usePluginState(key, defaultValue)` 返回 `[value, setValue, status]`。只需绑定值的控件可写 `const [value, setValue] = usePluginState(key, defaultValue)`。这是 React 组件接口，独立于第 4 节的两个叙事生命周期 Hook，也无需在清单的 capabilities.hooks 中注册。

行动建议的详情页用同一键保存建议数量。表单需要反馈时，可从第三项取出状态：

```tsx
export default function Overview() {
  const [maxItems, setMaxItems, { loading, saving, error }] =
    usePluginState("action-suggestions/maxItems", 3)

  return (
    <label>
      建议数量
      <select value={maxItems} disabled={loading || saving}
        onChange={event => setMaxItems(Number(event.target.value))}>
        {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
      </select>
      {error && <span role="alert">{error.message}</span>}
    </label>
  )
}
```

| 时机 | 值与读写状态 |
| --- | --- |
| 首次读取 | 等待结果时显示默认值，`loading` 为 true。仅当键缺失时采用默认值，打开页面不写入。已存的 false、0、空字符串和 JSON null 均按原值返回。读取失败时结束 loading，通过 error 告知组件 |
| 用户修改 | `setValue(nextValue)` 接受 JSON 值，立即更新本页显示。宿主确认写入前 `saving` 为 true。失败时在 `error.message` 提供原因，回到最近确认的值；尚未存过值时回到默认值。正常时 error 为 null |
| 同页共享 | 一次挂载内，相同键共享值、状态及按调用顺序执行的写入；各处使用相同默认值。初读晚到或较早的写入失败都不能覆盖较新的待保存值。重新挂载从 KV 读取 |
| 恢复默认 | `setValue(defaultValue)` 显式保存这个值。以后升级插件改变默认值，已有配置继续使用已保存值 |

在 `main.js` 的叙事回调中，插件可用 `await api.kv.get("action-suggestions/maxItems")` 读取已确认的配置，也可调用 `api.kv.set(key, value)`。服务端 get 对缺失键返回 undefined，对已存的 JSON null 返回 null。缺省值由插件在读取时处理。包名键前缀便于同 owner 的插件共用 KV。首版插件 SDK 的 KV 操作为读单键和写单键。

**宿主执行边界。** 详情 iframe 加载包内静态资源与宿主提供的 React 环境，禁用直接联网。该环境只向组件公开配置 Hook。宿主为本次挂载创建专用 MessagePort，只处理 `kv.get`、`kv.set`，逐次校验端口、参数和绑定的 owner，即使组件自行构造消息也只能操作该 owner 的键。宿主管理 HTTP 接口独立验证管理身份，管理凭证、原生桥、会话和文件接口均不注入。关闭详情、切换版本或卸载时撤销端口，拒绝后续写入及旧响应。停用叙事 Hook 后仍可打开详情。世界卡普通导入组件时，与该卡共用舞台或预览环境；此处调用配置 Hook 会报告缺少详情页环境，同一源码也无法取得对应 owner 的配置端口。

**公开组件的检查时机。** 安装和升级时验证 overview 入口及各公开名称：同一包内导出名唯一、为单段标识，入口和包内相对依赖解析到本包内存在的源码，拒绝绝对路径、越界链接和重复键。按包摘要保留验证后的导出映射。世界卡每次解析外部引用只查这个映射；命中后才取对应源码，缓存按版本摘要和公开名区分。停用、卸载或切换版本时使旧解析缓存失效。缺包、停用或未导出时报告对应错误，不尝试拼路径读取。示例只导出了 `ActionList`，所以 `…/Overview` 和 `…/components/Overview.tsx` 均不能从世界卡导入。公开组件可相对导入本包私有模块，跨包引用仍需命中对方导出。官方组件包使用同一解析规则并保留现有公开导入名。

### 分发包、安装目录与数据根

```text
仓库（发行来源）
data/initial/
├── manifest.json                            官方包及版本资源索引
└── plugins/<owner>/<name>/<version>/        发布源，使用与安装包相同的目录格式

工作区 <dataRoot>/
├── database.sqlite                          插件注册表、owner KV、Run 数据、调用审计与宿主设置
├── plugins/
│   ├── .staging/<installId>/                安装临时目录，同文件系统内原子迁移
│   └── <owner>/<name>/<version>/            校验后只读
│       ├── plugin.json                      身份、metadata 和静态贡献
│       ├── main.js                          可选，注册 Hook
│       ├── components/                      可选，目录本身不决定可见性
│       │   ├── Overview.tsx                 本例详情页入口
│       │   └── ActionList.tsx               本例公开导出 ActionList
│       ├── locales/                         可选，翻译资源
│       └── assets/                          可选，图标与静态资源
├── plugin-registry/                         仅宿主可写，插件和世界卡无法直接访问
│   ├── owners/<owner>.json                  已验证身份绑定，卸载后保留
│   ├── packages/<owner>/<name>/<version>.json  按版本记录摘要、验证过的注册和导出映射
│   └── scope.json                          可选的世界/会话适用范围
└── plugin-data/<owner>/<name>/files/        单插件私有可写目录，跨版本保留
```

安装目录以索引为准，路径只能由规范化身份推导。静态资源从不可变包读取，api.files 只在该插件 files 根内解析。owner KV 存在数据库；同 owner 共享 KV 不赋予跨包文件权限。备份覆盖数据库、宿主身份与安装校验记录、已安装版本包和自有文件；恢复后的可执行包须重新核对本地身份与摘要。

安装将节点列入相应类型预设的可添加项，预设管理展示来源、实际位置和启用状态；发行默认预设直接包含相应官方节点。作者添加时按 before/after 锚点定位，一次同锚点按完整节点 ID 排序；随后以保存的 nodes 顺序为准。锚点缺失时编辑器提示选择位置。正式预设记录含 `kind: "plugin"`、完整 id、name、enabled、role、prompt。更新包保留作者编辑；缺包保留记录并显示缺失。同一预设中完整节点 ID 唯一。首版服务端 Hook 的适用入口为叙事发送及重新生成；reply_assist 的草稿生命周期单独定义。

**Hook 归插件所有。** 工作区启用、在当前会话适用的包通过 main.js 的默认导出 `register(sr, { mode })` 注册，mode 为 model 或 agent。可在含必填元数据的清单中只声明 main，省略 contributes；也可以只提供节点或 UI。预设开关只控制该节点的 prompt；禁用插件才停止其 Hook。插件若想与某个提示词联动，可在上下文中自行检查该节点。输出标签路由在运行开始时固定，模型即使自行生成已注册标签，启用的插件仍能收到。

本轮冻结有效插件清单、版本、注册及顺序。上下文修改按管理端保存的插件顺序执行，未指定次序的包按完整插件 ID 排序，同包按注册顺序。预设排序只影响模型消息顺序。流中解码允许并发，最终草稿按插件顺序、监听器注册顺序、原文记录顺序归并。停用后不再受理新调用；取消或撤销中的旧调用不允许提交迟到结果。

## 4. 两个 Hook 的完整契约

以下 TypeScript 是拟议的 SDK 边界。回调在隔离运行时执行。上下文桥传入已订阅节点的只读视图，通过 RPC 接受可序列化的文本编辑列表。模型配置中的凭据引用、供应商原始包和写入许可均不进入回调。

```ts
type Role = "system" | "user" | "assistant"
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Message = Readonly<{ role: Role; content: string; timestamp?: number; messageId?: string; runId?: string }>
type Node = Readonly<{ id: string; kind: "system" | "custom" | "context" | "plugin"; messages: readonly Message[] }>
type RenderedContext = Readonly<{ nodes: readonly Node[] }>
type ContextEdits = { edits: { nodeId: string; messageIndex: number; content: string }[] }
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
type OutputDraft = { data?: Json }  // 状态写入接口待决，见第 6 节
type Awaitable<T> = T | Promise<T>
type Subscription = {
  tag: string                        // 完整标签名，例如 sr_ext_actions
  body?: RegExp                      // 省略则直接交付载荷
  decode?: (hit: Match & { payload: string }) => Awaitable<Json>
}

interface Plugin {
  on(name: "context.afterRender",
     handler: (ctx: RenderedContext, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void | ContextEdits>): void
  on(name: "run.afterGenerate", options: { match?: Subscription },
     handler: (output: Output, run: Readonly<RunInfo>, api: Bridge) => Awaitable<void | OutputDraft>): void
}
```

以小饭馆为例，宿主候选依次包含 main、characterInfo、worldInfo、worldState、context、userInput。上面的行动建议只订阅 context，这次回调收到的**完整 ctx** 如下。m1 是开局 r0 的回复，m2 和 m3 属于 r1，玩家本轮 r2 的输入为 m4。

```json
{
  "nodes": [{
    "id": "context",
    "kind": "context",
    "messages": [
      { "role": "assistant", "content": "店主从柜台后抬起头。", "messageId": "m1", "runId": "r0" },
      { "role": "user", "content": "今天有什么好吃的？", "messageId": "m2", "runId": "r1" },
      { "role": "assistant", "content": "牛肉面八文一碗。", "messageId": "m3", "runId": "r1" }
    ]
  }]
}
```

节点沿用预设顺序；context 仍是普通分组，采纳的摘要在其首位，随后为历史消息。若同时订阅 userInput，则另收到该节点及 role 为 user 的渲染消息。`RunInfo.input.text` 保留为本轮玩家输入原文，无末尾用户输入时 run.input 为 null。它与渲染后的 userInput 节点分别传递；读取原始输入并不能将未订阅的 userInput 加入可修改范围。

**返回协议。** void 或空 edits 表示无修改。每一项只含 nodeId、messageIndex（本节点内从 0 起）、content（完整替换文本）。宿主对照这次交付的节点、稳定下标、类型和大小校验整批修改；同目标重复、额外操作或越界时整批丢弃。不能增加、删除、重排节点或消息，也不能改 ID、角色、来源或时间。content 允许空字符串；保留原槽位供下一监听器使用，最终组装时才过滤空文本。源模板、历史存档和 run.input 均保持原值。只修改一个文本时无需回传整个节点或 ctx。后执行的插件看到前一插件成功应用的修改；用最终文本估算预算。

每次主叙事上下文构建先恢复有效历史、激活并渲染一次，随后对每个适用的 context.afterRender 监听器至多派发一次，再做预算与历史压缩。滑窗删轮、滚动摘要试算和真实摘要复核均不会重放 Hook。若某条历史随后被移出窗口，对它的临时 edits 随之移出；其他节点保持已应用的修改。重新生成属于新尝试。取消会丢弃未采用的工作副本，已完成的外部操作无法回滚。见[叙事上下文构建优化方案](叙事上下文构建优化技术方案.md)。

### 宿主怎样判定一次调用已经完成

每次派发有唯一 invocationId，绑定执行身份（含重新生成时更换的 assistantMessageId）、插件版本/代次、监听器序号，以及候选或块的标识。宿主记录排队、执行和截止时间，用同一个待完成槽接收响应。调用可能进入 accepted、failed、timedOut 或 cancelled，先到达且合法的终态只能占用该槽一次。

| 时点 | 宿主判断与后续动作 |
| --- | --- |
| 同步返回或 Promise fulfilled | 处理器返回及结果序列化完毕后，复查执行身份、代次、取消、截止时间与结果类型。验证通过才记 accepted。插件须 await 会影响结果的工作；调用结束即关闭本次桥，脱离返回 Promise 的任务不延长生命周期 |
| context.afterRender 完成 | void 或空 edits 跳过；有效 edits 整批应用到当前候选，下一监听器接着处理。throw、reject、结构错误或超时保留此前文本 |
| decode 完成 | 接受可序列化 JSON，只写本次执行的暂存缓存。最终快照匹配时复用；取消、内容修正或过期时丢弃。该阶段不产生提交事件 |
| run.afterGenerate 返回 void 或草稿 | void 表示处理完成且无新增草稿；有效 OutputDraft 进入本轮暂存。坏返回仅丢弃该次草稿。生成结束后每个有效监听器至多派发一次，宿主收到全部完成或达到各自期限后按确定顺序归并；异常或超时不自动重试有副作用的业务函数 |
| 停止、超时、runner 退出、重复回包 | 主动结清待完成槽，撤销桥；挂起超时覆盖排队和执行。重复响应、旧执行或代次的响应不再采纳。其余插件继续；整轮被取消时跳过后续插件并丢弃整轮草稿 |
| 提交完成 | 宿主再次复查身份与有效代次，写正文、插件记录、有效状态和 run 结果。事务回滚时不发布插件提交事件；成功且解锁后才通知。回调返回成功只表示宿主接受计算结果。主动写入 KV 或文件时已完成的副作用按相应接口语义处理 |

### 按插件审计 Hook 调用

宿主在每个监听器派发时读取该插件的工作区审计开关。关闭时跳过审计摘要构造、正文复制和数据库写入。开启时先以唯一 `invocationId` 插入一行 `pending`，再派发调用。两种公开 Hook 共用此规则。注册、流式块 `decode` 和预算试算均不产生 Hook 审计行。切换开关只影响此后派发的调用。

宿主用完成槽的判定更新同一行，终态为 `accepted`、`failed`、`timedOut` 或 `cancelled`。只有仍为 `pending` 的行可更新，迟到或重复响应不能覆盖结果。耗时从派发入队到宿主判定终态，用单调时钟计毫秒，包含排队。独占启动恢复时把遗留的 `pending` 标为 `interrupted`，表示未取得持久化终态，耗时留空。审计独立于最终 Run 提交，因此用户能查看后来取消或回滚的尝试。开启审计但无法创建起始行时跳过该次监听器并报告存储错误，其余监听器和正文沿用原有失败隔离。

| Hook | 宿主写入 summary_json 的内容 |
| --- | --- |
| `context.afterRender` | `deliveredNodeIds` 为实际交给监听器的节点 ID，保持预设顺序。`changes` 逐条记录实际改动消息的 nodeId、messageIndex、可用的 messageId 以及完整 before、after。相同文本、未改动节点、返回 void 或整批编辑被拒时，均无对应改动项。失败附宿主错误码。 |
| `run.afterGenerate` | 使用标签订阅时，按注册标签记录最终有效匹配条数（含零）；所有监听器均记录是否返回被宿主接纳的 data 草稿，失败附宿主错误码。摘要省略模型原文、捕获内容和草稿值。 |

小饭馆的行动建议插件收到 `context`，读取上一轮建议并改写 m3。审计详情以「压缩前的上下文修改」展示下列摘要。

```json
{
  "deliveredNodeIds": ["context"],
  "changes": [
    {
      "nodeId": "context",
      "messageIndex": 2,
      "messageId": "m3",
      "before": "牛肉面八文一碗。",
      "after": "牛肉面八文一碗。\n\n上次可选行动：[\"来一碗\",\"问问配菜\"]"
    }
  ]
}
```

before 取本次交付给监听器的文本，after 取宿主验证并实际应用的文本。下一个插件再改 m3 时，它的 before 就是上一个插件的 after。若预算阶段随后裁掉 m3，记录仍反映本次修改。交付清单只描述宿主可验证的投递范围。用户据此判断插件行为，无须在插件内部跟踪字段读取或按正文内容裁决。

### 扁平输出协议与流式分流

```text
老板端来一碗面。<sr_ext_actions>["尝一口","问价钱"]</sr_ext_actions>
<sr_ext_state_update>{"path":"coins","value":12}</sr_ext_state_update>
```

宿主按区分大小写的前缀 `<sr_ext_` 暂停正文 SSE。记录为 `<sr_ext_NAME>载荷</sr_ext_NAME>`，NAME 以小写 ASCII 字母开头，后接小写字母、数字或下划线。官方标签包括 sr_ext_actions、sr_ext_state_update 和 sr_ext_vn。开标签支持现有 VN 的带引号属性，读取引号外的右尖括号；载荷可含普通 XML，保留标签不可嵌套。字面保留前缀用实体或载荷格式转义。

| 状态与输入 | 动作及下一个状态 |
| --- | --- |
| 正文中收到普通文本或疑似前缀 | 立即发送确定部分，仅暂存可能跨片的最长前缀和拆开的 Unicode 代理对；前缀失配释放普通文字。正常结束或停止时按既有 finish 约定隐藏尚未排除的半前缀 |
| 收到完整前缀，尚未读完开标签 | 从左尖括号起暂停正文；读取标签名/属性。语法确定非法时放弃此候选标签，释放普通文字并从其后继续搜索（不得漏掉缓冲中下一个合法起点） |
| 完成合法开标签 | 用准确名称查冻结注册表，进入块内；已注册和未知的合法保留块都隐藏 |
| 块内收到同名闭标签 | 异步投递该完整块给订阅者，随即恢复正文；同一分片内闭标签后的字符必须继续扫描。恢复不等待正则、decode、数据库或插件回包 |
| 错误闭标签、损坏块与中断 | 异名闭标签不恢复公开。未闭块遇到新保留开标签时丢弃坏块，按新块恢复解析；到结束仍未闭合则隐藏其残余，不派发。公开区孤立闭标签视作普通文字 |
| 模型结束 | 对权威快照用同一分离器从头投影，串联所有块外文本，保留原有换行和空格；核对最终块的位置和次序后执行 run.afterGenerate。失败或停止只保存已确认的部分正文，丢弃草稿 |

例如 `店主把面端上桌。<sr_ext_actions>["尝一口"]</sr_ext_actions>窗外的雨停了。` 公开为「店主把面端上桌。窗外的雨停了。」。插件停用、未知合法标签、JSON 解码失败都不影响闭标签后的正文。未闭合块直到终止仍无法可靠区分载荷与后续自然语言，因此剩余部分隐藏。

**热路径。** 只扫描新增字符并保留跨 chunk 的前缀、名称、属性引号、闭标签与偏移状态。避免拼接整段历史再从头搜索。正常完成一遍增量扫描，标签名一次查表，每个闭合记录只投递给命中订阅者；正则成本取决于具体表达式，单独限时。模型调用保留一份原文，队列以执行 ID 和 UTF-16 半开区间引用记录。队列满时放弃该记录的提前执行，在最终核对时补跑；限制缓存及并发，不丢最终有效记录。应测「闭标签到开始解码」的延迟和整轮开销，再决定是否需要更复杂的匹配结构。

### run.afterGenerate 的交付与结算

`decode` 和 `run.afterGenerate` 有不同的调用保证。decode 是该订阅可选的**单块预解码函数**，块一闭合即可在插件隔离环境执行，无需等待模型结束；仅接收完整块与捕获组，无文件、KV 写入、网络、状态或事件桥。可能因最终快照修正而重算。成功生成后，每个注册的 run.afterGenerate 处理器调用一次，得到最终全文或最终匹配集合，可使用正常插件桥。这样可以尽早执行插件逻辑，同时避免因预解码重放而重复写入文件或 KV。

| 注册方式或边界 | 插件得到的结果 |
| --- | --- |
| `{}` | 一次 `{kind:"text", text}`，包含公开正文和所有隐藏块，只取最终助手文本 |
| `{match:{tag:"sr_ext_actions"}}` | 无 body 时直接按完整标签路由，返回每块的 text、payload、start/end、空 captures/groups。适合 JSON、JSONL、XML，无需为取出整块再跑正则 |
| 追加 body、decode | body 对完整载荷匹配，接受 i、m、s、u；编号和具名捕获保持原次序，未参与分组为 null。decode 的 JSON 返回值进入该 Hit.decoded。Match.text 包含原始开闭标签，位置为完整助手原文 UTF-16 半开区间 |
| 多次命中、无命中或单块失败 | 成功块按最终原文顺序放入 matches，空数组仍触发终态回调。坏包络、正则超时或解码异常按块记录诊断，不妨碍其他块与订阅者 |
| 权威快照修正、任务迟到 | 缓存仅限本次执行及同一订阅，对比完整记录文本、位置及重复出现的次序；失配的旧计算不能进入最终结果。正常结束可等待最终所需工作至调用期限 |
| stop、供应商错误、length 中止 | 可保存已确认的部分正文，仅成功终态调用 run.afterGenerate。正文被完全隐藏但有合法插件数据时仍保存可寻址的助手条目 |

全文排除 reasoning、工具参数、摘要模型与 Agent 内部请求。终态处理器可返回 data。正式插件结果键为 **(runId, pluginId)**，插件用自己的 JSON 对象组织多个业务字段。同一插件多次显式返回 data 按注册顺序覆盖，void 保留前值；同一记录重算不会产生额外提交。状态提议保持处理器和行顺序，由宿主在正式事务内裁决。最终可见快照和落库正文使用同一份权威分流结果。

**Agent。** 未来工具调用由插件另行声明工具名、说明和参数 schema，模型工具参数经函数调用进入本轮草稿；不算第三个生命周期 Hook。输出 Hook 的原文是整轮冻结的叙事正文，多次工具响应不会触发重复落库。一个业务插件在 Agent 模式可只注册工具数据入口（注册表按 mode 构建），保留所需的全文或协议块监听；同时使用时应明确单一数据生产者，例如协议块回调只返回 void，草稿由工具维护。用户可用同一预设在裸模型与 Agent 之间切换。第一版验收函数级适配，真实 Agent 执行器另行交付。

## 5. 行动建议执行示例

行动建议既可使用清单里的预设节点，也可处理其他提示词引导的标签。以下示例读取上一条候选助手消息的所属 Run，并返回一项文本修改。

```js
export default function register(sr) {
  sr.on("context.afterRender", async (ctx, run, api) => {
    const node = ctx.nodes.find(n => n.id === "context")
    if (!node) return
    const index = node.messages.findLastIndex(m => m.role === "assistant" && m.runId)
    if (index < 0) return
    const message = node.messages[index]
    const saved = await api.runData.get(message.runId)
    if (!Array.isArray(saved?.items) || !saved.items.length) return
    return { edits: [{
      nodeId: node.id,
      messageIndex: index,
      content: message.content + "\n\n上次可选行动：" + JSON.stringify(saved.items)
    }] }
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

以第 4 节样本为例。插件按 m3 携带的 r1 读取旧建议，编辑 context 中下标 2 的渲染文本。本轮 r2 输出的建议与助手正文、有效状态一次结算。解锁后宿主通过会话 SSE 发布 `plugin.runData.committed`，携带 sessionId、runId、pluginId 和本次执行标识。会话侧按 r2 读取已提交的行动建议并将 items 作为 props 传给公开的 ActionList；沿用官方行动建议的会话 SDK 适配。重连时按正在展示的 runId 重查；同一轮重新生成时先清旧结果，防止显示上次尝试的按钮。

## 6. 运行时、存储和状态

**四条沙箱边界。** 安装时绑定包身份、owner 与版本摘要。第三方 server JS 在独立 runner 内的隔离 JS 引擎执行，通过 RPC 取得数据或调用桥；不直接 import 到 Server。插件详情在独立 iframe 使用 owner KV 端口，世界卡导入的组件沿用世界卡的运行环境。桌面、Linux、Android 按各自宿主验证进程/Service 和网络约束。进程隔离要配合文件、套接字和环境隔离才能构成边界。

| 边界 | 宿主实施方式 |
| --- | --- |
| 凭证不过桥 | 模型服务和受信宿主持有密钥、凭据引用、管理令牌和 DB 句柄。插件只获得本次调用的业务数据。此保证针对平台持有的秘密，用户自行写进 prompt 的文本属于上下文 |
| 文件限自有空间 | api.files 在插件专属可写根解析相对路径，包资源只读；用实际文件句柄限制逃逸、链接和竞态。iframe 用资源桥读取。各包文件相互隔离，升级复用该插件工作目录 |
| KV 按 owner 隔离 | 服务端 api.kv.get/set 与详情页 usePluginState 的 owner 由已安装身份绑定，不接受调用者指定 owner。同一经验证 owner 的包共享此 KV，可按包名分键；不同 owner 互不可读写。同名自报 owner 不能取得已有身份。Run 数据按会话核验归属，按 Run 和插件定位 |
| 首版后端禁网 | 安装注册、Hook 和预解码都在禁网 runner 中执行。宿主仅提供预先建立的本地 RPC 通道，桥上无 `api.net.fetch` 或通用请求转发。沙箱阻止插件直接发起 DNS、HTTP、WebSocket 或套接字连接，覆盖公网、局域网、回环和宿主管理接口。模型请求仍由受信宿主发起。详情 iframe 和世界卡组件分别沿用各自的前端隔离边界 |

Run 数据桥绑定当前会话与插件身份。`api.runData.get(runId)` 返回该轮本插件的数据或 null；`getRecord(runId)` 返回版本化记录或 null，用于区分「无记录」与显式 JSON null。同会话历史可批读，提供此桥的会话组件和 Hook 使用相同归属检查。来源消息 ID 只用于识别正文。文件和 KV 的已完成操作按各自语义生效；需随 Run 回滚的结果通过 OutputDraft 返回。

### 插件存储与审计表

一个工作区共用四张插件表。前三张分别保存注册、配置和正式轮次结果，第四张保存用户选择记录的执行审计。以现有 v25 数据库为基线，runs.id 是唯一键，权威轮次状态位于 runs.state。实施时按既有版本策略更新精确 schema；以下为待实施 DDL。

```sql
CREATE TABLE plugins (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  sort_order INTEGER
);

CREATE TABLE plugin_kv (
  owner_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, key)
);

CREATE TABLE plugin_run_data (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  data_version INTEGER NOT NULL CHECK (data_version > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, plugin_id)
);

CREATE TABLE plugin_hook_audit (
  invocation_id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  assistant_message_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  hook TEXT NOT NULL CHECK (hook IN ('context.afterRender', 'run.afterGenerate')),
  listener_index INTEGER NOT NULL CHECK (listener_index >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','failed','timedOut','cancelled','interrupted')),
  duration_ms INTEGER CHECK (duration_ms >= 0),
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_plugin_hook_audit_plugin_time
  ON plugin_hook_audit(plugin_id, created_at DESC, invocation_id DESC);
CREATE INDEX idx_plugin_hook_audit_run ON plugin_hook_audit(run_id);

ALTER TABLE app_settings ADD COLUMN plugin_hook_audit_json TEXT NOT NULL DEFAULT '{}'
  CHECK (json_valid(plugin_hook_audit_json) AND json_type(plugin_hook_audit_json) = 'object');
```

| 表 | 一行示例（按上述列顺序，JSON 列展示解码后的值） | 读写语义 |
| --- | --- | --- |
| plugins | `("sillyrealms/action-suggestions", "1.0.0", 1, 10)` | 当前工作区选用 1.0.0，已启用，排序值 10。顺序按数值升序，NULL 排在显式顺序之后，同序按 id 排。owner 取自 id 并核对安装身份；清单元数据来自所选包。卸载删除这一行 |
| plugin_kv | `("sillyrealms", "action-suggestions/maxItems", 3, 2, 1780000000000)` | 该 owner 的建议数量配置为数值 3，这是第 2 次写入。JSON 编码让读写保留数字、布尔、字符串、数组、对象或 null 的原类型。每次按键原子写入并增加 revision，可用 expectedRevision 检查竞争，时间为 Unix 毫秒 |
| plugin_run_data | `("r2", "sillyrealms/action-suggestions", "1.0.0", 1, {"items":["尝一口面","问店主"]}, 1780000000100)` | 插件 1.0.0 给 r2 留下的一份正式结果，按写入时的数据格式版本 1 解码。复合主键保证每个 Run 每个插件至多一行，未返回 data 时无行 |
| plugin_hook_audit | `("inv-17", "s1", "r2", "m5", "sillyrealms/action-suggestions", "1.0.0", "context.afterRender", 0, "accepted", 7, {"deliveredNodeIds":["context"],"changes":[]}, 1780000000100)` | 此监听器在 7 ms 内完成，本次没有修改文本。同一 Run 重新生成时保留各次调用，以每次预留的 assistant_message_id 区分尝试 |

工作区设置 `app_settings.plugin_hook_audit_json` 只保存开启审计的完整插件 ID，例如 `{"sillyrealms/action-suggestions":true}`。宿主按键原子更新，关闭时移除该键，升级沿用选择，卸载移除开关，重装默认关闭。插件注册表仍为四列。审计行的身份和版本取自宿主派发记录，session_id 由所属 Run 确定，created_at 是派发时的 Unix 毫秒。卸载保留既有审计，可从宿主管理页按历史插件 ID 查看和清除。清除操作删除对应行，在途调用的终态只更新原行，无法重建已清记录。删除 Run 或会话时随 Run 级联清理。审计内容仅由经过管理鉴权的宿主接口读取，插件桥、会话 SSE 和普通日志均不转发这些原文。

**注册与保留。** 同一 owner 的安装管理操作串行。先校验来源及已有 owner 绑定，将不可变包与验证记录就位，再用数据库事务选定版本；切换失败保留原注册，孤立文件不能自行激活。停用只改 enabled。卸载后旧 Run 结果与 owner KV 仍可读回，因此 plugin_run_data 仅对 runs 建级联外键。写入时由宿主核对插件身份、该次执行的有效代次、会话及 Run 写许可。删除 Run 级联删除其插件数据；删除会话沿用宿主的 Run 清理流程。卸载保留的 owner 身份绑定用于核验重装者。

- **重新生成** 保留 runId、换新的助手 ID。在重置 Run 的同一事务清空该 runId 的所有 plugin_run_data、旧能力与计量，重新复制直接前驱 Run 的状态。重置成功后通过现有新执行事件让组件清空缓存，再按同一 runId 重查。执行草稿绑定 runId 加执行标识，新生成取消、无建议或失败均不能复活旧数据；旧执行的异步回包不能提交到新尝试。事务回滚则旧结果仍有效。

**待决问题：状态更新插件如何向宿主提交变更。** 候选包括 Hook 返回字段 `stateUpdates` 和宿主桥方法 `api.state.propose(...)`。本版暂不确定公开签名。插件负责 prompt、匹配规则和解码逻辑，宿主负责校验及写入 `runs.state`。宿主继续拥有状态域、本轮允许更新的状态根、已有路径、值类型、逐行接受/拒绝、继承和最终事务。允许修改提示词不会改变已声明的存储类型或状态归属。Hook 的投递与状态写入资格分别判断：即使能接收状态块，本轮未授权的根仍逐行拒写；空根集合不导致跳过该插件其他 Hook。该提议通道复用同一套领域校验，无需识别“官方插件 ID”才能调用。多个提议按稳定顺序在同一暂存状态上应用，宿主记录逐行结果，仅在提交后发布实际变化。关掉叙事状态更新插件仍可开局初始化和读取世界状态。

**提交顺序。** 流中异步预解码 → 冻结输出和核对匹配 → 终态插件回调 → 准备正文和各插件草稿 → 复核 run、tip、预留 assistant ID、写许可和取消状态 → 单次同步 SQLite 事务 → 释放锁 → SSE。事务内没有插件 RPC。新存档以 Run 归属保存插件输出，已有 runs.capabilities_json 可通过只读映射回放；不得同时维护两份权威数据。stdout、诊断和 SSE 避免意外记录整个 prompt、模型原文或实际凭证。

## 7. 迁移、发布与目录

- 以当前 v5 预设为迁移输入，引入插件节点时显式升级格式。原 stateUpdate、actionSuggestions、vn 的已知 postprocess 节点映射到对应官方插件，保留作者的 prompt、role、位置、启停和空文本。按 kind 和 ID 联合识别，保留同名 custom。预设管理仅展示新插件节点。旧存档仍可读；新运行只走通用 Hook。
- 状态、行动建议、VN 的解析和提示归各自官方包。完整标签、空结果、部分有效数据、坏标签和 VN 原 XML 用固定样本对照。官方内置提示词改用扁平标签；已有作者 prompt 优先只替换已知协议标签名，保留其他文本和节点设置，动态拼接无法静态判定时在迁移报告中列出。三项内容分别沿用状态 JSONL、行动数组和 VN XML；VN 插件复制开标签属性和子树，仅映射外层名称供旧播放器读取。历史已提交正文和旧结果不重跑。旧标签未带保留前缀时作为普通正文。关闭预设节点只移除提示；插件启用时仍可接收模型自发输出的注册标签。原有公开 SDK 和历史事件按需由提交收据适配。组件包沿用既有导出、世界引用和预览边界。
- 流式分流属于叙事生成。将现有分流器和分片测试一起迁到 `usecases/narrative/`，由同目录的 `model-call.ts` 在增量输出和最终快照上复用同一套协议规则。遇保留前缀暂停正文，同名闭标签结束后立即恢复。分流器给出正文和协议块边界，宿主按完整标签名路由到插件，业务解码由插件负责。三项官方能力迁完后删除整个旧 `postprocess/` 目录、旧节点执行分支、硬编码业务标签列表和重复历史附文。数据库旧结构的只读解码及预设的一次性转换单独放在迁移边界。先在临时数据根验证升级、停用、卸载、重开和回退。完整落地拆为十一个任务，详见[实施清单](SR全局可编程插件系统实施任务.md)。

以下是实施时的计划范围，本次交付仅为设计文档。

```text
SillyRealms/
├── packages/sr-plugin-sdk/                         [新增] 披露清单、详情页 usePluginState、叙事 Hook 与 Run 桥契约
├── packages/{sr-sdk,sr-ui-compiler}/               [修改] 插件预设类型、组件导出和读取接口
├── data/initial/{manifest.json,plugins/}           [修改/新增] 四个官方发行包及默认配置
├── apps/server/src/
│   ├── infrastructure/{plugin-runtime,database}/   [新增/修改] 禁网沙箱、正则执行、四表与工作区审计设置
│   ├── usecases/plugins/                           [新增] 安装校验、切换版本、公开组件解析与调用审计
│   ├── modules/{presets,plugins,sessions,state}/   [修改/新增] 节点、身份、存储和领域结算
│   ├── usecases/context/                           [修改] 恢复边界、压缩前渲染节点、组装与诊断
│   ├── usecases/narrative/                         [修改] 正文流、输出冻结、停止与一次结算
│   ├── usecases/narrative/stream-splitter{,.test}.ts [迁移并修改] 与 model-call.ts 同级，分流正文和插件协议块
│   ├── usecases/narrative/postprocess/              [删除] 分流器迁出、业务解析迁入官方包后整目录删除
│   ├── usecases/narrative/postprocess.test.ts       [删除] 回归样本迁入官方包和叙事结算测试
│   └── routes/                                     [修改] 安装管理、审计开关与查询清除、Run 数据和插件事件
├── apps/web/src/app/{App,AppShell}.tsx             [修改] 插件页路由、侧栏和抽屉入口
├── apps/web/src/features/plugins/                  [新增] 已安装列表、插件详情、包管理、审计记录查看与 overview 配置
├── apps/web/src/{features/presets,stage-host}/     [修改] 预设管理、会话组件与公开引用加载
├── apps/{desktop,android}/、scripts/、deploy/       [修改] 各端打包、安装和出口隔离
└── docs/{runtime,sdk,reference}/、AGENTS.md         [修改] 实施验收后记录正式协议与迁移说明
```
